import pg from "pg";
import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import crypto from "node:crypto";
import { env,REPO_ROOT } from "../env.js";
const run=promisify(execFile);
const source=env.TEST_DATABASE_URL;
if(!source||!new URL(source).pathname.endsWith("_test"))throw new Error("Recovery rehearsal requires TEST_DATABASE_URL ending in _test; the live database is never restored over.");
const url=new URL(source);const restoreName=`boutique_restore_${crypto.randomBytes(5).toString("hex")}_test`;
const output=path.join(REPO_ROOT,".runtime","recovery",new Date().toISOString().replace(/[:.]/g,"-"));await fs.mkdir(output,{recursive:true});
const pgBin=process.env.PG_BIN??(process.platform==="win32"?"C:\\Program Files\\PostgreSQL\\17\\bin":"");
const binary=(name:string)=>pgBin?path.join(pgBin,`${name}${process.platform==="win32"?".exe":""}`):name;
const childEnv={...process.env,PGHOST:url.hostname,PGPORT:url.port||"5432",PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:decodeURIComponent(url.pathname.slice(1))};
const adminUrl=new URL(source);adminUrl.pathname="/postgres";const admin=new pg.Client({connectionString:adminUrl.toString()});
const original=new pg.Client({connectionString:source});let restored:pg.Client|undefined;let created=false;
const tables=["customers","rentals","charges","customer_payments","deposit_entries","rental_piece_events","piece_cost_allocations","files"];
try{
  await admin.connect();await original.connect();
  await run(binary("pg_dump"),["--format=custom","--file",path.join(output,"database.dump")],{env:childEnv,windowsHide:true});
  await admin.query(`CREATE DATABASE ${restoreName}`);created=true;
  await run(binary("pg_restore"),["--exit-on-error","--dbname",restoreName,path.join(output,"database.dump")],{env:childEnv,windowsHide:true});
  const restoreUrl=new URL(source);restoreUrl.pathname=`/${restoreName}`;restored=new pg.Client({connectionString:restoreUrl.toString()});await restored.connect();
  const counts:Record<string,string>={};
  for(const table of tables){
    const a=(await original.query(`SELECT count(*)::text AS count FROM ${table}`)).rows[0].count;
    const b=(await restored.query(`SELECT count(*)::text AS count FROM ${table}`)).rows[0].count;
    if(a!==b)throw new Error(`Restored ${table} count differs`);counts[table]=a;
  }
  const balances="SELECT COALESCE(sum(due_paise),0)::text AS due,COALESCE(sum(credit_paise),0)::text AS credit FROM source_balances";
  if(JSON.stringify((await original.query(balances)).rows)!==JSON.stringify((await restored.query(balances)).rows))throw new Error("Restored monetary balances differ");
  const storage=path.isAbsolute(env.LOCAL_STORAGE_PATH)?env.LOCAL_STORAGE_PATH:path.join(REPO_ROOT,env.LOCAL_STORAGE_PATH);
  const fileHashes:Record<string,string>={};
  const linkedFiles=(await original.query("SELECT storage_key FROM files")).rows;
  await fs.mkdir(path.join(output,"private-files"),{recursive:true});
  for(const f of linkedFiles){
    const safe=path.basename(f.storage_key);const data=await fs.readFile(path.join(storage,safe));await fs.writeFile(path.join(output,"private-files",safe),data);
    const digest=crypto.createHash("sha256").update(data).digest("hex");const copied=await fs.readFile(path.join(output,"private-files",safe));
    if(crypto.createHash("sha256").update(copied).digest("hex")!==digest)throw new Error("Restored file checksum differs");fileHashes[safe]=digest;
  }
  await fs.writeFile(path.join(output,"verification.json"),JSON.stringify({status:"passed",sourceDatabase:url.pathname.slice(1),counts,verifiedFiles:linkedFiles.length,fileHashes},null,2));
  console.log(`Recovery rehearsal passed: ${tables.length} table counts, monetary balances and ${linkedFiles.length} protected files verified.`);
  console.log(`Local backup and verification receipt: ${output}`);
}finally{
  if(restored)await restored.end();await original.end();
  if(created)await admin.query(`DROP DATABASE ${restoreName}`);
  await admin.end();
}
