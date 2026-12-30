const {chromium}=require("C:/Users/hp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");
const assert=require("node:assert/strict");
const fs=require("node:fs");
(async()=>{
 const browser=await chromium.launch({executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe"});
 const page=await browser.newPage();
 const samples=[],errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 try{
   await page.goto("http://localhost:4400/login");
   await page.locator("input[type=email]").fill("owner@boutique.local");
   await page.locator("input[type=password]").fill("Owner@1234");
   await page.locator("button[type=submit]").click();
   await page.waitForURL("http://localhost:4400/");
   for(const width of [360,768,1440]){
     await page.setViewportSize({width,height:900});
     for(const route of ["/","/products","/billing","/rentals","/customers","/custom-orders","/purchases","/expenses","/finance","/reports","/notifications","/settings"]){
       const start=Date.now();
       await page.goto("http://localhost:4400"+route);
       await page.getByRole("heading",{level:1}).first().waitFor();
       const headingMs=Date.now()-start;
       await page.waitForLoadState("networkidle");
       const metrics=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth-innerWidth,requests:performance.getEntriesByType("resource").filter(r=>new URL(r.name).pathname.startsWith("/api")).length}));
       samples.push({width,route,headingMs,...metrics});
     }
   }
   await page.getByRole("button",{name:"Staff",exact:true}).click();
   await page.getByLabel("Staff role").waitFor();
   await page.goto("http://localhost:4400/finance");
   await page.getByRole("button",{name:"Custom",exact:true}).click();
   await page.getByLabel("From date").fill("2026-02-01");
   await page.getByRole("button",{name:"Financial year",exact:true}).click();
   assert.equal(await page.getByLabel("Financial year starting April").inputValue(),"2025");
   await page.route("**/api/notifications?filter=*",route=>route.fulfill({status:503,json:{error:{message:"Test outage"}}}));
   await page.goto("http://localhost:4400/notifications");
   await page.getByRole("button",{name:"Retry loading alerts"}).waitFor();
   assert.equal(await page.getByText("No notifications in this view.").count(),0);
   await page.unroute("**/api/notifications?filter=*");
   await page.getByRole("button",{name:"Retry loading alerts"}).click();
   await page.getByRole("button",{name:"Retry loading alerts"}).waitFor({state:"hidden"});
   fs.mkdirSync(".runtime/workspace-review",{recursive:true});
   fs.writeFileSync(".runtime/workspace-review/pages.json",JSON.stringify({samples,errors},null,2));
   console.log(JSON.stringify({pages:samples.length,overflow:samples.filter(s=>s.overflow>1),errors}));
   assert.deepEqual(errors,[]);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
