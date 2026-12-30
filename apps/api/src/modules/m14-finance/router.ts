import { Router } from 'express';
import { z } from 'zod';
import { pool,withTransaction,type DbClient } from '../../shared/db/client.js';
import { requireAuth,requireRole } from '../../shared/auth/index.js';
import { asyncHandler,getIdempotencyKey } from '../../shared/http/asyncHandler.js';
import { BadRequestError } from '../../shared/errors/index.js';
import { withIdempotency } from '../../shared/http/idempotency.js';
import { writeAudit } from '../../shared/audit/index.js';
import { escapeCsvCell } from '../../shared/money/documents.js';
import { createWorkbook,type WorkbookSheet } from '../../shared/money/workbook.js';
export const ACCOUNTS=[
 ['1010','Cash','asset'],['1020','UPI clearing','asset'],['1030','Bank / other','asset'],['1100','Customer receivables','asset'],['1500','Stock purchases at cost','asset'],
 ['2100','Supplier payables','liability'],['2200','Refundable rental deposits','liability'],['2300','Unperformed rental billing','liability'],['2310','Undelivered tailoring billing','liability'],['2400','Output tax recorded','liability'],
 ['3100','Owner capital / opening balances','equity'],['4100','Retail sales','income'],['4200','Performed rental fees','income'],['4300','Delivered tailoring fees','income'],['4400','Other service / cancellation fees','income'],['5100','Operating expenses','expense']
].map(([code,name,type])=>({code:code!,name:name!,type:type!}));
const accountCodes=ACCOUNTS.map(a=>a.code);
const dates=z.object({from:z.string().date(),to:z.string().date()}).refine(v=>v.from<=v.to&&Date.parse(v.to)-Date.parse(v.from)<=3660*86400000,'Choose a valid period of up to ten years');
const ledgerQuery=z.object({from:z.string().date(),to:z.string().date(),account:z.string().default('1010'),party:z.string().uuid().optional(),offset:z.coerce.number().int().min(0).max(1000000).default(0),limit:z.coerce.number().int().min(1).max(100).default(50)}).refine(v=>accountCodes.includes(v.account),'Choose a valid ledger account').refine(v=>v.from<=v.to&&Date.parse(v.to)-Date.parse(v.from)<=3660*86400000,'Choose a valid period of up to ten years');
const bounds=`bounds AS (SELECT $1::date::timestamp AT TIME ZONE timezone AS start_at,($2::date+1)::timestamp AT TIME ZONE timezone AS end_at,timezone FROM business_settings WHERE id=1)`;
const numberRows=(rows:any[]):any[]=>rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[key,key.endsWith('_paise')||key==='count'?Number(value):value])));
export const financeRouter=Router();financeRouter.use(requireAuth);
financeRouter.get('/activity',requireRole('owner','counter'),asyncHandler(async(_req,res)=>{
 const {rows}=await pool.query(`WITH day AS (SELECT (now() AT TIME ZONE timezone)::date AS today,timezone FROM business_settings WHERE id=1), tasks AS (
 SELECT r.id,r.booking_number AS reference,c.full_name AS customer,p.piece_code AS detail,'Pickup' AS kind,r.scheduled_pickup_at AS due_at,'/rentals?booking='||r.id AS href,r.status FROM rentals r JOIN customers c ON c.id=r.customer_id JOIN rental_pieces p ON p.id=r.piece_id WHERE r.status='reserved'
 UNION ALL SELECT r.id,r.booking_number,c.full_name,p.piece_code,'Return',r.scheduled_return_at,'/rentals?booking='||r.id,r.status FROM rentals r JOIN customers c ON c.id=r.customer_id JOIN rental_pieces p ON p.id=r.piece_id WHERE r.status='picked_up'
 UNION ALL SELECT o.id,o.order_number,c.full_name,left(o.design_notes,60),'Delivery',o.delivery_due_at,'/custom-orders?order='||o.id,o.stage FROM custom_orders o JOIN customers c ON c.id=o.customer_id WHERE o.stage NOT IN ('delivered','cancelled')
 UNION ALL SELECT o.id,o.order_number,c.full_name,left(o.design_notes,60),'Trial',o.trial_due_at,'/custom-orders?order='||o.id,o.stage FROM custom_orders o JOIN customers c ON c.id=o.customer_id WHERE o.stage IN ('confirmed','cutting','stitching','trial'))
 SELECT t.*,((t.due_at AT TIME ZONE d.timezone)::date<d.today) AS overdue,((t.due_at AT TIME ZONE d.timezone)::date=d.today) AS today FROM tasks t CROSS JOIN day d WHERE t.due_at<(d.today+7)::timestamp AT TIME ZONE d.timezone ORDER BY t.due_at,t.id LIMIT 30`);
 const {rows:daily}=await pool.query(`SELECT COALESCE(sum(amount_paise),0)::bigint AS billed_paise FROM charges CROSS JOIN business_settings b WHERE b.id=1 AND (posted_at AT TIME ZONE b.timezone)::date=(now() AT TIME ZONE b.timezone)::date`);
 res.json({tasks:rows,billedTodayPaise:Number(daily[0].billed_paise)});
}));
financeRouter.use(requireRole('owner'));
financeRouter.get('/accounts',asyncHandler(async(_req,res)=>{
 const [customers,suppliers]=await Promise.all([pool.query('SELECT id,full_name AS name FROM customers ORDER BY full_name'),pool.query('SELECT id,name FROM suppliers ORDER BY name')]);res.json({accounts:ACCOUNTS,customers:customers.rows,suppliers:suppliers.rows});
}));
async function overview(c:DbClient,from:string,to:string){
 const args=[from,to];
 const summary=(await c.query(`WITH ${bounds} SELECT
 COALESCE((SELECT sum(amount_paise) FROM finance_charge_parts,bounds WHERE posted_at>=start_at AND posted_at<end_at),0)::bigint AS billed_paise,
 COALESCE((SELECT sum(tax_component) FROM finance_charge_parts,bounds WHERE posted_at>=start_at AND posted_at<end_at),0)::bigint AS tax_paise,
 COALESCE((SELECT sum(CASE WHEN direction='receipt' THEN amount_paise ELSE -amount_paise END) FROM customer_payments,bounds WHERE occurred_at>=start_at AND occurred_at<end_at),0)::bigint AS collections_paise,
 COALESCE((SELECT sum(amount_paise) FROM customer_payments,bounds WHERE direction='refund' AND occurred_at>=start_at AND occurred_at<end_at),0)::bigint AS refunds_paise,
 COALESCE((SELECT sum(credit_paise-debit_paise) FROM finance_ledger,bounds WHERE account_code IN ('4100','4200','4300','4400') AND occurred_at>=start_at AND occurred_at<end_at),0)::bigint AS earned_paise,
 COALESCE((SELECT sum(debit_paise-credit_paise) FROM finance_ledger,bounds WHERE account_code='5100' AND occurred_at>=start_at AND occurred_at<end_at),0)::bigint AS expenses_paise,
 COALESCE((SELECT sum(credit_paise-debit_paise) FROM finance_ledger,bounds WHERE account_code='2200' AND occurred_at<end_at),0)::bigint AS deposits_held_paise,
 COALESCE((SELECT sum(debit_paise-credit_paise) FROM finance_ledger,bounds WHERE account_code='1100' AND occurred_at<end_at),0)::bigint AS receivables_net_paise,
 COALESCE((SELECT sum(credit_paise-debit_paise) FROM finance_ledger,bounds WHERE account_code='2100' AND occurred_at<end_at),0)::bigint AS payables_net_paise,
 COALESCE((SELECT sum(credit_paise-debit_paise) FROM finance_ledger,bounds WHERE account_code IN ('2300','2310') AND occurred_at<end_at),0)::bigint AS unperformed_billing_paise,
 COALESCE((SELECT sum(debit_paise-credit_paise) FROM finance_ledger,bounds WHERE account_code IN ('1010','1020','1030') AND occurred_at>=start_at AND occurred_at<end_at),0)::bigint AS cash_movement_paise`,args)).rows;
 const monthly=(await c.query(`WITH ${bounds}, months AS (SELECT generate_series(date_trunc('month',$1::date),date_trunc('month',$2::date),interval '1 month') AS month), bill AS (
 SELECT date_trunc('month',posted_at AT TIME ZONE timezone) AS month,SUM(amount_paise-COALESCE(tax_component,0))::bigint AS net_sales_paise,SUM(tax_component)::bigint AS tax_paise,
 SUM(CASE WHEN service='retail' THEN amount_paise-COALESCE(tax_component,0) ELSE 0 END)::bigint AS retail_paise,SUM(CASE WHEN service='rental' THEN amount_paise-COALESCE(tax_component,0) ELSE 0 END)::bigint AS rental_paise,SUM(CASE WHEN service='tailoring' THEN amount_paise-COALESCE(tax_component,0) ELSE 0 END)::bigint AS tailoring_paise
 FROM finance_charge_parts,bounds WHERE posted_at>=start_at AND posted_at<end_at GROUP BY 1), books AS (
 SELECT date_trunc('month',occurred_at AT TIME ZONE timezone) AS month,SUM(CASE WHEN account_code IN ('4100','4200','4300','4400') THEN credit_paise-debit_paise ELSE 0 END)::bigint AS earned_paise,SUM(CASE WHEN account_code='5100' THEN debit_paise-credit_paise ELSE 0 END)::bigint AS expenses_paise
 FROM finance_ledger,bounds WHERE occurred_at>=start_at AND occurred_at<end_at GROUP BY 1)
 SELECT to_char(m.month,'YYYY-MM') AS month,COALESCE(net_sales_paise,0)::bigint AS net_sales_paise,COALESCE(tax_paise,0)::bigint AS tax_paise,COALESCE(retail_paise,0)::bigint AS retail_paise,COALESCE(rental_paise,0)::bigint AS rental_paise,COALESCE(tailoring_paise,0)::bigint AS tailoring_paise,COALESCE(earned_paise,0)::bigint AS earned_paise,COALESCE(expenses_paise,0)::bigint AS expenses_paise FROM months m LEFT JOIN bill b USING(month) LEFT JOIN books k USING(month) ORDER BY m.month`,args)).rows;
 const trial=(await c.query(`WITH ${bounds} SELECT account_code,
 COALESCE(SUM(debit_paise-credit_paise) FILTER(WHERE occurred_at<start_at),0)::bigint AS opening_paise,
 COALESCE(SUM(debit_paise) FILTER(WHERE occurred_at>=start_at),0)::bigint AS debit_paise,
 COALESCE(SUM(credit_paise) FILTER(WHERE occurred_at>=start_at),0)::bigint AS credit_paise,
 SUM(debit_paise-credit_paise)::bigint AS closing_paise FROM finance_ledger,bounds WHERE occurred_at<end_at GROUP BY account_code`,args)).rows;
 const byAccount=new Map(numberRows(trial).map(r=>[r.account_code,r]));
 return {summary:numberRows(summary)[0],monthly:numberRows(monthly),accounts:ACCOUNTS.map(a=>({...a,...(byAccount.get(a.code)??{opening_paise:0,debit_paise:0,credit_paise:0,closing_paise:0})})),from,to};
}
financeRouter.get('/overview',asyncHandler(async(req,res)=>{const q=dates.parse(req.query);const data=await withTransaction(async c=>{await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');return overview(c,q.from,q.to);});res.json(data);}));
async function ledger(c:DbClient,q:z.infer<typeof ledgerQuery>,all=false){
 const args=[q.from,q.to,q.account,q.party??null];
 const totals=(await c.query(`WITH ${bounds} SELECT COALESCE(SUM(debit_paise-credit_paise) FILTER(WHERE occurred_at<start_at),0)::bigint AS opening_paise,
 COALESCE(SUM(debit_paise) FILTER(WHERE occurred_at>=start_at),0)::bigint AS debit_paise,COALESCE(SUM(credit_paise) FILTER(WHERE occurred_at>=start_at),0)::bigint AS credit_paise,
 COALESCE(SUM(debit_paise-credit_paise),0)::bigint AS closing_paise,COUNT(*) FILTER(WHERE occurred_at>=start_at)::int AS count
 FROM finance_ledger,bounds WHERE account_code=$3 AND ($4::uuid IS NULL OR party_id=$4) AND occurred_at<end_at`,args)).rows;
 const balance=numberRows(totals)[0];if(all&&balance.count>100000)throw new BadRequestError('More than 100,000 ledger lines. Export a shorter period; no rows have been silently omitted.');
 const rows=(await c.query(`WITH ${bounds}, entries AS (SELECT l.*,SUM(debit_paise-credit_paise) OVER(ORDER BY occurred_at,event_id,line_id ROWS UNBOUNDED PRECEDING) AS running_balance_paise FROM finance_ledger l,bounds WHERE account_code=$3 AND ($4::uuid IS NULL OR party_id=$4) AND occurred_at<end_at)
 SELECT e.* FROM entries e,bounds WHERE occurred_at>=start_at ORDER BY occurred_at,event_id,line_id LIMIT $5 OFFSET $6`,[...args,all?100000:q.limit,all?0:q.offset])).rows;
 return {rows:numberRows(rows),...balance,account:ACCOUNTS.find(a=>a.code===q.account),offset:all?0:q.offset,limit:all?100000:q.limit,from:q.from,to:q.to};
}
financeRouter.get('/ledger',asyncHandler(async(req,res)=>{const q=ledgerQuery.parse(req.query);res.json(await withTransaction(async c=>{await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');return ledger(c,q);}));}));
financeRouter.get('/export',asyncHandler(async(req,res)=>{
 const query=z.object({from:z.string().date(),to:z.string().date(),type:z.enum(['summary','ledger','sales','trial']).default('summary'),format:z.enum(['csv','xlsx']),account:z.string().default('1010'),party:z.string().uuid().optional()}).parse(req.query);dates.parse(query);
 const sheets:WorkbookSheet[]=await withTransaction(async c=>{await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const notes:WorkbookSheet={name:'Report details',columns:['Field','Value'],rows:[['Period',`${query.from} to ${query.to}`],['Currency','INR; all workbook money cells are rupees'],['Dates','Boutique time zone; end date included'],['Sales basis','Net billing after linked credits; excludes refundable deposits'],['Earned basis','Retail invoice; rental handover; tailoring delivery; approved cancellation'],['Contribution','Earned income less operating expenses; excludes COGS, depreciation and opening stock valuation'],['Cash balances','Recorded movements plus entered opening journals; reconcile to actual bank/cash'],['Generated',new Date().toISOString()]]};
 if(query.type==='ledger'){const d=await ledger(c,ledgerQuery.parse(query),true);return [{name:'Account ledger',columns:['Date UTC','Reference','Party','Description','Debit INR','Credit INR','Running balance INR','Source'],moneyColumns:[4,5,6],rows:d.rows.map((r:any)=>[new Date(r.occurred_at).toISOString(),r.reference,r.party_name,r.description,r.debit_paise/100,r.credit_paise/100,r.running_balance_paise/100,r.source_type])},{name:'Balances',columns:['Balance','INR'],moneyColumns:[1],rows:[['Opening',d.opening_paise/100],['Debits',d.debit_paise/100],['Credits',d.credit_paise/100],['Closing',d.closing_paise/100]]},notes];}
 if(query.type==='sales'){const rows=(await c.query(`WITH ${bounds} SELECT posted_at,reference,party_name,description,service,amount_paise,COALESCE(tax_component,0) AS tax_paise FROM finance_charge_parts,bounds WHERE posted_at>=start_at AND posted_at<end_at ORDER BY posted_at,id LIMIT 100001`,[query.from,query.to])).rows;if(rows.length>100000)throw new BadRequestError('Choose a shorter period to export all sales lines.');return [{name:'Sales and credits',columns:['Date UTC','Reference','Customer','Description','Service','Net sales INR','Tax INR','Total INR'],moneyColumns:[5,6,7],rows:rows.map(r=>[new Date(r.posted_at).toISOString(),r.reference,r.party_name,r.description,r.service,(Number(r.amount_paise)-Number(r.tax_paise))/100,Number(r.tax_paise)/100,Number(r.amount_paise)/100])},notes];}
 const info=await overview(c,query.from,query.to);
 const trial:WorkbookSheet={name:'Trial balance',columns:['Code','Account','Opening Dr less Cr INR','Period debit INR','Period credit INR','Closing Dr less Cr INR'],moneyColumns:[2,3,4,5],rows:info.accounts.map(a=>[a.code,a.name,a.opening_paise/100,a.debit_paise/100,a.credit_paise/100,a.closing_paise/100])};
 if(query.type==='trial')return [trial,notes];
 return [{name:'Monthly sales',columns:['Month','Retail INR','Rental INR','Tailoring INR','Net billing INR','Tax INR','Earned income INR','Operating expenses INR'],moneyColumns:[1,2,3,4,5,6,7],rows:info.monthly.map(r=>[r.month,r.retail_paise/100,r.rental_paise/100,r.tailoring_paise/100,r.net_sales_paise/100,r.tax_paise/100,r.earned_paise/100,r.expenses_paise/100])},{name:'Period summary',columns:['Metric','INR'],moneyColumns:[1],rows:Object.entries(info.summary).map(([key,v])=>[key.replaceAll('_paise','').replaceAll('_',' '),Number(v)/100])},trial,notes];
 });
 const name=`boutique-${query.type}-${query.from}-to-${query.to}.${query.format}`;res.setHeader('Content-Disposition',`attachment; filename="${name}"`);
 if(query.format==='xlsx'){res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(createWorkbook(sheets));}else{const s=sheets[0]!;res.type('text/csv; charset=utf-8').send('\uFEFF'+[s.columns,...s.rows].map(row=>row.map(escapeCsvCell).join(',')).join('\r\n'));}
}));
financeRouter.post('/journals',asyncHandler(async(req,res)=>{
 const body=z.object({date:z.string().date(),description:z.string().trim().min(5).max(500),lines:z.array(z.object({account:z.enum(['1010','1020','1030','3100','5100']),debitPaise:z.number().int().min(0).max(100000000000).default(0),creditPaise:z.number().int().min(0).max(100000000000).default(0)}).refine(v=>(v.debitPaise>0&&v.creditPaise===0)||(v.creditPaise>0&&v.debitPaise===0),'Each line must have either a debit or a credit')).min(2).max(20)}).parse(req.body);
 const debit=body.lines.reduce((s,l)=>s+l.debitPaise,0),credit=body.lines.reduce((s,l)=>s+l.creditPaise,0);if(debit!==credit||debit===0)throw new BadRequestError('Journal debits and credits must balance.');
 const result=await withTransaction(c=>withIdempotency(c,{scope:'finance.journal',key:getIdempotencyKey(req),actorId:req.staff!.id,payload:body},async()=>{const j=(await c.query('INSERT INTO finance_journals(journal_date,description,created_by) VALUES($1,$2,$3) RETURNING id',[body.date,body.description,req.staff!.id])).rows[0];for(const l of body.lines)await c.query('INSERT INTO finance_journal_lines(journal_id,account_code,debit_paise,credit_paise) VALUES($1,$2,$3,$4)',[j.id,l.account,l.debitPaise,l.creditPaise]);await writeAudit(c,{actorId:req.staff!.id,module:'m14',action:'post_balanced_journal',sourceTable:'finance_journals',sourceId:j.id,changes:body});return {id:j.id};}));res.status(201).json(result);
}));
