import {createServer} from "node:net";
import {once} from "node:events";
import {afterEach,expect,it,vi} from "vitest";
import {env} from "../shared/env.js";
import {printReceipt,thermalReceipt,type ReceiptDocument} from "../shared/money/thermalPrinter.js";

const serial=vi.hoisted(()=>({write:vi.fn(),run:vi.fn()}));
vi.mock("node:child_process",()=>({
  execFile:serial.run.mockImplementation((_exe,_args,_options,done)=>({
    stdin:{on:()=>{},end:(data:string)=>{serial.write(data);done(null);}}
  }))
}));

const doc:ReceiptDocument={
  document_number:"INV-212",document_type:"retail_invoice",issued_at:"2026-01-01T12:00:00Z",
  is_sample:true,business_snapshot:{business_name:"Boutique",customer:{full_name:"Name\x1b@\nTest"}},
  line_snapshot:[{description:"Bridal dress with long description and embroidery",quantity:1,lineTotalPaise:4500010}],
  totals_snapshot:{totalPaise:4500010,discountPaise:500000,paidPaise:1000000,taxIncluded:false}
};
const configuration={...env};
afterEach(()=>{Object.assign(env,configuration); vi.clearAllMocks();});

it("preserves the amounts and sample marker, wraps columns and removes control bytes from document text",()=>{
  const bytes=thermalReceipt(doc,32,true);
  expect([...bytes.subarray(0,2)]).toEqual([27,64]);
  expect([...bytes.subarray(-3)]).toEqual([29,86,0]);
  const text=bytes.subarray(2,-3).toString();
  expect(text).toContain("INR 45000.10");
  expect(text).toContain("SAMPLE DOCUMENT");
  expect(text).toContain("Tax Included: No");
  expect(text).not.toContain("\x1b");
  expect(text.split("\n").every(line=>line.length<=32)).toBe(true);
});

it("writes the exact receipt to the configured LAN socket",async()=>{
  const server=createServer();
  const read=new Promise<Buffer>(resolve=>server.once("connection",socket=>{
    const chunks:Buffer[]=[];
    socket.on("data",chunk=>chunks.push(chunk));
    socket.on("end",()=>resolve(Buffer.concat(chunks)));
  }));
  server.listen(0,"127.0.0.1");
  try{
    await once(server,"listening");
    Object.assign(env,{PRINTER_MODE:"lan",PRINTER_LAN_HOST:"127.0.0.1",
      PRINTER_LAN_PORT:(server.address() as {port:number}).port});
    await expect(printReceipt(doc)).resolves.toEqual({mode:"lan"});
    expect(await read).toEqual(thermalReceipt(doc,env.PRINTER_COLUMNS,env.PRINTER_CUT==="true"));
    expect(serial.run).not.toHaveBeenCalled();
  }finally{server.close();}
});

it.runIf(process.platform==="win32")("uses only the outgoing COM transport in Bluetooth mode",async()=>{
  Object.assign(env,{PRINTER_MODE:"bluetooth",PRINTER_BLUETOOTH_COM:"COM7",
    PRINTER_LAN_HOST:"127.0.0.1",PRINTER_LAN_PORT:1});
  await expect(printReceipt(doc)).resolves.toEqual({mode:"bluetooth"});
  expect(serial.run.mock.calls[0]?.[2].env.BOUTIQUE_THERMAL_COM).toBe("COM7");
  expect(Buffer.from(serial.write.mock.calls[0]?.[0],"base64")).toEqual(
    thermalReceipt(doc,env.PRINTER_COLUMNS,env.PRINTER_CUT==="true"));
  env.PRINTER_BLUETOOTH_COM=undefined;
  await expect(printReceipt(doc)).rejects.toMatchObject({code:"PRINTER_NOT_CONFIGURED"});
  expect(serial.run).toHaveBeenCalledTimes(1);
});

it("reports a refused LAN connection and releases the printer for an explicit retry",async()=>{
  const server=createServer();
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const port=(server.address() as {port:number}).port;
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
  Object.assign(env,{PRINTER_MODE:"lan",PRINTER_LAN_HOST:"127.0.0.1",PRINTER_LAN_PORT:port});
  const first=printReceipt(doc);
  const rejected=expect(first).rejects.toMatchObject({code:"PRINT_SEND_FAILED"});
  await expect(printReceipt(doc)).rejects.toMatchObject({code:"PRINTER_BUSY"});
  await rejected;

  const recovered=createServer(socket=>socket.resume());
  recovered.listen(port,"127.0.0.1");
  await once(recovered,"listening");
  try{
    await expect(printReceipt(doc)).resolves.toEqual({mode:"lan"});
    expect(serial.run).not.toHaveBeenCalled();
  }finally{recovered.close();}
});
