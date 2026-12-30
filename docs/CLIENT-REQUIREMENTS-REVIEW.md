# Client requirements review

## Review status

The latest written client clarifications have been incorporated in the [complete developer specification](COMPLETE-DEVELOPER-SPEC.md). They explicitly confirm per-dress acquisition/rental financial analysis and in-app booking/deadline notifications. The four audio recordings remain unverified because recognition produced unreliable text. Written confirmations below do not depend on those machine transcripts.

## Confirmed addition from the user's written update

Each dress needs a usage log and dashboard showing purchase cost, amount paid, rental charges, collections, outstanding amounts and performance information to support owner decisions. The software must also retain event alerts and deadline notifications for bookings and related tasks.

| Requirement | Previous gap | Change made | Implementation reference |
|---|---|---|---|
| Separate history for each physical dress | Rental booking records existed, but a complete dress-level view was not explicit | Piece-level detail with linked booking, payment, condition and activity history | DRESS-TRACKING.md; modules 04/07/11 |
| How many times the dress was rented | No precise counting definition | Actual handovers counted once, with lifetime and period totals | DRESS-TRACKING.md counting rules; DATA-MODEL.md balances |
| Show dress information on dashboard | General task and finance totals only | Most-rented list, dress overview and drill-down; proposed upcoming/currently-out views | MODULES.md module 11 |
| Current state and next booking visible | Availability checked during booking only | Operational status, next booking, due/overdue return and readiness warning | DRESS-TRACKING.md dashboard |
| Fit this into the build order | Dress analytics could otherwise be deferred | Dress log built with rentals; basic dashboard table required in pilot | TWO-DAY-BUILD.md day 2 |
| Dress purchase cost and purchase paid | No explicit per-piece obligation/payment allocation | Acquisition cost, payment allocations and supplier due/unallocated status | Complete developer specification M04/M09/M11 |
| Rental rate, charged amount, receipts and amount to collect | Ambiguous financial totals | Historical booking rates, net charges, collections and customer outstanding | M05/M07/M11 and worked example |
| Item performance for owner review | Rental frequency alone insufficient | Cost recovery, idle/usage/care review queues and owner decision tasks | M10/M11; no automatic repricing/retirement |
| In-software booking/deadline alerts | Not included as a dedicated module | M13 with inbox, durable scheduler, lifecycle rules and due/overdue actions | Complete developer specification section 6 |

The latest clarification establishes an owner-analysis requirement rather than automatic demand forecasting or branch transfers. Acquisition cost, purchase paid, rental amounts/collections/dues and in-app alerts are confirmed written requirements. The exact screen arrangement, cost allocation methods, review thresholds, reminder lead times and worker schema are implementation proposals; keep owner-specific policies configurable. "Rendered for" is interpreted as rental fee/charge and displayed both per booking and cumulatively.

## Audio source inventory

| Source | Duration | Current evidence status |
|---|---|---|
| WhatsApp Audio 2026-12-11 at 7.24.29 PM (1).ogg | 4.34 s | Machine wording unclear; no requirement confirmed |
| WhatsApp Audio 2026-12-11 at 7.24.29 PM (2).ogg | 25.84 s | Ambiguous/repetitive machine wording; no quantities, prices or policy confirmed |
| WhatsApp Audio 2026-12-11 at 7.24.29 PM.ogg | 36.42 s | Severe repetition in output; unusable as a requirements transcript |
| WhatsApp Audio 2026-12-11 at 7.24.30 PM.ogg | 87.60 s | Different recognition passes disagree and repeat; unusable as a requirements transcript |

Total: 154.20 seconds, approximately 2 minutes 34 seconds. Sources are in the user's Downloads directory. Timestamped machine outputs and source hashes are retained under `audio-review/` for diagnostics only. Those outputs have not been verified by direct listening. No conclusion about the client's exact wording, language, intent, pricing or policies can be established solely from their recognition scores.

Audio processing was attempted locally. The recordings were not uploaded to a third-party transcription service during these attempts. A speech recognition library and public model weights were downloaded into the ignored `.tools/` directory. A transcription connection has been offered as the next route; it has not been confirmed connected.

## How to complete the voice-note review

For any remaining audio-only details, obtain a reliable transcript and confirm language where necessary. Map timestamped wording to explicit requirement, example, unresolved question or conflict with the PDF. Update modules, records, dashboard actions and acceptance tests together. Do not delay or reclassify the notification and financial requirements already confirmed in writing while waiting for audio-only details.

## Current delivery boundary

The repository contains implementation planning documents and the local transcription helper. It does not yet contain a running billing application or dashboard. Dress tracking, purchase/rental finances and in-app notifications are required in the blueprint. The expanded scope may exceed the two-day target; no completed product is implied by the plan.
