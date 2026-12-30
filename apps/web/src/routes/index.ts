/**
 * Boutique OS — React Frontend Route Map (Skeleton)
 *
 * Planned navigation (matches docs/COMPLETE-DEVELOPER-SPEC.md Section 2):
 *   /                    -> Home dashboard (KPIs, most rented, upcoming, needs attention)
 *   /products            -> Products, variants, materials, retail stock & rental pieces
 *   /dresses/:pieceId    -> Individual physical dress detail (cost, paid, due, rentals, recovery, care, activity, alerts)
 *   /billing             -> New retail bill & inspected returns
 *   /rentals             -> Availability calendar, reserve, pickup, return, settle, care
 *   /custom-orders       -> Design, measurement snapshots, tailor stages, material issue, delivery
 *   /customers           -> Search/create/edit, linked history & derived balances
 *   /purchases           -> Suppliers, purchase invoices, piece acquisition & payment allocations
 *   /expenses            -> Boutique expenses & reconciled multi-dress cost allocations
 *   /reports             -> Dress analysis table, review queues, operational reports & CSV exports
 *   /notifications       -> Bell inbox (unread/today/upcoming/overdue/resolved) & worker health
 *   /settings            -> Boutique identity, tax mode, numbering, cleaning buffer, staff roles, rules
 *   /login               -> Staff authentication
 */

export const APP_ROUTES = [
  { path: "/", label: "Home", module: "M11" },
  { path: "/products", label: "Products & stock", module: "M03/M04" },
  { path: "/billing", label: "New bill", module: "M06" },
  { path: "/rentals", label: "Rentals", module: "M07" },
  { path: "/custom-orders", label: "Custom orders", module: "M08" },
  { path: "/customers", label: "Customers", module: "M02" },
  { path: "/purchases", label: "Purchases", module: "M09" },
  { path: "/expenses", label: "Expenses", module: "M10" },
  { path: "/reports", label: "Reports", module: "M11" },
  { path: "/notifications", label: "Notifications", module: "M13" },
  { path: "/settings", label: "Settings", module: "M01" },
] as const;
