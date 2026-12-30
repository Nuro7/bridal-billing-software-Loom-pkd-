# Sample Seed Plan

Seed data will be clearly labelled (`sample_mode = true`) and cover:
- 3 fixed staff accounts (`owner`, `counter`, `tailor`) with passwords injected via env (never hardcoded secrets).
- Worked financial example from `docs/COMPLETE-DEVELOPER-SPEC.md` Section 4:
  - Dress `RL-R01`: acquisition cost ₹12,000, supplier paid ₹9,000, supplier due ₹3,000.
  - 6 actual rentals: net fees ₹15,000, fee receipts ₹13,000, customer fee due ₹2,000.
  - Direct care costs ₹1,500 -> cost recovery basis ₹13,500, remaining recovery ₹500.
  - Separate future booking advance ₹1,000 and deposit held ₹2,000 (excluded from recovery).
- Second identical physical dress `RL-R02` sharing the same style/variant to verify independent piece logs.
- Multi-item supplier invoice with an unallocated invoice-level payment to verify `unallocated` labeling.
- One cleaning expense split across 3 dresses to verify zero expense duplication.
- Active/overdue rental, cleaning record, custom order near trial, and low-stock material for M13 worker alerts.
