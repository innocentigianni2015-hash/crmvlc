import type { AdminDeliveryReport, AdminReportDates, AdminReportPeriod } from "../worker/admin-delivery-summary";

type LoadedDelivery = {
  id: string; status: string; distributor_user_id: string; distributor_name?: string; island: string;
  quantity: number; unit: string; completed_at: string | null; created_at: string; has_delivery_photo?: number;
  distribution_point_id: string | null; distribution_point_name?: string | null; distribution_point_address?: string | null;
  delivery_address: string | null; client_company?: string | null;
};
type Filter = { period: AdminReportPeriod; dates: AdminReportDates | null; island: string; distributor: string; page: number };
export const ADMIN_SUMMARY_PAGE_SIZE = 20;

const canaryDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Atlantic/Canary", year: "numeric", month: "2-digit", day: "2-digit" });
function dayKey(date: Date) {
  const parts = canaryDay.formatToParts(date);
  return ["year", "month", "day"].map((kind) => parts.find(({ type }) => type === kind)?.value).join("-");
}

export function buildAdminDeliveryPreview(
  loaded: readonly LoadedDelivery[], filters: Filter, people: AdminDeliveryReport["people"], now = new Date(),
): AdminDeliveryReport {
  const today = dayKey(now);
  let start = filters.dates?.from ?? "";
  const end = filters.dates?.to ?? today;
  if (!start && filters.period !== "all" && filters.period !== "custom") {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - (filters.period === "week" ? 6 : filters.period === "month" ? 29 : 0));
    start = date.toISOString().slice(0, 10);
  }
  const rows: AdminDeliveryReport["items"] = [];
  const quantities = new Map<string, number>();
  const distributors = new Map(people.map(({ id, name }) => [id, name]));
  const points = new Set<string>();
  let withoutPhoto = 0;
  for (const row of loaded) {
    if (row.distributor_name && !distributors.has(row.distributor_user_id)) distributors.set(row.distributor_user_id, row.distributor_name);
    if (row.status !== "delivered" || (filters.period === "custom" && !start) || (filters.island && row.island !== filters.island) || (filters.distributor && row.distributor_user_id !== filters.distributor)) continue;
    const deliveredAt = row.completed_at || row.created_at;
    if (start) {
      const date = new Date(deliveredAt);
      if (Number.isNaN(date.getTime())) continue;
      const day = dayKey(date);
      if (day < start || day > end) continue;
    }
    const rawUnit = row.unit.trim().toLowerCase();
    const unit = /^(copia|copie|copias|copy|copies|ejemplar|ejemplares)$/.test(rawUnit) ? "copie" : rawUnit || "unità";
    quantities.set(unit, (quantities.get(unit) ?? 0) + row.quantity);
    const hasPhoto = Number(Boolean(row.has_delivery_photo));
    if (!hasPhoto) withoutPhoto++;
    if (row.distribution_point_id) points.add(row.distribution_point_id);
    rows.push({
      id: row.id, island: row.island, name: row.distribution_point_name || row.client_company || "",
      address: row.delivery_address || row.distribution_point_address || null, distributor: row.distributor_name || distributors.get(row.distributor_user_id) || "—",
      quantity: row.quantity, unit, deliveredAt, hasPhoto, linkedPoint: Number(Boolean(row.distribution_point_id)),
    });
  }
  rows.sort((a, b) => b.deliveredAt.localeCompare(a.deliveredAt) || b.id.localeCompare(a.id));
  return {
    total: rows.length, pointsServed: points.size, withoutPhoto, islands: [],
    quantities: Array.from(quantities, ([unit, quantity]) => ({ unit, quantity })).sort((a, b) => b.quantity - a.quantity || a.unit.localeCompare(b.unit)),
    people: Array.from(distributors, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    items: rows.slice((filters.page - 1) * ADMIN_SUMMARY_PAGE_SIZE, filters.page * ADMIN_SUMMARY_PAGE_SIZE),
  };
}

export async function fetchAdminReport<T>(url: string, signal: AbortSignal, timeoutMs = 10_000, fetcher: typeof fetch = fetch): Promise<T> {
  const request = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel = () => {};
  const interrupted = new Promise<never>((_, reject) => {
    cancel = () => { reject(new Error("admin_summary_cancelled")); request.abort(); };
    if (signal.aborted) { cancel(); return; }
    signal.addEventListener("abort", cancel, { once: true });
    timer = setTimeout(() => { reject(new Error("admin_summary_timeout")); request.abort(); }, timeoutMs);
  });
  try {
    return await Promise.race([
      interrupted,
      (async () => {
        if (request.signal.aborted) throw new Error("admin_summary_cancelled");
        const response = await fetcher(url, { signal: request.signal, credentials: "same-origin", cache: "no-store" });
        if (!response.ok) throw new Error("admin_summary_unavailable");
        return await response.json() as T;
      })(),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}
