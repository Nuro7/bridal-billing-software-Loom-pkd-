import type { DbClient } from "../db/client.js";
import { BadRequestError } from "../errors/index.js";
export function calculateTax(amountPaise:number,mode:string,rateBps:number){
  if(!Number.isSafeInteger(amountPaise)||amountPaise<0||!Number.isInteger(rateBps)||rateBps<0||rateBps>10000)throw new BadRequestError("Invalid price or configured tax rate");
  const tax=mode==="inclusive"?Math.round(amountPaise*rateBps/(10000+rateBps)):mode==="exclusive"?Math.round(amountPaise*rateBps/10000):0;
  return {basePaise:mode==="inclusive"?amountPaise-tax:amountPaise,taxPaise:tax,totalPaise:mode==="exclusive"?amountPaise+tax:amountPaise,mode};
}
export async function priceWithConfiguredTax(client:DbClient,amount:number){
  const s=(await client.query("SELECT tax_mode,default_tax_rate_bps,sample_mode FROM business_settings WHERE id=1")).rows[0];
  if(!s)throw new BadRequestError("Configure boutique billing before posting transactions");
  if(!s.sample_mode&&s.tax_mode==="unconfigured")throw new BadRequestError("Configure the approved tax mode before live billing");
  return calculateTax(amount,s.tax_mode,Number(s.default_tax_rate_bps));
}
