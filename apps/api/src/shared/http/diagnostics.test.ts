import express from "express";
import {once} from "node:events";
import {expect,it,vi} from "vitest";
import {createDiagnostics,observeApi} from "./diagnostics.js";

it("counts outcomes independently and expires old samples",()=>{
  const d=createDiagnostics();
  for(const [i,status] of [200,409,500].entries()) d.record({at:i,route:"GET /api/example",status,ms:i*500});
  expect(d.snapshot(2).routes[0]).toMatchObject({requests:3,rejected:1,errors:1,slow:1});
  expect(d.snapshot(900002).requests).toBe(0);
  for(let i=0;i<2001;i++) d.record({at:i,route:"GET /api/example",status:200,ms:1});
  expect(d.snapshot(2000).requests).toBe(2000);
});

it("correlates failures using route templates without customer data",async()=>{
  const log=vi.spyOn(console,"info").mockImplementation(()=>{});
  const app=express(),router=express.Router();
  app.use("/api",observeApi);
  router.get("/:id",(_req,res)=>res.sendStatus(409));
  app.use("/api/example",router);
  const server=app.listen(0,"127.0.0.1");
  try {
    await once(server,"listening");
    const addr=server.address();
    if(!addr||typeof addr==="string") throw Error("Missing port");
    const response=await fetch(`http://127.0.0.1:${addr.port}/api/example/private-customer?q=private-phone`);
    const payload=String(log.mock.calls[0]?.[0]);
    expect(JSON.parse(payload)).toMatchObject({route:"GET /api/example/:id",status:409,requestId:response.headers.get("x-request-id")});
    expect(payload).not.toContain("private");
  } finally { server.close();log.mockRestore(); }
});
