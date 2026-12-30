import { Router } from "express";
import { z } from "zod";
import { withTransaction } from "../../shared/db/client.js";
import { requireAuth,requireRole } from "../../shared/auth/index.js";
import { asyncHandler,getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { writeAudit } from "../../shared/audit/index.js";
import { ConflictError,NotFoundError } from "../../shared/errors/index.js";
export const expenseReversals=Router();
expenseReversals.post("/:id/reverse",requireAuth,requireRole("owner"),asyncHandler(async(req,res)=>{
  const body=z.object({reason:z.string().min(2).max(500)}).parse(req.body);
  const result=await withTransaction(c=>withIdempotency(c,{scope:"expense.reverse",key:getIdempotencyKey(req),payload:{id:req.params.id,...body},actorId:req.staff!.id},async()=>{
    const e=(await c.query("SELECT * FROM expenses WHERE id=$1 FOR UPDATE",[req.params.id])).rows[0];if(!e)throw new NotFoundError("Expense not found");
    if(e.reverses_expense_id||(await c.query("SELECT id FROM expenses WHERE reverses_expense_id=$1",[e.id])).rows[0])throw new ConflictError("Expense is already reversed or is itself a reversal");
    const reversal=(await c.query("INSERT INTO expenses(category,expense_date,amount_paise,method,notes,reverses_expense_id,created_by) VALUES($1,CURRENT_DATE,$2,$3,$4,$5,$6) RETURNING id",[e.category,e.amount_paise,e.method,body.reason,e.id,req.staff!.id])).rows[0];
    await c.query(`INSERT INTO piece_cost_allocations(piece_id,expense_id,cost_category,cost_date,amount_paise,reverses_allocation_id,notes,created_by)
      SELECT piece_id,$2,cost_category,CURRENT_DATE,-amount_paise,id,$3,$4 FROM piece_cost_allocations WHERE expense_id=$1`,[e.id,reversal.id,body.reason,req.staff!.id]);
    await writeAudit(c,{actorId:req.staff!.id,module:"m10",action:"reverse_expense",sourceTable:"expenses",sourceId:reversal.id,changes:{originalExpenseId:e.id,...body}});return {id:reversal.id};
  }));res.json(result);
}));
