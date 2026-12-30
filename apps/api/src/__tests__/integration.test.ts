import {createServer} from "node:net";
import {once} from "node:events";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import crypto from "node:crypto";

// These checks never fall back to the application database.
const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
let pool: any, app: any, owner: any, counter: any, tailor: any, ownerId: string, tailorId: string;
let tick: () => Promise<any>;
const iso = (offset: number) => new Date(Date.now()+offset*3600000).toISOString();
const post = (agent: any,path: string,body: unknown,key=crypto.randomUUID()) => agent.post(path).set("Idempotency-Key",key).send(body);

suite("Real PostgreSQL workflows",()=>{
  beforeAll(async()=>{
    if(!url || !new URL(url).pathname.endsWith("_test")) throw new Error("TEST_DATABASE_URL must identify a dedicated database ending in _test");
    process.env.DATABASE_URL=url;
    process.env.NODE_ENV="test";
    ({pool}=await import("../shared/db/client.js"));
    await (await import("../shared/db/migrate.js")).runMigrations();
    await (await import("../shared/db/seed.js")).runSeed();
    app=(await import("../app.js")).createApp();
    tick=(await import("../modules/m13-notifications/workerService.js")).runWorkerTick;
    owner=request.agent(app);counter=request.agent(app);tailor=request.agent(app);
    for(const [agent,email,password] of [[owner,"owner@boutique.local","Owner@1234"],[counter,"counter@boutique.local","Counter@1234"],[tailor,"tailor@boutique.local","Tailor@1234"]]){
      const login=await agent.post("/api/auth/login").send({email,password});expect(login.status,JSON.stringify(login.body)).toBe(200);
    }
    const staff=(await pool.query("SELECT id,role FROM staff")).rows;
    ownerId=staff.find((s:any)=>s.role==="owner").id;tailorId=staff.find((s:any)=>s.role==="tailor").id;
  },60000);
  afterAll(async()=>{if(pool)await pool.end();});

  async function fixture(){
    const code=crypto.randomUUID().slice(0,8);
    const customer=(await pool.query("INSERT INTO customers(full_name,created_by) VALUES($1,$2) RETURNING id",[`Client ${code}`,ownerId])).rows[0].id;
    const product=(await pool.query("INSERT INTO products(style_code,name,category,can_sell,can_rent,created_by) VALUES($1,$2,'Bridal',true,true,$3) RETURNING id",[`STYLE-${code}`,`Dress ${code}`,ownerId])).rows[0].id;
    const variant=(await pool.query("INSERT INTO variants(product_id,sku,size_label,colour_label,rental_fee_paise,sale_price_paise,created_by) VALUES($1,$2,'M','Red',500000,1200000,$3) RETURNING id",[product,`SKU-${code}`,ownerId])).rows[0].id;
    const piece=(await pool.query("INSERT INTO rental_pieces(variant_id,piece_code,created_by) VALUES($1,$2,$3) RETURNING id",[variant,`PIECE-${code}`,ownerId])).rows[0].id;
    return {customer,product,variant,piece};
  }
  const booking=(f:any,extra:any={})=>({customerId:f.customer,pieceId:f.piece,scheduledPickupAt:iso(1),scheduledReturnAt:iso(49),agreedRentalFeePaise:500000,advancePaise:200000,depositPaise:100000,...extra});
  async function reserve(f:any,extra:any={}){
    const r=await post(owner,"/api/rentals/reserve",booking(f,extra));expect(r.status,JSON.stringify(r.body)).toBe(201);return r.body.result.id;
  }

  it("prints an existing saved receipt over LAN and enforces staff roles",async()=>{
    const {env}=await import("../shared/env.js");
    const original={...env};
    const id=await reserve(await fixture());
    const receipt=(await pool.query("SELECT id, document_number FROM documents WHERE source_id=$1",[id])).rows[0];
    const server=createServer();
    const captured=new Promise<string>(resolve=>server.once("connection",socket=>{
      const chunks:Buffer[]=[];
      socket.on("data",chunk=>chunks.push(chunk));
      socket.on("end",()=>resolve(Buffer.concat(chunks).toString("ascii")));
    }));
    server.listen(0,"127.0.0.1");
    try{
      await once(server,"listening");
      Object.assign(env,{PRINTER_MODE:"lan",PRINTER_LAN_HOST:"127.0.0.1",PRINTER_LAN_PORT:(server.address() as {port:number}).port});
      expect((await tailor.post(`/api/documents/${receipt.id}/print`)).status).toBe(403);
      expect((await counter.post("/api/documents/printer/test")).status).toBe(403);
      expect((await counter.post(`/api/documents/${receipt.id}/print`)).body).toEqual({mode:"lan"});
      expect(await captured).toContain(receipt.document_number);
      expect(Number((await pool.query("SELECT COUNT(*) FROM documents WHERE source_id=$1",[id])).rows[0].count)).toBe(1);
    }finally{
      Object.assign(env,original);
      server.close();
    }
  });

  it("reconciles the seeded dress example and protects owner-only fields",async()=>{
    const dresses=await owner.get("/api/reports/dresses");expect(dresses.status).toBe(200);
    const d=dresses.body.dresses.find((r:any)=>r.pieceCode==="RL-R01");
    expect(d.timesRented).toBe(6);expect(d.acquisitionCostPaise).toBe(1200000);
    expect(d.purchasePaidAllocatedPaise).toBe(900000);expect(d.supplierDuePaise).toBe(300000);
    expect(d.rentalFeeBilledPaise).toBe(1500000);expect(d.performedFeeCollectedPaise).toBe(1300000);
    expect(d.directCareCostsPaise).toBe(150000);expect(d.amountStillToRecoverPaise).toBe(50000);
    const counterRows=(await counter.get("/api/reports/dresses")).body.dresses;
    expect(counterRows[0]).not.toHaveProperty("acquisitionCostPaise");
    expect(counterRows[0]).not.toHaveProperty("supplierDuePaise");
    expect((await tailor.get("/api/reports/dresses")).status).toBe(403);
  });

  it("keeps identical dresses independent and unknown costs unknown",async()=>{
    const f=await fixture();const other=(await pool.query("INSERT INTO rental_pieces(variant_id,piece_code,created_by) VALUES($1,$2,$3) RETURNING id",[f.variant,`TWIN-${crypto.randomUUID()}`,ownerId])).rows[0].id;
    await reserve(f);
    const a=(await owner.get(`/api/reports/dresses/${f.piece}`)).body.dress;
    const b=(await owner.get(`/api/reports/dresses/${other}`)).body.dress;
    expect(a.upcomingBookingsCount).toBe(1);expect(b.upcomingBookingsCount).toBe(0);
    expect(a.acquisitionCostPaise).toBeNull();expect(a.amountStillToRecoverPaise).toBeNull();
  });

  it("serializes simultaneous overlapping reservations",async()=>{
    const f=await fixture();const results=await Promise.all([post(owner,"/api/rentals/reserve",booking(f)),post(owner,"/api/rentals/reserve",booking(f))]);
    expect(results.map(r=>r.status).sort()).toEqual([201,409]);
  });

  it("replays one booking once and rejects a reused key with changed data",async()=>{
    const f=await fixture();const key=crypto.randomUUID();const body=booking(f);
    const responses=await Promise.all([post(owner,"/api/rentals/reserve",body,key),post(owner,"/api/rentals/reserve",body,key)]);
    expect(responses.map(r=>r.status).sort()).toEqual([200,201]);
    expect(responses[0].body.result.id).toBe(responses[1].body.result.id);
    expect((await post(owner,"/api/rentals/reserve",{...body,notes:"different"},key)).status).toBe(409);
    expect((await request(app).post("/api/rentals/reserve").send(body)).status).toBe(401);
  });

  it("requires payment at pickup, counts one handover, and settles damage through the deposit",async()=>{
    const f=await fixture();const id=await reserve(f);
    expect((await post(owner,`/api/rentals/${id}/pickup`,{collectFeePaise:0})).status).toBe(400);
    expect((await post(owner,`/api/rentals/${id}/pickup`,{collectFeePaise:300001})).status).toBe(400);
    const key=crypto.randomUUID();
    expect((await post(owner,`/api/rentals/${id}/pickup`,{collectFeePaise:300000},key)).status).toBe(200);
    expect((await post(owner,`/api/rentals/${id}/pickup`,{collectFeePaise:300000},key)).body.replayed).toBe(true);
    expect((await post(owner,`/api/rentals/${id}/return`,{startCleaning:true})).status).toBe(200);
    expect((await post(owner,`/api/rentals/${id}/settle`,{damageChargePaise:30000,depositDeductPaise:30000,depositRefundPaise:70000})).status).toBe(200);
    const dress=(await owner.get(`/api/reports/dresses/${f.piece}`)).body.dress;
    expect(dress.timesRented).toBe(1);expect(dress.customerTotalDuePaise).toBe(0);expect(dress.depositHeldPaise).toBe(0);
    const rental=(await owner.get("/api/rentals")).body.rentals.find((r:any)=>r.id===id);expect(Number(rental.customer_due_paise)).toBe(0);
    const client=(await owner.get(`/api/customers/${f.customer}/history`)).body;expect(client.balanceSummary.balanceDuePaise).toBe(0);
    expect((await post(owner,`/api/rentals/pieces/${f.piece}/care/complete`,{})).status).toBe(200);
    expect((await pool.query("SELECT count(*) FROM customer_payments WHERE customer_id=$1",[f.customer])).rows[0].count).toBe("2");
  });

  it("rejects settlement leaving a deposit stranded",async()=>{
    const f=await fixture();const id=await reserve(f,{advancePaise:500000});
    await post(owner,`/api/rentals/${id}/pickup`,{collectFeePaise:0});await post(owner,`/api/rentals/${id}/return`,{});
    expect((await post(owner,`/api/rentals/${id}/settle`,{depositRefundPaise:99999})).status).toBe(400);
  });

  it("cancels with bounded fee/deposit refunds and no phantom customer due",async()=>{
    const f=await fixture();const id=await reserve(f);
    expect((await post(owner,`/api/rentals/${id}/cancel`,{reason:"Client cancelled",refundFeePaise:200000,refundDepositPaise:100001})).status).toBe(400);
    const cancelled=await post(owner,`/api/rentals/${id}/cancel`,{reason:"Client cancelled",refundFeePaise:200000,refundDepositPaise:100000});
    expect(cancelled.status,JSON.stringify(cancelled.body)).toBe(200);
    const balance=(await pool.query("SELECT * FROM source_balances WHERE rental_id=$1",[id])).rows[0];expect(Number(balance.due_paise)).toBe(0);expect(Number(balance.credit_paise)).toBe(0);
    const d=(await owner.get(`/api/reports/dresses/${f.piece}`)).body.dress;expect(d.timesRented).toBe(0);
  });

  it("prevents two counters selling the last retail unit",async()=>{
    const f=await fixture();
    await post(owner,"/api/inventory/opening-stock",{variantId:f.variant,quantity:1,unit:"unit"});
    const body={customerId:f.customer,lines:[{variantId:f.variant,quantity:1,unitPricePaise:1200000}],paidNowPaise:1200000};
    const results=await Promise.all([post(owner,"/api/sales/confirm",body),post(owner,"/api/sales/confirm",body)]);
    expect(results.filter(r=>r.status===201)).toHaveLength(1);expect(results.filter(r=>r.status===400)).toHaveLength(1);
    expect(Number((await pool.query("SELECT quantity FROM stock_balances WHERE variant_id=$1",[f.variant])).rows[0].quantity)).toBe(0);
  });

  it("records retail refund allocations without duplicate refund/restock",async()=>{
    const f=await fixture();await post(owner,"/api/inventory/opening-stock",{variantId:f.variant,quantity:1,unit:"unit"});
    const sale=await post(owner,"/api/sales/confirm",{customerId:f.customer,lines:[{variantId:f.variant,quantity:1,unitPricePaise:1200000}],paidNowPaise:1200000});
    const line=(await pool.query("SELECT id FROM sale_lines WHERE sale_id=$1",[sale.body.result.id])).rows[0].id;
    const body={saleLineId:line,returnedQty:1,restockableQty:1,refundAmountPaise:1200000,reason:"Returned in good condition"};const key=crypto.randomUUID();
    expect((await post(owner,"/api/sales/return",body,key)).status).toBe(201);
    expect((await post(owner,"/api/sales/return",body,key)).body.replayed).toBe(true);
    expect((await post(owner,"/api/sales/return",body)).status).toBe(400);
    const balance=(await pool.query("SELECT * FROM source_balances WHERE sale_id=$1",[sale.body.result.id])).rows[0];
    expect(Number(balance.due_paise)).toBe(0);expect(Number(balance.credit_paise)).toBe(0);
  });

  it("prevents stage shortcuts and applies custom advance exactly once at delivery",async()=>{
    const f=await fixture();
    const created=await post(owner,"/api/custom-orders",{customerId:f.customer,estimatePaise:1500000,advancePaise:500000,
      assignedTailorId:tailorId,trialDueAt:iso(24),deliveryDueAt:iso(48),measurements:[{fieldName:"Waist",value:28,unit:"inch"}]});
    expect(created.status).toBe(201);const id=created.body.result.id;
    expect((await post(owner,`/api/custom-orders/${id}/stage`,{toStage:"cancelled"})).status).toBe(400);
    for(const stage of ["cutting","stitching","trial","ready"])expect((await post(owner,`/api/custom-orders/${id}/stage`,{toStage:stage})).status).toBe(200);
    expect((await post(owner,`/api/custom-orders/${id}/deliver`,{collectNowPaise:0})).status).toBe(400);
    const result=await post(owner,`/api/custom-orders/${id}/deliver`,{collectNowPaise:1000000});expect(result.status).toBe(200);expect(result.body.result.duePaise).toBe(0);
    const doc=(await owner.get(`/api/documents/${result.body.result.documentId}`)).body.document;
    expect(doc.totals_snapshot.totalPaise).toBe(1500000);expect(doc.totals_snapshot.priorAdvancePaise).toBe(500000);
  });

  it("deduplicates scheduled alerts, updates dates, and separates read from resolution",async()=>{
    const f=await fixture();const id=await reserve(f);await tick();await tick();
    let alerts=(await pool.query("SELECT n.* FROM notifications n JOIN notification_recipients nr ON nr.notification_id=n.id WHERE n.source_id=$1 AND nr.staff_id=$2 AND n.state='active'",[id,ownerId])).rows;
    const pickup=alerts.find((n:any)=>n.event_type==="pickup_approaching");expect(pickup).toBeTruthy();
    await owner.post(`/api/notifications/${pickup.id}/read`).send({});
    expect((await pool.query("SELECT state FROM notifications WHERE id=$1",[pickup.id])).rows[0].state).toBe("active");
    const rescheduled=await post(owner,`/api/rentals/${id}/reschedule`,{scheduledPickupAt:iso(100),scheduledReturnAt:iso(150)});expect(rescheduled.status).toBe(200);
    await tick();expect((await pool.query("SELECT state FROM notifications WHERE id=$1",[pickup.id])).rows[0].state).not.toBe("active");
    const jobs=(await pool.query("SELECT * FROM scheduled_notifications WHERE source_id=$1 AND state='pending'",[id])).rows;expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.every((j:any)=>j.source_revision===2)).toBe(true);
  });

  it("resolves overdue return after actual return while settlement remains separate",async()=>{
    const f=await fixture();const id=await reserve(f,{advancePaise:500000});await post(owner,`/api/rentals/${id}/pickup`,{collectFeePaise:0});
    await pool.query("UPDATE rentals SET scheduled_pickup_at=now()-interval '3 days',scheduled_return_at=now()-interval '1 day',blocked_until_at=now() WHERE id=$1",[id]);
    await tick();await tick();expect(Number((await pool.query("SELECT count(*) FROM notifications WHERE source_id=$1 AND event_type='return_overdue' AND state='active'",[id])).rows[0].count)).toBe(1);
    await post(owner,`/api/rentals/${id}/return`,{startCleaning:true});await tick();
    expect(Number((await pool.query("SELECT count(*) FROM notifications WHERE source_id=$1 AND event_type='return_overdue' AND state='active'",[id])).rows[0].count)).toBe(0);
    expect(Number((await pool.query("SELECT count(*) FROM notifications WHERE source_id=$1 AND event_type='deposit_settlement_pending' AND state='active'",[id])).rows[0].count)).toBe(1);
  });

  it("does not advertise stale outbox bookings or leak other tailors' milestones",async()=>{
    const f=await fixture();const id=await reserve(f);await post(owner,`/api/rentals/${id}/cancel`,{reason:"Cancelled before worker",refundFeePaise:200000,refundDepositPaise:100000});
    const created=await post(owner,"/api/custom-orders",{customerId:f.customer,estimatePaise:100000,assignedTailorId:tailorId,trialDueAt:iso(2),deliveryDueAt:iso(4)});expect(created.status).toBe(201);
    await tick();
    expect(Number((await pool.query("SELECT count(*) FROM notifications WHERE source_id=$1 AND state='active'",[id])).rows[0].count)).toBe(0);
    const mine=(await tailor.get("/api/notifications")).body.notifications;
    expect(mine.some((n:any)=>n.source_id===created.body.result.id)).toBe(true);
    expect(mine.every((n:any)=>n.source_table==="custom_orders")).toBe(true);
  });

  it("receives rental pieces without adding retail units, then allocates a supplier payment",async()=>{
    const f=await fixture();const supplier=(await pool.query("INSERT INTO suppliers(name,created_by) VALUES('Test fabrics',$1) RETURNING id",[ownerId])).rows[0].id;
    const code=`RECEIVED-${crypto.randomUUID()}`;
    const purchase=await post(owner,"/api/purchasing/purchases",{supplierId:supplier,invoiceNumber:crypto.randomUUID(),invoiceDate:new Date().toISOString().slice(0,10),paidNowPaise:900000,
      lines:[{stockType:"rental",variantId:f.variant,description:"Bridal dress",quantity:1,unitCostPaise:1200000,pieceCodes:[code]}]});
    expect(purchase.status,JSON.stringify(purchase.body)).toBe(201);
    const detail=(await owner.get(`/api/purchasing/purchases/${purchase.body.result.id}`)).body;
    expect(detail.pieces).toHaveLength(1);expect(detail.pieces[0].payment_allocation_status).toBe("unallocated");
    const allocation=await post(owner,"/api/purchasing/allocate-payment-to-piece",{supplierAllocationId:detail.payments[0].id,pieceAcquisitionId:detail.pieces[0].id,amountPaise:900000,allocationBasis:"Owner-approved single-dress payment"});
    expect(allocation.status,JSON.stringify(allocation.body)).toBe(201);
    const d=(await owner.get(`/api/reports/dresses/${detail.pieces[0].piece_id}`)).body.dress;expect(d.purchasePaidAllocatedPaise).toBe(900000);expect(d.supplierDuePaise).toBe(300000);
    const units=(await pool.query("SELECT COALESCE(sum(quantity),0) AS qty FROM stock_balances WHERE variant_id=$1",[f.variant])).rows[0].qty;expect(Number(units)).toBe(0);
    expect((await owner.get(`/api/purchasing/purchases/${purchase.body.result.id}`)).status).toBe(200);
    expect((await counter.get(`/api/purchasing/purchases/${purchase.body.result.id}`)).status).toBe(403);
  });

  it("receives two materials on one supplier invoice and issues only available stock to tailoring",async()=>{
    const f=await fixture();
    const supplier=(await pool.query("INSERT INTO suppliers(name,created_by) VALUES('Walkthrough fabrics',$1) RETURNING id",[ownerId])).rows[0].id;
    const materials=[];
    for(const name of ["Fabric","Lining"]){
      const result=await post(owner,"/api/catalogue/materials",{materialCode:crypto.randomUUID(),name,baseUnit:"metre"});
      expect(result.status,JSON.stringify(result.body)).toBe(201);
      materials.push(result.body.material.id);
    }
    const [fabric,lining]=materials;
    const purchase=await post(owner,"/api/purchasing/purchases",{
      supplierId:supplier,invoiceNumber:crypto.randomUUID(),invoiceDate:new Date().toISOString().slice(0,10),paidNowPaise:200000,
      lines:[
        {stockType:"material",materialId:fabric,description:"Fabric",quantity:20,unit:"metre",unitCostPaise:20000},
        {stockType:"material",materialId:lining,description:"Lining",quantity:10,unit:"metre",unitCostPaise:10000},
      ]
    });
    expect(purchase.status,JSON.stringify(purchase.body)).toBe(201);
    const stock=async(id:string)=>Number((await pool.query("SELECT quantity FROM stock_balances WHERE material_id=$1",[id])).rows[0].quantity);
    expect(await stock(fabric)).toBe(20);
    expect(await stock(lining)).toBe(10);
    const order=await post(owner,"/api/custom-orders",{customerId:f.customer,estimatePaise:1500000,advancePaise:500000,assignedTailorId:tailorId});
    expect(order.status,JSON.stringify(order.body)).toBe(201);
    const path=`/api/custom-orders/${order.body.result.id}/materials`;
    const issued=await post(owner,path,{materialId:fabric,quantity:3,unit:"metre"});
    expect(issued.status,JSON.stringify(issued.body)).toBe(201);
    expect((await post(owner,path,{materialId:fabric,quantity:18,unit:"metre"})).status).toBe(400);
    expect(await stock(fabric)).toBe(17);
    expect(await stock(lining)).toBe(10);
  });

  it("allocates one expense across dresses once and rejects excess shares",async()=>{
    const a=await fixture(),b=await fixture();
    const expense=await post(owner,"/api/expenses",{category:"Cleaning",expenseDate:new Date().toISOString().slice(0,10),amountPaise:100000,method:"cash"});expect(expense.status).toBe(201);
    const body={expenseId:expense.body.result.id,allocations:[{pieceId:a.piece,costCategory:"cleaning",costDate:new Date().toISOString().slice(0,10),amountPaise:60000},{pieceId:b.piece,costCategory:"cleaning",costDate:new Date().toISOString().slice(0,10),amountPaise:40000}]};const key=crypto.randomUUID();
    expect((await post(owner,"/api/expenses/allocate",body,key)).status).toBe(201);expect((await post(owner,"/api/expenses/allocate",body,key)).status).toBe(200);
    expect((await post(owner,"/api/expenses/allocate",body)).status).toBe(400);
    expect(Number((await pool.query("SELECT sum(amount_paise) AS total FROM piece_cost_allocations WHERE expense_id=$1",[expense.body.result.id])).rows[0].total)).toBe(100000);
    expect((await pool.query("SELECT count(*) FROM expenses WHERE id=$1",[expense.body.result.id])).rows[0].count).toBe("1");
  });

  it("includes configured rental tax in dues and excludes it from dress recovery",async()=>{
    await pool.query("UPDATE business_settings SET tax_mode='exclusive',default_tax_rate_bps=1800 WHERE id=1");
    try{
      const f=await fixture();const id=await reserve(f,{advancePaise:200000});
      const pickup=await post(owner,`/api/rentals/${id}/pickup`,{collectFeePaise:390000});expect(pickup.status,JSON.stringify(pickup.body)).toBe(200);
      const source=(await pool.query("SELECT * FROM source_balances WHERE rental_id=$1",[id])).rows[0];expect(Number(source.charged_paise)).toBe(590000);expect(Number(source.due_paise)).toBe(0);
      const d=(await owner.get(`/api/reports/dresses/${f.piece}`)).body.dress;expect(d.performedFeeCollectedPaise).toBe(500000);expect(d.customerTotalDuePaise).toBe(0);
    }finally{await pool.query("UPDATE business_settings SET tax_mode='unconfigured',default_tax_rate_bps=0 WHERE id=1");}
  });

  it("updates the agreed tailoring price through linked charges and settles inclusive tax once",async()=>{
    await pool.query("UPDATE business_settings SET tax_mode='inclusive',default_tax_rate_bps=1800 WHERE id=1");
    try{
      const f=await fixture();const created=await post(owner,"/api/custom-orders",{customerId:f.customer,estimatePaise:1180000,advancePaise:500000});expect(created.status).toBe(201);const id=created.body.result.id;
      const price=await owner.patch(`/api/custom-orders/${id}/price`).set("Idempotency-Key",crypto.randomUUID()).send({amountPaise:1416000,reason:"Customer approved added embroidery"});expect(price.status,JSON.stringify(price.body)).toBe(200);
      for(const stage of ["cutting","stitching","trial","ready"])await post(owner,`/api/custom-orders/${id}/stage`,{toStage:stage});
      const delivered=await post(owner,`/api/custom-orders/${id}/deliver`,{collectNowPaise:916000});expect(delivered.status,JSON.stringify(delivered.body)).toBe(200);
      const source=(await pool.query("SELECT * FROM source_balances WHERE custom_order_id=$1",[id])).rows[0];expect(Number(source.charged_paise)).toBe(1416000);expect(Number(source.due_paise)).toBe(0);
    }finally{await pool.query("UPDATE business_settings SET tax_mode='unconfigured',default_tax_rate_bps=0 WHERE id=1");}
  });

  it("serves each operational register and period report with role protection",async()=>{
    for(const type of ["sales","rentals","tailoring","receipts","outstanding","purchases","expenses","stock","deposits","tax"]){
      const result=await owner.get(`/api/reports/register?type=${type}`);expect(result.status,`${type}: ${JSON.stringify(result.body)}`).toBe(200);
    }
    expect((await counter.get("/api/reports/register?type=expenses")).status).toBe(403);
    expect((await tailor.get("/api/reports/register?type=receipts")).status).toBe(403);
    const today=new Date().toISOString().slice(0,10);expect((await owner.get(`/api/reports/dress-performance?from=${today}&to=${today}`)).status).toBe(200);
  });

  it("reverses an incorrect expense and its dress shares with an audit trail",async()=>{
    const f=await fixture();const expense=await post(owner,"/api/expenses",{category:"Correction check",expenseDate:new Date().toISOString().slice(0,10),amountPaise:50000,method:"cash"});
    await post(owner,"/api/expenses/allocate",{expenseId:expense.body.result.id,allocations:[{pieceId:f.piece,costCategory:"repair",costDate:new Date().toISOString().slice(0,10),amountPaise:50000}]});
    const key=crypto.randomUUID();const r=await post(owner,`/api/expenses/${expense.body.result.id}/reverse`,{reason:"Duplicate bill entered by mistake"},key);expect(r.status,JSON.stringify(r.body)).toBe(200);
    expect((await post(owner,`/api/expenses/${expense.body.result.id}/reverse`,{reason:"Duplicate bill entered by mistake"},key)).body.replayed).toBe(true);
    const d=(await owner.get(`/api/reports/dresses/${f.piece}`)).body.dress;expect(d.directCareCostsPaise).toBe(0);
    expect((await post(owner,"/api/expenses/allocate",{expenseId:expense.body.result.id,allocations:[{pieceId:f.piece,costCategory:"repair",costDate:new Date().toISOString().slice(0,10),amountPaise:1}]})).status).toBe(400);
  });

  it("tracks manual care, blocks care completion for retired dresses and preserves history",async()=>{
    const f=await fixture();expect((await post(owner,`/api/rentals/pieces/${f.piece}/care/start`,{careType:"repair",notes:"Replace damaged hook",expectedReadyAt:iso(24)})).status).toBe(201);
    expect((await post(owner,`/api/rentals/pieces/${f.piece}/care/complete`,{})).status).toBe(200);
    const retired=await post(owner,`/api/rentals/pieces/${f.piece}/retire`,{reason:"Owner approved retirement"});expect(retired.status,JSON.stringify(retired.body)).toBe(200);
    expect((await post(owner,`/api/rentals/pieces/${f.piece}/care/complete`,{})).status).toBe(409);
    expect((await post(owner,"/api/rentals/reserve",booking(f))).status).toBe(409);
  });

  it("protects file access and does not expose financial fields in tailor stage responses",async()=>{
    const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL1sAAAAASUVORK5CYII=","base64");
    const image=await owner.post("/api/files").field("accessPolicy","staff").attach("file",png,{filename:"reference.png",contentType:"image/png"});expect(image.status).toBe(201);
    const f=await fixture();const created=await post(owner,"/api/custom-orders",{customerId:f.customer,estimatePaise:100000,referenceFileId:image.body.file.id,assignedTailorId:tailorId});expect(created.status).toBe(201);
    expect((await tailor.get(`/api/files/${image.body.file.id}`)).status).toBe(200);
    const stage=await post(tailor,`/api/custom-orders/${created.body.result.id}/stage`,{toStage:"cutting",note:"Cutting started"});expect(stage.status).toBe(200);expect(stage.body.order).not.toHaveProperty("estimate_paise");
    const privateFile=await owner.post("/api/files").field("accessPolicy","owner_only").attach("file",png,{filename:"proof.png",contentType:"image/png"});expect(privateFile.status).toBe(201);
    expect((await counter.get(`/api/files/${privateFile.body.file.id}`)).status).toBe(403);
    expect((await tailor.get(`/api/files/${privateFile.body.file.id}`)).status).toBe(403);
    const invalid=await owner.post("/api/files").attach("file",Buffer.from("not a PNG"),{filename:"fake.png",contentType:"image/png"});expect(invalid.status).toBe(400);
  });

  it("keeps finance trial balances and account period continuity reconciled",async()=>{
    const q="from=2026-01-01&to=2027-12-31";
    const overview=await owner.get(`/api/finance/overview?${q}`);expect(overview.status).toBe(200);
    expect(overview.body.accounts.reduce((sum:number,a:any)=>sum+a.closing_paise,0)).toBe(0);
    const {summary,monthly,accounts}=overview.body;
    expect(monthly.reduce((total:number,row:any)=>total+row.net_sales_paise,0)).toBe(summary.billed_paise-summary.tax_paise);
    expect(monthly.reduce((total:number,row:any)=>total+row.earned_paise,0)).toBe(summary.earned_paise);
    expect(monthly.reduce((total:number,row:any)=>total+row.expenses_paise,0)).toBe(summary.expenses_paise);
    const closing=(code:string)=>accounts.find((account:any)=>account.code===code).closing_paise;
    expect(-closing("2300")-closing("2310")).toBe(summary.unperformed_billing_paise);
    for(const code of ["1010","1020","1030","1100","2100","2200","2300","2310"]){
      const r=await owner.get(`/api/finance/ledger?${q}&account=${code}`);expect(r.status).toBe(200);
      expect(r.body.opening_paise+r.body.debit_paise-r.body.credit_paise).toBe(r.body.closing_paise);
      expect(r.body.closing_paise).toBe(closing(code));
    }
    for(const type of ["summary","sales","ledger","trial"]){
      const csv=await owner.get(`/api/finance/export?${q}&type=${type}&format=csv`);
      expect(csv.status).toBe(200);
      expect(csv.text.split("\r\n")[0]).toContain("INR");
      expect((await owner.get(`/api/finance/export?${q}&type=${type}&format=xlsx`)).status).toBe(200);
    }
    expect((await owner.get('/api/finance/ledger?from=2000-01-01&to=2027-01-01')).status).toBe(400);
    expect((await counter.get(`/api/finance/overview?${q}`)).status).toBe(403);
    expect((await owner.get('/api/finance/overview?from=2026-12-31&to=2026-01-01')).status).toBe(400);
  });
  it("identifies retail payment choices by immutable invoice reference and date",async()=>{
    const row=(await pool.query("SELECT s.customer_id,d.document_number FROM sales s JOIN documents d ON d.id=s.document_id LIMIT 1")).rows[0];
    if(!row)throw new Error("Retail fixtures must exist");
    const r=await owner.get(`/api/payments/charges?customerId=${row.customer_id}`);expect(r.status).toBe(200);
    const choices=r.body.charges.filter((c:any)=>c.sale_id);expect(choices.length).toBeGreaterThan(0);
    expect(choices.every((c:any)=>c.source_reference&&c.source_date)).toBe(true);
  });

  it("stores centimetre and inch measurements independently without rewriting earlier orders",async()=>{
    const f=await fixture();const ids=[];
    for(const [unit,value] of [["cm",100],["inch",39.37]] as const){
      const r=await post(owner,"/api/custom-orders",{customerId:f.customer,estimatePaise:0,advancePaise:0,measurements:[{fieldName:"Bust",value,unit}]});expect(r.status).toBe(201);ids.push(r.body.result.id);
      const m=(await pool.query("SELECT * FROM order_measurements WHERE custom_order_id=$1",[r.body.result.id])).rows[0];expect(m.unit).toBe(unit);expect(Number(m.value_decimal)).toBe(value);
    }
    expect(Number((await pool.query("SELECT value_decimal FROM order_measurements WHERE custom_order_id=$1",[ids[0]])).rows[0].value_decimal)).toBe(100);
  });
  it("preserves the 45000 less 5000 discount sale and zero balance",async()=>{
    const f=await fixture();await post(owner,"/api/inventory/opening-stock",{variantId:f.variant,quantity:1,unit:"unit"});
    const old=(await pool.query("SELECT tax_mode FROM business_settings WHERE id=1")).rows[0];
    try{await pool.query("UPDATE business_settings SET tax_mode='none' WHERE id=1");
      const r=await post(owner,"/api/sales/confirm",{customerId:f.customer,lines:[{variantId:f.variant,quantity:1,unitPricePaise:4500000,discountPaise:500000}],paidNowPaise:4000000,paymentMethod:"upi",paymentReference:"WALKTHROUGH-UPI"});expect(r.status).toBe(201);
      const balance=(await pool.query("SELECT * FROM source_balances WHERE sale_id=$1",[r.body.result.id])).rows[0];expect(Number(balance.due_paise)).toBe(0);expect(Number(balance.settled_paise)).toBe(4000000);
      const payment=(await pool.query("SELECT reference_text FROM customer_payments WHERE customer_id=$1",[f.customer])).rows[0];
      expect(payment.reference_text).toBe("WALKTHROUGH-UPI");
    }finally{await pool.query("UPDATE business_settings SET tax_mode=$1 WHERE id=1",[old.tax_mode]);}
  });

 it("separates a credit sale return credit from actual collected refund",async()=>{
  const f=await fixture();await post(owner,"/api/inventory/opening-stock",{variantId:f.variant,quantity:1,unit:"unit"});
  const old=(await pool.query("SELECT tax_mode FROM business_settings WHERE id=1")).rows[0];
  try{await pool.query("UPDATE business_settings SET tax_mode='none' WHERE id=1");
   const sale=await post(owner,"/api/sales/confirm",{customerId:f.customer,lines:[{variantId:f.variant,quantity:1,unitPricePaise:4500000}],paidNowPaise:1000000,paymentDueAt:iso(24)});expect(sale.status).toBe(201);
   const line=(await pool.query("SELECT id FROM sale_lines WHERE sale_id=$1",[sale.body.result.id])).rows[0];
   const body={saleLineId:line.id,returnedQty:1,restockableQty:0,creditAmountPaise:4500000,refundAmountPaise:4500000,reason:"Inspected return; not restocked",refundMethod:"upi"};
   expect((await post(owner,"/api/sales/return",body)).status).toBe(400);
   const key=crypto.randomUUID();expect((await post(owner,"/api/sales/return",{...body,refundAmountPaise:1000000},key)).status).toBe(201);
   expect((await post(owner,"/api/sales/return",{...body,refundAmountPaise:1000000},key)).body.replayed).toBe(true);
   const b=(await pool.query("SELECT * FROM source_balances WHERE sale_id=$1",[sale.body.result.id])).rows[0];expect(Number(b.due_paise)).toBe(0);expect(Number(b.credit_paise)).toBe(0);
  }finally{await pool.query("UPDATE business_settings SET tax_mode=$1 WHERE id=1",[old.tax_mode]);}
 });
 it("labels all transaction CSV money as rupees and preserves date-only purchase values",async()=>{
  for(const type of ["sales","rentals","tailoring","receipts","outstanding","purchases","expenses","stock","deposits","tax"]){
   const json=await owner.get(`/api/reports/register?type=${type}`);expect(json.status).toBe(200);
   const csv=await owner.get(`/api/reports/register?type=${type}&format=csv`);expect(csv.status).toBe(200);
   const header=csv.text.split("\r\n")[0];expect(header).not.toContain("paise");
   for(const key of json.body.moneyColumns)expect(header).toContain(key.replace(/_paise$/,"_inr"));
   const x=await owner.get(`/api/reports/register?type=${type}&format=xlsx`);expect(x.status).toBe(200);expect(x.headers["content-type"]).toContain("spreadsheetml");
   if(type==="purchases")expect(json.body.rows.every((r:any)=>/^\d{4}-\d{2}-\d{2}$/.test(r.invoice_date))).toBe(true);
  }
 });
 it("rejects excess discounts and stock quantities before posting a sale",async()=>{
  const f=await fixture();await post(owner,"/api/inventory/opening-stock",{variantId:f.variant,quantity:3,unit:"unit"});
  const body={customerId:f.customer,lines:[{variantId:f.variant,quantity:4,unitPricePaise:4500000}],paidNowPaise:0,paymentDueAt:iso(24)};
  expect((await post(owner,"/api/sales/confirm",body)).status).toBe(400);
  expect((await post(owner,"/api/sales/confirm",{...body,lines:[{variantId:f.variant,quantity:1,unitPricePaise:4500000,discountPaise:5000000}]})).status).toBe(400);
  expect(Number((await pool.query("SELECT quantity FROM stock_balances WHERE variant_id=$1",[f.variant])).rows[0].quantity)).toBe(3);
 });
});
