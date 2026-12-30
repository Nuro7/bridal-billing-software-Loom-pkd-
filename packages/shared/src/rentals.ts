export interface BufferedInterval {
  /** Inclusive start timestamp (pickup_at). */
  start: Date;
  /** Exclusive end timestamp (return_at + cleaning_buffer). */
  endExclusive: Date;
}

/**
 * Half-open interval overlap check: [startA, endA) overlaps [startB, endB)
 * iff startA < endB AND startB < endA.
 * Mirrors PostgreSQL tstzrange('[)', ...) && exclusion constraint.
 */
export function intervalsOverlap(a: BufferedInterval, b: BufferedInterval): boolean {
  if (a.start.getTime() >= a.endExclusive.getTime()) {
    throw new RangeError("Interval A must satisfy start < endExclusive");
  }
  if (b.start.getTime() >= b.endExclusive.getTime()) {
    throw new RangeError("Interval B must satisfy start < endExclusive");
  }
  return a.start.getTime() < b.endExclusive.getTime() && b.start.getTime() < a.endExclusive.getTime();
}

export function addHours(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 60 * 60 * 1000);
}
