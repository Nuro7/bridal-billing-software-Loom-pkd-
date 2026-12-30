import { Router } from "express";
import { z } from "zod";
import { withTransaction } from "../../shared/db/client.js";
import { requireAuth,requireRole } from "../../shared/auth/index.js";
import { asyncHandler,getIdempotencyKey } from "../../shared/http/asyncHandler.js";
import { withIdempotency } from "../../shared/http/idempotency.js";
import { BadRequestError,ConflictError,NotFoundError } from "../../shared/errors/index.js";
import { writeAudit } from "../../shared/audit/index.js";
export const careRouter=Router();
careRouter.post("/pieces/:pieceId/care/start",requireAuth,requireRole("owner","counter"),asyncHandler(async(req,res)=>{
  const body=z.object({careType:z.enum(["cleaning","repair"]),notes:z.string().min(2).max(500),expectedReadyAt:z.string().datetime()}).parse(req.body);
  const result=await withTransaction(c=>withIdempotency(c,{scope:"dress.start_care",key:getIdempotencyKey(req),payload:{id:req.params.pieceId,...body},actorId:req.staff!.id},async()=>{
    const p=(await c.query("SELECT * FROM rental_pieces WHERE id=$1 FOR UPDATE",[req.params.pieceId])).rows[0];if(!p)throw new NotFoundError("Dress not found");
    const busy=(await c.query("SELECT id FROM rentals WHERE piece_id=$1 AND status='picked_up'",[p.id])).rows[0];
    if(busy||p.maintenance_state!=="available")throw new ConflictError("Return the dress and finish existing care before starting another care task");
    const record=(await c.query("INSERT INTO piece_care_records(piece_id,care_type,state,expected_ready_at,notes,created_by) VALUES($1,$2,'in_progress',$3,$4,$5) RETURNING id",[p.id,body.careType,body.expectedReadyAt,body.notes,req.staff!.id])).rows[0];
    await c.query("UPDATE rental_pieces SET maintenance_state=$2,updated_at=now(),version=version+1 WHERE id=$1",[p.id,body.careType]);
    await c.query("INSERT INTO rental_piece_events(piece_id,event_type,note,created_by) VALUES($1,'care_started',$2,$3)",[p.id,body.notes,req.staff!.id]);
    await writeAudit(c,{actorId:req.staff!.id,module:"m07",action:"start_care",sourceTable:"piece_care_records",sourceId:record.id,changes:body});return {id:record.id};
  }));res.status(result.replayed?200:201).json(result);
}));
careRouter.post("/pieces/:pieceId/retire",requireAuth,requireRole("owner"),asyncHandler(async(req,res)=>{
  const body=z.object({reason:z.string().min(2).max(500)}).parse(req.body);
  const result=await withTransaction(c=>withIdempotency(c,{scope:"dress.retire",key:getIdempotencyKey(req),payload:{id:req.params.pieceId,...body},actorId:req.staff!.id},async()=>{
    const p=(await c.query("SELECT * FROM rental_pieces WHERE id=$1 FOR UPDATE",[req.params.pieceId])).rows[0];if(!p)throw new NotFoundError("Dress not found");
    if(p.maintenance_state!=="available")throw new ConflictError("Finish active care before retiring a dress");
    if((await c.query("SELECT id FROM rentals WHERE piece_id=$1 AND status IN ('reserved','picked_up')",[p.id])).rows[0])throw new BadRequestError("Resolve existing bookings and handovers before retiring this dress");
    await c.query("UPDATE rental_pieces SET maintenance_state='retired',version=version+1,updated_at=now() WHERE id=$1",[p.id]);
    await c.query("INSERT INTO rental_piece_events(piece_id,event_type,note,created_by) VALUES($1,'retired',$2,$3)",[p.id,body.reason,req.staff!.id]);
    await writeAudit(c,{actorId:req.staff!.id,module:"m04",action:"retire_piece",sourceTable:"rental_pieces",sourceId:p.id,changes:body});return {id:p.id};
  }));res.json(result);
}));
