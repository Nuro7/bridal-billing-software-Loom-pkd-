import type { CostCompletenessStatus } from "./enums.js";

/**
 * Money is always stored and calculated in integer minor units (paise for INR).
 * Never use floating-point numbers for currency amounts in database writes or ledger totals.
 */
export type Paise = number;

export function assertIntegerPaise(value: number, label = "amount"): Paise {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer in paise, got ${value}`);
  }
  return value;
}

export function formatPaiseToINR(paise: Paise): string {
  assertIntegerPaise(paise, "paise");
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export interface DressRecoveryInput {
  /** Known acquisition cost allocated to this physical piece, or null if unknown. */
  acquisitionCostPaise: Paise | null;
  /** Net directly attributable care (cleaning/repair) costs, or null if unknown. */
  directCareCostsPaise: Paise | null;
  /** Net rental-fee collections for actual handovers/performed uses (excludes tax, deposits, future advances). */
  performedRentalFeeCollectionsPaise: Paise;
  costCompleteness: CostCompletenessStatus;
}

export interface DressRecoveryResult {
  /** null when acquisition cost is unknown so the UI never displays a misleading zero-cost recovery. */
  costRecoveryBasisPaise: Paise | null;
  recoveryCollectionsPaise: Paise;
  amountStillToRecoverPaise: Paise | null;
  collectionsAboveRecoveryBasisPaise: Paise | null;
  /** Operational flag warning that cost data is partial or unknown. */
  showIncompleteDataWarning: boolean;
}

/**
 * Implements Section 4 of COMPLETE-DEVELOPER-SPEC.md:
 *   costRecoveryBasis = known acquisition cost + known direct dress costs
 *   amountStillToRecover = max(costRecoveryBasis - recoveryCollections, 0)
 *   collectionsAboveRecoveryBasis = max(recoveryCollections - costRecoveryBasis, 0)
 * Never treat unknown acquisition cost as 0.
 */
export function computeDressCostRecovery(input: DressRecoveryInput): DressRecoveryResult {
  const recoveryCollectionsPaise = assertIntegerPaise(
    input.performedRentalFeeCollectionsPaise,
    "performedRentalFeeCollectionsPaise",
  );

  if (input.costCompleteness === "unknown" || input.acquisitionCostPaise === null) {
    return {
      costRecoveryBasisPaise: null,
      recoveryCollectionsPaise,
      amountStillToRecoverPaise: null,
      collectionsAboveRecoveryBasisPaise: null,
      showIncompleteDataWarning: true,
    };
  }

  const acquisition = assertIntegerPaise(input.acquisitionCostPaise, "acquisitionCostPaise");
  const care =
    input.directCareCostsPaise === null
      ? 0
      : assertIntegerPaise(input.directCareCostsPaise, "directCareCostsPaise");

  const basis = acquisition + care;
  const remaining = Math.max(basis - recoveryCollectionsPaise, 0);
  const above = Math.max(recoveryCollectionsPaise - basis, 0);

  return {
    costRecoveryBasisPaise: basis,
    recoveryCollectionsPaise,
    amountStillToRecoverPaise: remaining,
    collectionsAboveRecoveryBasisPaise: above,
    showIncompleteDataWarning:
      input.costCompleteness === "partial" || input.directCareCostsPaise === null,
  };
}
