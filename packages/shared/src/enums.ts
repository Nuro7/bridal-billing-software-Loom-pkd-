export const STAFF_ROLES = ["owner", "counter", "tailor"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const PAYMENT_METHODS = ["cash", "upi", "bank_other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PIECE_MAINTENANCE_STATES = [
  "available",
  "cleaning",
  "repair",
  "retired",
] as const;
export type PieceMaintenanceState = (typeof PIECE_MAINTENANCE_STATES)[number];

export const RENTAL_BOOKING_STATES = [
  "reserved",
  "picked_up",
  "returned",
  "settled",
  "cancelled",
] as const;
export type RentalBookingState = (typeof RENTAL_BOOKING_STATES)[number];

export const CUSTOM_ORDER_STAGES = [
  "confirmed",
  "cutting",
  "stitching",
  "trial",
  "alteration",
  "ready",
  "delivered",
  "cancelled",
] as const;
export type CustomOrderStage = (typeof CUSTOM_ORDER_STAGES)[number];

/** Allowed stage transitions per spec M08. Trial can go straight to ready; alteration can return to trial. */
export const CUSTOM_ORDER_ALLOWED_TRANSITIONS: Record<CustomOrderStage, readonly CustomOrderStage[]> = {
  confirmed: ["cutting", "cancelled"],
  cutting: ["stitching", "cancelled"],
  stitching: ["trial", "cancelled"],
  trial: ["alteration", "ready", "cancelled"],
  alteration: ["trial", "ready", "cancelled"],
  ready: ["delivered", "alteration", "cancelled"],
  delivered: [],
  cancelled: [],
};

export const SALE_STATES = ["draft", "confirmed", "reversed"] as const;
export type SaleState = (typeof SALE_STATES)[number];

export const DOCUMENT_TYPES = [
  "retail_invoice",
  "retail_return_note",
  "rental_reservation_receipt",
  "rental_pickup_receipt",
  "rental_settlement_receipt",
  "rental_cancellation_note",
  "custom_order_receipt",
  "custom_final_invoice",
  "custom_cancellation_note",
  "payment_receipt",
  "refund_voucher",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DEPOSIT_ENTRY_TYPES = ["receipt", "deduction", "refund"] as const;
export type DepositEntryType = (typeof DEPOSIT_ENTRY_TYPES)[number];

export const PIECE_PAYMENT_ALLOCATION_STATUS = [
  "allocated",
  "partially_allocated",
  "unallocated",
  "unknown",
  "not_applicable",
] as const;
export type PiecePaymentAllocationStatus = (typeof PIECE_PAYMENT_ALLOCATION_STATUS)[number];

export const COST_COMPLETENESS_STATUS = ["complete", "partial", "unknown"] as const;
export type CostCompletenessStatus = (typeof COST_COMPLETENESS_STATUS)[number];

export const NOTIFICATION_EVENT_TYPES = [
  "rental_booked",
  "pickup_approaching",
  "pickup_missed",
  "return_approaching",
  "return_overdue",
  "care_deadline",
  "next_booking_at_risk",
  "customer_payment_due",
  "deposit_settlement_pending",
  "custom_trial",
  "custom_delivery",
  "supplier_payment_due",
  "stock_low",
  "dress_performance_review",
] as const;
export type NotificationEventType = (typeof NOTIFICATION_EVENT_TYPES)[number];

export const NOTIFICATION_STATES = ["active", "resolved", "superseded"] as const;
export type NotificationState = (typeof NOTIFICATION_STATES)[number];

export const NOTIFICATION_SEVERITIES = ["info", "warning", "urgent"] as const;
export type NotificationSeverity = (typeof NOTIFICATION_SEVERITIES)[number];

export const DRESS_REVIEW_DECISIONS = [
  "promote",
  "display_differently",
  "reprice",
  "repair",
  "retire",
  "keep_monitoring",
] as const;
export type DressReviewDecision = (typeof DRESS_REVIEW_DECISIONS)[number];
