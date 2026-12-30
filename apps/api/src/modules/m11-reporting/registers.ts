import { Router } from "express";
import { z } from "zod";
import { pool } from "../../shared/db/client.js";
import { requireAuth } from "../../shared/auth/index.js";
import { asyncHandler } from "../../shared/http/asyncHandler.js";
import { createWorkbook } from "../../shared/money/workbook.js";
import { BadRequestError,ForbiddenError } from "../../shared/errors/index.js";
import { escapeCsvCell } from "../../shared/money/documents.js";
export const registerRouter=Router();registerRouter.use(requireAuth);
const definitions:Record<string,{owner?:boolean;date:string;sql:string;money:string[]}>={
  sales:{date:"s.confirmed_at",sql:"SELECT d.document_number,c.full_name AS customer,s.confirmed_at,s.total_paise,b.settled_paise,b.due_paise FROM sales s JOIN customers c ON c.id=s.customer_id LEFT JOIN documents d ON d.id=s.document_id LEFT JOIN source_balances b ON b.sale_id=s.id",money:["total_paise","settled_paise","due_paise"]},
  rentals:{date:"r.scheduled_pickup_at",sql:"SELECT r.booking_number,p.piece_code,c.full_name AS customer,r.status,r.scheduled_pickup_at,r.scheduled_return_at,r.actual_pickup_at,r.actual_return_at,b.charged_paise,b.settled_paise,b.due_paise FROM rentals r JOIN rental_pieces p ON p.id=r.piece_id JOIN customers c ON c.id=r.customer_id LEFT JOIN source_balances b ON b.rental_id=r.id",money:["charged_paise","settled_paise","due_paise"]},
  tailoring:{date:"o.created_at",sql:"SELECT o.order_number,c.full_name AS customer,o.stage,o.trial_due_at,o.delivery_due_at,b.charged_paise,b.settled_paise,b.due_paise FROM custom_orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN source_balances b ON b.custom_order_id=o.id",money:["charged_paise","settled_paise","due_paise"]},
  receipts:{date:"p.occurred_at",sql:"SELECT c.full_name AS customer,p.direction,p.method,COALESCE(NULLIF(p.reference_text,''),(SELECT string_agg(DISTINCT COALESCE(doc.document_number,r.booking_number,o.order_number),', ') FROM payment_allocations a JOIN charges ch ON ch.id=a.charge_id LEFT JOIN sales sa ON sa.id=ch.sale_id LEFT JOIN documents doc ON doc.id=sa.document_id LEFT JOIN rentals r ON r.id=ch.rental_id LEFT JOIN custom_orders o ON o.id=ch.custom_order_id WHERE a.customer_payment_id=p.id)) AS reference_text,p.amount_paise,p.occurred_at FROM customer_payments p JOIN customers c ON c.id=p.customer_id",money:["amount_paise"]},
  outstanding:{date:"COALESCE(r.created_at,o.created_at,s.confirmed_at)",sql:"SELECT c.full_name AS customer,COALESCE(r.booking_number,o.order_number,d.document_number) AS order_reference,b.due_paise,b.credit_paise FROM source_balances b JOIN customers c ON c.id=b.customer_id LEFT JOIN rentals r ON r.id=b.rental_id LEFT JOIN custom_orders o ON o.id=b.custom_order_id LEFT JOIN sales s ON s.id=b.sale_id LEFT JOIN documents d ON d.id=s.document_id",money:["due_paise","credit_paise"]},
  purchases:{owner:true,date:"p.invoice_date",sql:"SELECT p.invoice_number,s.name AS supplier,to_char(p.invoice_date,'YYYY-MM-DD') AS invoice_date,p.payment_due_at,p.total_paise,COALESCE((SELECT sum(amount_paise) FROM supplier_allocations a WHERE a.purchase_id=p.id),0)::bigint AS paid_paise FROM purchases p JOIN suppliers s ON s.id=p.supplier_id",money:["total_paise","paid_paise"]},
  expenses:{owner:true,date:"e.expense_date",sql:"SELECT e.category,to_char(e.expense_date,'YYYY-MM-DD') AS expense_date,e.method,e.notes,(CASE WHEN e.reverses_expense_id IS NULL THEN e.amount_paise ELSE -e.amount_paise END)::bigint AS amount_paise FROM expenses e",money:["amount_paise"]},
  stock:{date:"m.occurred_at",sql:"SELECT COALESCE(v.sku,mt.material_code) AS item,m.movement_type,m.signed_qty,m.unit,m.reason,m.occurred_at FROM stock_movements m LEFT JOIN variants v ON v.id=m.variant_id LEFT JOIN materials mt ON mt.id=m.material_id",money:[]},
  deposits:{date:"e.occurred_at",sql:"SELECT r.booking_number,p.piece_code,e.entry_type,e.method,e.amount_paise,e.occurred_at FROM deposit_entries e JOIN rentals r ON r.id=e.rental_id JOIN rental_pieces p ON p.id=r.piece_id",money:["amount_paise"]},
  tax:{owner:true,date:"q.posted_at",sql:`SELECT * FROM (SELECT c.description,c.charge_category,c.amount_paise,c.posted_at FROM charges c LEFT JOIN charges original ON original.id=c.reverses_charge_id WHERE c.charge_category='tax' OR original.charge_category='tax' UNION ALL SELECT d.document_number,'retail_tax',s.tax_paise,s.confirmed_at FROM sales s JOIN documents d ON d.id=s.document_id WHERE s.tax_paise>0 UNION ALL SELECT a.reason,'retail_tax_credit',-round(s.tax_paise::numeric*a.amount_paise/NULLIF(s.total_paise,0))::bigint,a.created_at FROM adjustments a JOIN sale_lines l ON l.id=a.sale_line_id JOIN sales s ON s.id=l.sale_id WHERE s.tax_paise>0) q`,money:["amount_paise"]},
};
registerRouter.get("/register",asyncHandler(async(req,res)=>{
  if(req.staff!.role==="tailor")throw new ForbiddenError();
  const query=z.object({type:z.enum(["sales","rentals","tailoring","receipts","outstanding","purchases","expenses","stock","deposits","tax"]),from:z.string().date().optional(),to:z.string().date().optional(),format:z.enum(["json","csv","xlsx"]).default("json")}).parse(req.query);
  if(query.from&&query.to&&query.to<query.from)throw new ForbiddenError("End date must not be before start date");
  const def=definitions[query.type]!;if(def.owner&&req.staff!.role!=="owner")throw new ForbiddenError("Owner permission required for this register");
  const extra=query.type==="outstanding"?" AND (b.due_paise>0 OR b.credit_paise>0)":"";
  const timezone="COALESCE((SELECT timezone FROM business_settings WHERE id=1),'Asia/Kolkata')";
  const {rows,fields}=await pool.query(`${def.sql} WHERE ($1::date IS NULL OR ${def.date}>=($1::date::timestamp AT TIME ZONE ${timezone}))
    AND ($2::date IS NULL OR ${def.date}<(($2::date+1)::timestamp AT TIME ZONE ${timezone}))${extra} ORDER BY ${def.date} DESC LIMIT ${query.format==="json"?1000:100001}`,[query.from??null,query.to??null]);
  const columns=fields.map(f=>f.name);
  if(query.format!=="json"&&rows.length>100000)throw new BadRequestError("More than 100,000 rows. Choose a shorter period; no export rows have been omitted.");
  if(query.format==="xlsx"){res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");res.setHeader("Content-Disposition",`attachment; filename="boutique-${query.type}.xlsx"`);res.send(createWorkbook([{name:query.type,columns:columns.map(k=>(k.endsWith("_at")?k+" UTC":k).replaceAll("_paise"," INR").replaceAll("_"," ")),moneyColumns:columns.map((k,i)=>def.money.includes(k)?i:-1).filter(i=>i>=0),rows:rows.map(r=>columns.map(k=>r[k] instanceof Date?r[k].toISOString():def.money.includes(k)&&r[k]!=null?Number(r[k])/100:r[k]))}]));return;}
  if(query.format==="csv"){
    const csv=[columns.map(k=>escapeCsvCell(def.money.includes(k)?k.replace(/_paise$/,"_inr"):k.endsWith("_at")?k+"_utc":k)).join(","),...rows.map(r=>columns.map(k=>escapeCsvCell(r[k] instanceof Date?r[k].toISOString():def.money.includes(k)&&r[k]!=null?Number(r[k])/100:r[k])).join(","))].join("\r\n");
    res.setHeader("Content-Type","text/csv; charset=utf-8");res.setHeader("Content-Disposition",`attachment; filename="boutique-${query.type}.csv"`);res.send("\uFEFF"+csv);return;
  }
  res.json({rows,columns,moneyColumns:def.money,dateBasis:def.date,limit:1000,truncated:rows.length===1000});
}));
