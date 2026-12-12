/**
 * Parses positive numeric remaining fee amount from raw sheet values
 * (e.g. "37600", "37,600", "₹ 600") returning 0 when cleared/non-numeric.
 */
export function parseRemainingFee(feeRaw: unknown): number {
  const cleaned = String(feeRaw ?? '')
    .trim()
    .replace(/^(?:rs\.?|inr|₹)\s*/i, '')
    .replace(/[,\s]/g, '');
  if (!cleaned || !/^\d+(?:\.\d+)?$/.test(cleaned)) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Formats an Indian Rupee numeric value consistently across dashboards. */
export function formatInr(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n);
}

/** Resolves remaining fee amount cleanly from clearance flag, dues total, or raw sheet text. */
export function resolveRemainingFee(
  feesCleared: boolean | null | undefined,
  totalDues: number | null | undefined,
  feeRaw?: unknown
): number {
  if (feesCleared === true) return 0;
  const stored = Number(totalDues ?? 0);
  if (Number.isFinite(stored) && stored > 0) return stored;
  return parseRemainingFee(feeRaw);
}

