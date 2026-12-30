import { createConnection } from "node:net";
import { execFile } from "node:child_process";
import { env } from "../env.js";
import { AppError } from "../errors/index.js";

export type PrinterMode = "lan" | "bluetooth";

export interface ReceiptDocument {
  document_number: string;
  document_type: string;
  issued_at: Date | string;
  is_sample: boolean;
  business_snapshot: {
    business_name: string;
    address?: string;
    phone?: string;
    timezone?: string;
    tax_registration_number?: string;
    customer?: { full_name: string; phone_raw?: string; address?: string };
  };
  line_snapshot: Array<Record<string, unknown>>;
  totals_snapshot: Record<string, unknown>;
}

function printable(value: unknown): string {
  return String(value ?? "").replace(/₹/g,"INR ").replace(/[–—]/g,"-").replace(/×/g,"x")
    .normalize("NFKD").replace(/\p{Mark}/gu,"").replace(/[\t\r\n]+/g," ")
    .replace(/[^\x20-\x7e]/g,"?").replace(/ +/g," ").trim();
}

function label(key: string): string {
  return key.replace(/Paise$/,"").replace(/([a-z0-9])([A-Z])/g,"$1 $2").replaceAll("_"," ")
    .replace(/^./,first=>first.toUpperCase());
}

function valueText(key: string, value: unknown): string {
  if (key.endsWith("Paise") && value !== null && /^-?\d+$/.test(String(value))) {
    const paise=BigInt(String(value));
    const absolute=paise<0n?-paise:paise;
    return `INR ${paise<0n?"-":""}${absolute/100n}.${String(absolute%100n).padStart(2,"0")}`;
  }
  return typeof value==="boolean"?(value?"Yes":"No"):printable(value);
}

export function thermalReceipt(doc: ReceiptDocument, width: number, cut: boolean): Buffer {
  const b=doc.business_snapshot;
  const date=new Intl.DateTimeFormat("en-IN", {
    dateStyle:"medium",timeStyle:"short",timeZone:b.timezone||"Asia/Kolkata"
  }).format(new Date(doc.issued_at));
  const rule="-".repeat(width);
  const lines=[b.business_name,b.address,b.phone,b.tax_registration_number&&"Tax ID "+b.tax_registration_number,
    doc.is_sample?"SAMPLE DOCUMENT":"",doc.document_number,label(doc.document_type),date,rule,
    b.customer&&"Customer: "+b.customer.full_name,b.customer?.phone_raw,b.customer?.address];
  for(const line of doc.line_snapshot){
    const {description,quantity,...details}=line;
    lines.push([description,quantity==null?"":" x "+printable(quantity)].join(""));
    for(const [key,value] of Object.entries(details)){
      if(!key.endsWith("Id")&&value!=null&&typeof value!=="object")lines.push(label(key)+": "+valueText(key,value));
    }
  }
  lines.push(rule);
  for(const [key,value] of Object.entries(doc.totals_snapshot)){
    if(value!=null&&typeof value!=="object")lines.push(label(key)+": "+valueText(key,value));
  }
  const body=lines.map(printable).filter(Boolean).flatMap(line=>{
    const wrapped: string[]=[];
    while(line.length>width){
      const space=line.lastIndexOf(" ",width);
      const split=space>0?space:width;
      wrapped.push(line.slice(0,split));
      line=line.slice(split).trimStart();
    }
    return [...wrapped,line];
  }).join("\n");
  return Buffer.concat([Buffer.from([0x1b,0x40]),Buffer.from(body+"\n\n\n\n","ascii"),
    ...(cut?[Buffer.from([0x1d,0x56,0x00])]:[])]);
}

export function sendLan(host: string, port: number, bytes: Buffer): Promise<void> {
  return new Promise((resolve,reject)=>{
    const socket=createConnection({host,port});
    socket.setTimeout(5000);
    socket.once("timeout",()=>socket.destroy(new Error("Printer timed out")));
    socket.once("error",reject);
    socket.once("connect",()=>socket.end(bytes));
    socket.once("finish",()=>{socket.destroy();resolve();});
    socket.once("close",()=>reject(new Error("Printer connection closed early")));
  });
}

// The outgoing COM port is supplied by Windows after pairing a Classic SPP printer.
const serialWriter = `
$ErrorActionPreference = 'Stop'
$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$port = [System.IO.Ports.SerialPort]::new($env:BOUTIQUE_THERMAL_COM, [int]$env:BOUTIQUE_THERMAL_BAUD)
$port.WriteTimeout = 5000
try { $port.Open(); $port.Write($bytes, 0, $bytes.Length); $port.BaseStream.Flush() }
finally { $port.Dispose() }
`;

function sendBluetooth(port: string, baud: number, bytes: Buffer): Promise<void> {
  return new Promise((resolve,reject)=>{
    const powershell=process.env.SystemRoot+"\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const child=execFile(powershell,["-NoLogo","-NoProfile","-NonInteractive","-Command",serialWriter],
      {windowsHide:true, timeout:10000, env:{SystemRoot:process.env.SystemRoot,
        BOUTIQUE_THERMAL_COM:port,BOUTIQUE_THERMAL_BAUD:String(baud)}},error=>error?reject(error):resolve());
    child.stdin?.on("error",reject);
    child.stdin?.end(bytes.toString("base64"));
  });
}

export function printerStatus(){
  const mode:PrinterMode=env.PRINTER_MODE;
  const configured=mode==="lan"?!!env.PRINTER_LAN_HOST:
    process.platform==="win32"&&!!env.PRINTER_BLUETOOTH_COM;
  return {mode,configured,columns:env.PRINTER_COLUMNS};
}

let sending=false;
export async function printReceipt(document: ReceiptDocument): Promise<{mode:PrinterMode}> {
  const {mode,configured,columns}=printerStatus();
  if(!configured)throw new AppError(503,"PRINTER_NOT_CONFIGURED",
    mode==="lan"?"Set the LAN printer address on the Boutique OS computer.":"Set the paired Bluetooth printer's outgoing COM port on the Windows computer.");
  if(sending)throw new AppError(409,"PRINTER_BUSY","Another receipt is being sent. Wait a moment before trying again.");
  const bytes=thermalReceipt(document,columns,env.PRINTER_CUT==="true");
  sending=true;
  try {
    if(mode==="bluetooth")await sendBluetooth(env.PRINTER_BLUETOOTH_COM!,env.PRINTER_BLUETOOTH_BAUD,bytes);
    else await sendLan(env.PRINTER_LAN_HOST!,env.PRINTER_LAN_PORT,bytes);
    return {mode};
  }catch{
    throw new AppError(502,"PRINT_SEND_FAILED",
      `Printer delivery could not be confirmed (${mode==="lan"?"LAN":"Bluetooth"}). Check the printer and the paper before trying again.`);
  }finally{sending=false;}
}
