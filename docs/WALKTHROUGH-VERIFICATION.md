# Boutique OS walkthrough verification

Compared all 23 pages of Boutique_OS_Visual_Walkthrough.pdf with the current application. The PDF labels the screens as proposed and uses illustrative amounts. Browser work and transaction tests used isolated fixtures. The top-bar Sample data badge was removed from the application shell. Settings and saved documents still identify sample mode where it affects billing.

| PDF page | Workflow | Verification and differences |
|---|---|---|
| 1 | Home and daily work | Dashboard and service entry points are present. Scheduled reminders are generated from booking and order events in integration tests. |
| 2 | Products and stock | Catalogue, rental pieces, retail stock and materials views are present. Product search matches names and codes. The dedicated barcode workflow depicted in the PDF is absent. |
| 3 | Create product and add photo | Chrome tested invalid image rejection, preview, save, reload and photo removal. Size and colour are created separately as variants. |
| 4 | Services and prices | Sale, rental and tailoring flags exist. The deposit default is edited from the style card. Custom estimates are entered per order. The create form lacks the proposed product-level estimate, reorder threshold and per-product tax category. |
| 5 | Saved product and add stock | Staff return to the catalogue and use separate actions for variants, retail stock and rental pieces. The proposed combined product detail and stock drawer are absent. |
| 6 | Stock receipts | Retail opening stock, unique rental pieces and materials have separate stock routes. Movement history shows date and source. The retail opening-stock form lacks the proposed historical date and unit-cost controls. |
| 7 | Supplier purchase | API test received fabric and lining on one invoice and confirmed independent balances. The browser purchase form saves one line per invoice. Supplier balances and dress-level payment allocation are covered separately. |
| 8 | Customers | Customer lookup and reuse appear in sales, rental and tailoring. Billing also supports inline customer creation. The Add Customer dialog has no notes input, although the API supports notes. |
| 9 | Build a retail bill | Item selection, quantity, pricing and discount validation are integrated and checked in Chrome and PostgreSQL. Dedicated scan input is absent. |
| 10 | Retail payment and invoice | Stock decrement, invoice, paid and due totals, and safe retries are covered. The retail form now records the optional payment reference. Direct print is a separate action on the saved copy. |
| 11 | Check rental availability | Browser and integration coverage checks conflicts, cleaning buffer and concurrent reservations. Staff select a physical piece and see its conflict result. The PDF depicts a simultaneous availability list for all pieces. |
| 12 | Reserve with advance and deposit | Chrome completed reservation and opened saved documents. Tests cover balance due and duplicate protection. |
| 13 | Pickup | Chrome collected the rental balance, recorded the inspection and moved the booking to picked up. Integration checks kept the deposit separate. |
| 14 | Return and settle | Chrome completed return, damage deduction, refund and settlement. Final customer due and held deposit were zero. Separate integration coverage verifies care states. |
| 15 | Tailoring reference photo | Reference upload and linkage are implemented. File permission integration checks passed. A full new-order reference-photo flow was reviewed in code. |
| 16 | Measurements, dates and advance | Browser coverage verified explicit confirmation when switching units. PostgreSQL covered saved measurements per order, dates and advance. |
| 17 | Tailor, stages and materials | Stage restrictions were tested. A new integration test issued three metres from a received stock balance of 20, rejected an over-issue and kept 17. Assignment and trial-note UI are present. |
| 18 | Delivery and final invoice | Integration test confirmed the ₹5,000 advance was applied once against a ₹15,000 order and rejected incomplete collection. |
| 19 | Expense and proof | Chrome checked the blank entry defaults. Integration covered expense recording, allocation and reversal. The optional proof upload exists. A full proof upload from the expense screen was reviewed in code. |
| 20 | Reports and exports | Browser download checks covered ten registers in CSV and Excel. Other checks cover currency units, invoice dates, period boundaries, role restrictions and finance reconciliation. |
| 21 | Business, roles, printer and recovery | Business, tax, staff and audit settings exist. Printer setup is in Settings with workstation configuration and a test button. LAN software transport passed and Bluetooth is simulated. Recovery uses a local script, with no in-app backup controls. The isolated restore rechecked eight table counts, monetary balances and 28 protected files. |
| 22 | Exceptions and close | Retail refunds and rental cancellations were tested. Custom cancellation exists and was reviewed in code. The offline banner warns staff about connectivity. Direct printing can be retried from the existing document. A financial period lock is absent. |
| 23 | Pilot and optional scope | Pilot acceptance, approved tax settings and a physical printer check need shop verification. Tally, multiple branches, full offline billing and direct statutory filing are listed as optional in the PDF. |

The main sale, rental and tailoring flows are integrated. The walkthrough is only partially matched where it shows additional controls or a different workflow. Priorities for matching it exactly are multiline supplier entry, barcode entry and product-level stock controls. Financial period locking needs a separate accounting workflow and policy.


## Finance follow-up

- Rental billed before pickup and tailoring billed before delivery appear as separate balances. Each opens the account behind its amount.
- Invalid periods hide the previous totals and block downloads. The same ten-year limit applies to overview, ledger and exports. Exports wait for the selected view. Ledger and detail exports skip unused summary queries.
- Supplementary captions clarify the net change across cash, UPI and bank accounts and that the income figure after operating expenses excludes stock cost and depreciation.
- Trial balance and ledger tables support keyboard scrolling. Chrome exercised both balance links, rejected a reversed date range, downloaded the selected ledger, and checked narrow-screen trial balance.
- Across fixtures, monthly billing plus tax, earned income and expenses matched the period summary. Eight account balances matched the trial balance, and CSV and Excel generation passed for all four Finance export types.

The module supports day-to-day billing and collection reconciliation, supplier balances, refundable deposits, expenses, income recognition and operational ledgers. Stock purchases are recorded at cost but sale-time inventory valuation and cost-of-goods-sold postings are absent. The shop still needs period closing controls and statutory accounting review for a year-end close.

Ledger pagination now offers 25, 50 or 100 entries per page and First, Previous, Next and Last controls. Period, account and party changes reset the page. Chrome exercised the controls at 390 px with a 131-entry fixture. Totals and exports still use the entire selected ledger.
