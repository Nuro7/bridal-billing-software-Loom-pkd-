import { describe, expect, it } from "vitest";
import {
  computeDressCostRecovery,
  CUSTOM_ORDER_ALLOWED_TRANSITIONS,
  intervalsOverlap,
} from "@boutique/shared";
import { escapeCsvCell } from "../shared/money/documents.js";

describe("Boutique OS domain invariants", () => {
  it("reconciles the worked financial example exact to the paisa", () => {
    const res = computeDressCostRecovery({
      acquisitionCostPaise: 1200000, // ₹12,000
      directCareCostsPaise: 150000, // ₹1,500
      performedRentalFeeCollectionsPaise: 1300000, // ₹13,000 (excludes ₹1,000 future adv & ₹2,000 deposit)
      costCompleteness: "complete",
    });

    expect(res.costRecoveryBasisPaise).toBe(1350000);
    expect(res.amountStillToRecoverPaise).toBe(50000);
    expect(res.collectionsAboveRecoveryBasisPaise).toBe(0);
    expect(res.showIncompleteDataWarning).toBe(false);

    // After the remaining ₹2,000 customer balance is collected
    const after = computeDressCostRecovery({
      acquisitionCostPaise: 1200000,
      directCareCostsPaise: 150000,
      performedRentalFeeCollectionsPaise: 1500000,
      costCompleteness: "complete",
    });
    expect(after.amountStillToRecoverPaise).toBe(0);
    expect(after.collectionsAboveRecoveryBasisPaise).toBe(150000);
  });

  it("never treats unknown acquisition cost as zero", () => {
    const res = computeDressCostRecovery({
      acquisitionCostPaise: null,
      directCareCostsPaise: 50000,
      performedRentalFeeCollectionsPaise: 500000,
      costCompleteness: "unknown",
    });
    expect(res.costRecoveryBasisPaise).toBeNull();
    expect(res.amountStillToRecoverPaise).toBeNull();
    expect(res.collectionsAboveRecoveryBasisPaise).toBeNull();
    expect(res.showIncompleteDataWarning).toBe(true);
  });

  it("enforces half-open rental intervals [pickup, return + buffer)", () => {
    const t0 = new Date("2026-12-01T10:00:00Z");
    const t1 = new Date("2026-12-04T10:00:00Z");
    const t2 = new Date("2026-12-06T10:00:00Z");

    // Touching boundary: ends at t1, next starts at t1 -> ALLOWED
    expect(
      intervalsOverlap({ start: t0, endExclusive: t1 }, { start: t1, endExclusive: t2 }),
    ).toBe(false);

    // 1 minute overlap -> BLOCKED
    const beforeT1 = new Date(t1.getTime() - 60_000);
    expect(
      intervalsOverlap({ start: t0, endExclusive: t1 }, { start: beforeT1, endExclusive: t2 }),
    ).toBe(true);
  });

  it("escapes CSV formula injection", () => {
    expect(escapeCsvCell("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
    expect(escapeCsvCell("+123")).toBe("'+123");
    expect(escapeCsvCell("Bridal, Red")).toBe('"Bridal, Red"');
  });

  it("enforces allowed custom order stage transitions", () => {
    expect(CUSTOM_ORDER_ALLOWED_TRANSITIONS.trial).toContain("ready");
    expect(CUSTOM_ORDER_ALLOWED_TRANSITIONS.alteration).toContain("trial");
    expect(CUSTOM_ORDER_ALLOWED_TRANSITIONS.delivered).toEqual([]);
  });
});
