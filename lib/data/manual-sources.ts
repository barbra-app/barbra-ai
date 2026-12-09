import { DEFAULT_RETURN_PERCENT, type ConcertManualSource } from "@/lib/domain/analytics";

function metric(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isoDate(value: unknown) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

// Reads a concert doc's manualSources array defensively — the field is
// admin-written and older docs won't have it at all. `returnPercent` is the
// owning concert's own (Concert.returnPercent), used to derive billedSpend
// from the stored raw spend — pass the same value `concertReturnPercent`
// reads off that concert's data.
export function manualSources(value: unknown, returnPercent?: number): ConcertManualSource[] {
  if (!Array.isArray(value)) return [];
  const percent = returnPercent ?? DEFAULT_RETURN_PERCENT;
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const data = item as Record<string, unknown>;
    if (typeof data.id !== "string" || !data.id || typeof data.platform !== "string" || !data.platform) return [];
    // Older docs stored this under `billedSpend` (no markup was applied at
    // the time, so that stored number already was the raw spend).
    const spend = metric(data.spend ?? data.billedSpend);
    return [{
      id: data.id,
      platform: data.platform,
      // Sources saved before the status existed default to on.
      active: data.active !== false,
      impressions: metric(data.impressions),
      clicks: metric(data.clicks),
      conversions: metric(data.conversions),
      ctr: metric(data.ctr),
      spend,
      billedSpend: spend === null ? null : spend * (1 + percent / 100),
      notes: typeof data.notes === "string" ? data.notes : "",
      startDate: isoDate(data.startDate),
      endDate: isoDate(data.endDate),
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
    }];
  });
}
