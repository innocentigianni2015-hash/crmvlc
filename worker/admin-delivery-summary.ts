import { ISLANDS, isIsland } from "./authorization.js";
import { handlePublicOperationsApi } from "./operations-api.js";
import { canaryDateKey, canaryLocalToIso } from "./podcast-scheduling.js";

type SummaryEnv = Parameters<typeof handlePublicOperationsApi>[1];
type Actor = { id: string; role: string; sessionActor: { id: string; role: string }; impersonation: unknown };
const PAGE_SIZE = 20;
const PERIODS = ["all", "today", "week", "month", "custom"] as const;
export type AdminReportPeriod = typeof PERIODS[number];
export type AdminReportDates = { from: string; to: string };

export type AdminDeliveryReport = {
  total: number;
  pointsServed: number;
  withoutPhoto: number;
  quantities: { unit: string; quantity: number }[];
  people: { id: string; name: string }[];
  islands: readonly string[];
  items: {
    id: string; island: string; name: string; address: string | null; distributor: string;
    quantity: number; unit: string; deliveredAt: string; hasPhoto: number; linkedPoint: number;
  }[];
};

type MapStatus = "published" | "pending" | "hidden";
export type AdminMapReport = {
  counts: Record<MapStatus, number>;
  total: number;
  islands: readonly string[];
  items: { id: string; status: MapStatus; name: string; island: string; address: string; assignedTo: string | null }[];
};

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "1970-01-01" || value >= "9999-12-31") return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function shiftDate(value: string, days: number) {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function reportBounds(period: AdminReportPeriod, now: Date, dates: AdminReportDates | null) {
  if (period === "all") return null;
  const to = dates?.to ?? canaryDateKey(now);
  const from = dates?.from ?? shiftDate(to, period === "week" ? -6 : period === "month" ? -29 : 0);
  const first = canaryLocalToIso(from, "00:00");
  const last = canaryLocalToIso(shiftDate(to, 1), "00:00");
  if (!first || !last) throw new Error("admin_delivery_date_bounds");
  return { first, last };
}

const DONE_AT = "COALESCE(d.completed_at, d.created_at)";
const PHOTO = "EXISTS (SELECT 1 FROM photo_audits a WHERE a.delivery_id = d.id)";
const UNIT = "CASE WHEN TRIM(LOWER(d.unit)) IN ('copia', 'copie', 'copias', 'copy', 'copies', 'ejemplar', 'ejemplares') THEN 'copie' ELSE COALESCE(NULLIF(TRIM(LOWER(d.unit)), ''), 'unità') END";

async function deliveriesReport(env: SummaryEnv, period: AdminReportPeriod, dates: AdminReportDates | null, island: string, distributor: string, page: number, now: Date): Promise<AdminDeliveryReport> {
  const conditions = ["d.status = 'delivered'"];
  const values: string[] = [];
  const bounds = reportBounds(period, now, dates);
  if (bounds) {
    conditions.push(`${DONE_AT} >= ? AND ${DONE_AT} < ?`);
    values.push(bounds.first, bounds.last);
  }
  if (island) { conditions.push("d.island = ?"); values.push(island); }
  if (distributor) { conditions.push("d.distributor_user_id = ?"); values.push(distributor); }
  const joined = "FROM deliveries d JOIN users u ON u.id = d.distributor_user_id";
  const where = `WHERE ${conditions.join(" AND ")}`;
  const [totals, units, rows, people] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS total, COUNT(DISTINCT p.id) AS pointsServed, COALESCE(SUM(NOT ${PHOTO}), 0) AS withoutPhoto
      ${joined} LEFT JOIN distribution_points p ON p.id = d.distribution_point_id ${where}`).bind(...values),
    env.DB.prepare(`SELECT ${UNIT} AS unit, SUM(d.quantity) AS quantity ${joined} ${where} GROUP BY ${UNIT} ORDER BY SUM(d.quantity) DESC, unit`).bind(...values),
    env.DB.prepare(`SELECT d.id, d.island, COALESCE(NULLIF(p.name, ''), c.company_name, '') AS name,
      COALESCE(NULLIF(d.delivery_address, ''), p.address) AS address, u.name AS distributor, d.quantity, ${UNIT} AS unit,
      ${DONE_AT} AS deliveredAt, ${PHOTO} AS hasPhoto, (p.id IS NOT NULL) AS linkedPoint
      FROM deliveries d JOIN users u ON u.id = d.distributor_user_id
      LEFT JOIN distribution_points p ON p.id = d.distribution_point_id LEFT JOIN clients c ON c.id = d.client_id
      ${where} ORDER BY ${DONE_AT} DESC, d.id DESC LIMIT ? OFFSET ?`).bind(...values, PAGE_SIZE, (page - 1) * PAGE_SIZE),
    env.DB.prepare(`SELECT u.id, u.name FROM users u WHERE u.role = 'distributor'
      OR EXISTS (SELECT 1 FROM deliveries d WHERE d.status = 'delivered' AND d.distributor_user_id = u.id)
      ORDER BY u.name COLLATE NOCASE, u.id`),
  ]);
  const aggregate = totals.results[0] as Pick<AdminDeliveryReport, "total" | "pointsServed" | "withoutPhoto">;
  return {
    ...aggregate, quantities: units.results as AdminDeliveryReport["quantities"], items: rows.results as AdminDeliveryReport["items"],
    people: people.results as AdminDeliveryReport["people"], islands: ISLANDS,
  };
}

async function mapReport(request: Request, env: SummaryEnv, island: string, pendingOnly: boolean, page: number): Promise<AdminMapReport> {
  const scope = island ? "WHERE island = ?" : "";
  const [internal, publicResponse] = await Promise.all([
    env.DB.prepare(`SELECT id, location_status FROM distribution_points ${scope}
      ORDER BY CASE WHEN location_status = 'pending' THEN 0 ELSE 1 END, island, name, id`)
      .bind(...(island ? [island] : [])).all<{ id: string; location_status: string }>(),
    // Exactly the canonical directory served to Home and Mappe, without adding any public listing.
    handlePublicOperationsApi(new Request(new URL("/api/public/distribution-points", request.url)), env),
  ]);
  if (!publicResponse?.ok) throw new Error("admin_public_directory_unavailable");
  const directory = await publicResponse.json<{ points: { id: string }[] }>();
  const publishedIds = new Set(directory.points.map(({ id }) => id));
  const counts: AdminMapReport["counts"] = { published: 0, pending: 0, hidden: 0 };
  const candidates = new Map<string, MapStatus>();
  for (const point of internal.results) {
    const status: MapStatus = point.location_status === "pending" ? "pending" : publishedIds.has(point.id) ? "published" : "hidden";
    counts[status]++;
    if (status === "pending" || (!pendingOnly && status === "hidden")) candidates.set(point.id, status);
  }
  const ids = [...candidates.keys()].slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  type Point = Omit<AdminMapReport["items"][number], "status">;
  const details = ids.length ? (await env.DB.prepare(`SELECT p.id, p.name, p.island,
    CASE WHEN p.location_status = 'pending' THEN COALESCE(NULLIF(p.address, ''), p.area, '') ELSE p.address END AS address,
    u.name AS assignedTo FROM distribution_points p LEFT JOIN users u ON u.id = p.assigned_distributor_user_id
    WHERE p.id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<Point>()).results : [];
  const byId = new Map(details.map((row) => [row.id, row]));
  const items = ids.flatMap((id) => {
    const row = byId.get(id);
    const status = candidates.get(id);
    return row && status ? [{ ...row, status }] : [];
  });
  return { counts, total: candidates.size, islands: ISLANDS, items };
}

export async function handleAdminDeliverySummary(request: Request, env: SummaryEnv, actor: Actor, now = new Date()) {
  if (actor.role !== "admin" || actor.sessionActor.role !== "admin" || actor.id !== actor.sessionActor.id || actor.impersonation) {
    return reply({ error: "admin_summary_not_allowed" }, 403);
  }
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);
  const params = new URL(request.url).searchParams;
  const view = params.get("view") ?? "deliveries";
  const island = params.get("island") ?? "";
  const distributor = params.get("distributor") ?? "";
  const period = params.get("period") ?? "all";
  const from = params.get("from") ?? "";
  const to = params.get("to") || from;
  const page = Number(params.get("page") ?? 1);
  if ((view !== "deliveries" && view !== "map") || (island && !isIsland(island)) || distributor.length > 100
    || !PERIODS.includes(period as AdminReportPeriod) || !Number.isInteger(page) || page < 1 || page > 100_000
    || (period === "custom" && (view !== "deliveries" || !validDate(from) || !validDate(to) || to < from))) {
    return reply({ error: "invalid_admin_report_filter" }, 400);
  }
  const report = view === "deliveries"
    ? await deliveriesReport(env, period as AdminReportPeriod, period === "custom" ? { from, to } : null, island, distributor, page, now)
    : await mapReport(request, env, island, params.get("pending") === "1", page);
  return reply({ ...report, pageSize: PAGE_SIZE });
}
