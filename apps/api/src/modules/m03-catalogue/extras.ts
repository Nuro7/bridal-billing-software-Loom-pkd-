import { Router } from "express";
import { z } from "zod";
import { withTransaction } from "../../shared/db/client.js";
import { requireAuth,requireRole } from "../../shared/auth/index.js";
import { asyncHandler } from "../../shared/http/asyncHandler.js";
import { writeAudit } from "../../shared/audit/index.js";
import { NotFoundError } from "../../shared/errors/index.js";
export const catalogueExtras=Router();
catalogueExtras.patch("/products/:id",requireAuth,requireRole("owner"),asyncHandler(async(req,res)=>{
  const b=z.object({name:z.string().trim().min(1).max(200).optional(),category:z.string().trim().min(1).max(80).optional(),
    photoFileId:z.string().uuid().nullable().optional(),canSell:z.boolean().optional(),canRent:z.boolean().optional(),canCustomize:z.boolean().optional(),
    defaultSalePaise:z.number().int().min(0).nullable().optional(),defaultRentalPaise:z.number().int().min(0).nullable().optional(),defaultDepositPaise:z.number().int().min(0).nullable().optional()}).parse(req.body);
  const names:Record<string,string>={name:"name",category:"category",photoFileId:"photo_file_id",canSell:"can_sell",canRent:"can_rent",canCustomize:"can_customize",defaultSalePaise:"default_sale_paise",defaultRentalPaise:"default_rental_paise",defaultDepositPaise:"default_deposit_paise"};
  const product=await withTransaction(async c=>{
    const values:unknown[]=[req.params.id];const fields:string[]=[];
    for(const [k,v] of Object.entries(b)){values.push(v);fields.push(`${names[k]}=$${values.length}`);}
    const r=(await c.query(`UPDATE products SET ${fields.length?fields.join(",")+",":""}updated_at=now(),version=version+1 WHERE id=$1 RETURNING *`,values)).rows[0];
    if(!r)throw new NotFoundError("Product not found");
    await writeAudit(c,{actorId:req.staff!.id,module:"m03",action:"update_product",sourceTable:"products",sourceId:r.id,changes:b});return r;
  });res.json({product});
}));
