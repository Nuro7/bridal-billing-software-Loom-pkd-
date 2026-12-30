/* Optional browser verification. Uses Playwright when installed or the Codex runtime copy. */
const fs=require('node:fs');const path=require('node:path');const crypto=require('node:crypto');
let chromium;try{({chromium}=require('playwright'));}catch{({chromium}=require(path.join(process.env.USERPROFILE,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')));}
const base=process.env.BOUTIQUE_TEST_URL||'http://localhost:4400';
const output=path.resolve(__dirname,'../.runtime/browser-check');fs.mkdirSync(output,{recursive:true});
const localInput=hours=>{const d=new Date(Date.now()+hours*3600000);d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,16);};
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];const routes=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.url().includes('/api/')&&r.status()>=500)errors.push(`${r.status()} ${r.url()}`);});
  try{
    await page.goto(base+'/login',{waitUntil:'networkidle'});await page.locator('input[type=email]').fill('owner@boutique.local');await page.locator('input[type=password]').fill('Owner@1234');await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.waitForURL(base+'/');await page.waitForLoadState('networkidle');
    await page.getByRole('heading',{name:'Your boutique, today',exact:true}).waitFor();await page.locator('tbody tr').first().waitFor();
    await page.screenshot({path:path.join(output,'dashboard-desktop.png'),fullPage:true});
    for(const route of ['/products','/billing','/rentals','/custom-orders','/customers','/purchases','/expenses','/reports','/notifications','/settings']){
      await page.goto(base+route,{waitUntil:'networkidle'});const heading=await page.locator('h1').first().innerText();routes.push({route,heading});console.log('Checked '+route);
    }
    const tag=crypto.randomUUID().slice(0,7);const customerName=`Browser check ${tag}`;
    async function create(url,body){const r=await page.request.post(base+url,{data:body,headers:{'Idempotency-Key':crypto.randomUUID()}});if(!r.ok())throw new Error(url+': '+await r.text());return r.json();}
    const customer=(await create('/api/customers',{fullName:customerName})).customer.id;
    const product=(await create('/api/catalogue/products',{styleCode:`UI-${tag}`,name:`Browser check lehenga ${tag}`,category:'Sample bridal wear',canRent:true,defaultRentalPaise:500000,defaultDepositPaise:100000})).product.id;
    const variant=(await create(`/api/catalogue/products/${product}/variants`,{sku:`UI-${tag}-M`,sizeLabel:'M',colourLabel:'Red'})).variant.id;
    const piece=(await create('/api/inventory/pieces',{variantId:variant,pieceCode:`UI-R-${tag}`,allocatedCostPaise:1200000,costCompleteness:'complete'})).piece.id;
    await page.goto(base+'/rentals?status=picked_up',{waitUntil:'networkidle'});await page.getByRole('button',{name:'+ New reservation',exact:true}).click();
    await page.getByLabel('Customer',{exact:true}).selectOption(customer);await page.getByLabel('Physical dress',{exact:true}).selectOption(piece);
    await page.getByLabel('Pickup date and time').fill(localInput(1));await page.getByLabel('Return date and time').fill(localInput(49));
    await page.getByLabel('Agreed rental fee').fill('5000');await page.getByLabel('Rental advance collected').fill('2000');await page.getByLabel('Refundable deposit collected').fill('1000');
    await page.getByRole('button',{name:'Reserve and save receipt'}).click();await page.getByRole('dialog',{name:'Saved documents',exact:true}).waitFor();await page.getByRole('dialog',{name:'Saved documents',exact:true}).getByRole('button',{name:'Close',exact:true}).click();
    const row=()=>page.locator('tbody tr').filter({hasText:customerName});
    await row().getByRole('button',{name:'Pick up',exact:true}).click();await page.getByLabel('Condition and accessories checked').fill('Staff checked outfit and accessories');await page.getByRole('dialog').getByRole('button',{name:'Confirm pickup'}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.getByRole('button',{name:'All bookings',exact:true}).click();await row().getByRole('button',{name:'Record return',exact:true}).click();await page.getByLabel('Condition and accessories checked').fill('Inspected return; minor damage recorded');await page.getByRole('dialog').getByRole('button',{name:'Confirm return'}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
    await row().getByRole('button',{name:'Settle deposit',exact:true}).click();await page.getByLabel('Approved damage charge').fill('300');await page.getByLabel('Deduct from deposit').fill('300');await page.getByRole('dialog').getByRole('button',{name:'Confirm settlement'}).click();await page.getByRole('dialog').waitFor({state:'hidden'});
    await row().getByRole('button',{name:'Receipts',exact:true}).click();await page.getByRole('dialog').locator('.print-document').first().waitFor();await page.emulateMedia({media:'print'});await page.pdf({path:path.join(output,'saved-receipts.pdf'),format:'A4',printBackground:true});await page.emulateMedia({media:'screen'});await page.getByRole('button',{name:'Close',exact:true}).click();
    await page.goto(base+`/dresses/${piece}`,{waitUntil:'networkidle'});await page.screenshot({path:path.join(output,'dress-detail-desktop.png'),fullPage:true});
    const analysis=await (await page.request.get(base+`/api/reports/dresses/${piece}`)).json();
    if(analysis.dress.timesRented!==1||analysis.dress.customerTotalDuePaise!==0||analysis.dress.depositHeldPaise!==0)throw new Error('Browser workflow did not reconcile');
    await page.setViewportSize({width:390,height:844});await page.goto(base+'/',{waitUntil:'networkidle'});await page.screenshot({path:path.join(output,'dashboard-mobile.png'),fullPage:true});
    const mobileFits=await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1);if(!mobileFits)errors.push('Page overflows the mobile viewport');
    await page.locator('button[aria-label]').all();
    const result={status:errors.length?'failed':'passed',routes,browserFlow:'Reserve -> collect balance/pickup -> return -> damage deduction/refund -> saved receipts -> reconciled dress',timesRented:analysis.dress.timesRented,customerDuePaise:analysis.dress.customerTotalDuePaise,depositHeldPaise:analysis.dress.depositHeldPaise,mobileFits,errors};
    fs.writeFileSync(path.join(output,'verification.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));if(errors.length)process.exitCode=1;
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
