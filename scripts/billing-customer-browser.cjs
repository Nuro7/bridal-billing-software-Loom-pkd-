const base=process.env.BOUTIQUE_TEST_URL||"http://localhost:4400";
const assert = require("node:assert/strict");
const {chromium} = require("C:/Users/hp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright");
(async()=>{
  const browser=await chromium.launch({executablePath:"C:/Program Files/Google/Chrome/Application/chrome.exe"});
  try {
    const page=await browser.newPage();
    await page.goto(base+"/login");
    await page.locator("input[type=email]").fill("owner@boutique.local");
    await page.locator("input[type=password]").fill("Owner@1234");
    await page.locator("button[type=submit]").click();
    await page.waitForURL(base+"/");
    await page.goto(base+"/billing");
    const choice={id:"fixture-customer",full_name:"Fixture Customer",phone_raw:"12345678"};
    await page.route("**/api/customers",r=>r.request().method()==="POST"?
      r.fulfill({json:{customer:choice,possibleDuplicates:[]}}):r.continue());
    await page.getByLabel("Quantity",{exact:true}).fill("3");
    await page.getByRole("button",{name:"Add customer"}).click();
    await page.getByLabel("Customer name").fill(choice.full_name);
    await page.getByRole("button",{name:"Save customer"}).click();
    await page.getByRole("status").filter({hasText:"selected for this bill"}).waitFor();
    await page.getByText(`${choice.full_name} · ${choice.phone_raw}`,{exact:true}).waitFor();
    const popup=page.waitForEvent("popup");
    await page.getByRole("link",{name:"Shop overview (new tab)"}).click();
    const overview=await popup;
    await overview.waitForURL(base+"/");
    await overview.close();
    assert.equal(await page.getByLabel("Quantity",{exact:true}).inputValue(),"3");
    await page.getByRole("link",{name:"Saved invoices"}).click();
    assert.equal(new URL(page.url()).hash,"#saved-sales");
    console.log("Inline creation, immediate selection, overview and draft retention passed");
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
