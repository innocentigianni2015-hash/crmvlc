import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";

async function workerUrl(file, local = {}) {
  const uri = new URL(file, new URL("../worker/", import.meta.url));
  const { outputText } = ts.transpileModule(await readFile(uri, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const source = outputText.replace(/from "(\.\/[^"]+)"/g, (_match, path) => `from "${local[path] ?? new URL(path, uri)}"`);
  return `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
}

const { handleAdminDeliverySummary } = await import(await workerUrl("admin-delivery-summary.ts", {
  "./operations-api.js": await workerUrl("operations-api.ts"),
  "./podcast-scheduling.js": await workerUrl("podcast-scheduling.ts"),
}));
const migrationsUrl = new URL("../drizzle/", import.meta.url);
const migrations = await Promise.all((await readdir(migrationsUrl))
  .filter((name) => name.endsWith(".sql") && !name.startsWith("0021_")).sort()
  .map((name) => readFile(new URL(name, migrationsUrl), "utf8")));

const now = new Date("2026-07-14T13:00:00Z");
const stamp = now.toISOString();
const admin = { id: "operator", role: "admin", sessionActor: { id: "operator", role: "admin" }, impersonation: null };
const origin = "https://synthetic.example.test/api/admin/delivery-summary";

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const migration of migrations) db.exec(migration);
  for (const [id, name, role, island] of [["operator", "Admin fittizio", "admin", null], ["a", "Distributore A", "distributor", "Tenerife"], ["b", "Distributore B", "distributor", "Lanzarote"]]) {
    db.prepare("INSERT INTO users (id, email, name, role, island, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)")
      .run(id, `${id}@example.test`, name, role, island, stamp, stamp);
  }
  function prepare(sql, args = []) {
    const statement = db.prepare(sql);
    return { bind: (...values) => prepare(sql, values), all: async () => ({ results: statement.all(...args) }) };
  }
  const env = { DB: { prepare, batch: (statements) => Promise.all(statements.map((statement) => statement.all())) } };
  const req = (search = "", actor = admin, method = "GET") => handleAdminDeliverySummary(new Request(`${origin}${search}`, { method }), env, actor, now);
  const point = ({ id, name, address = "Via fittizia 1", island = "Tenerife", visible = 1, status = "complete", assigned = null }) => db.prepare(
    "INSERT INTO distribution_points (id, name, island, address, latitude_e6, longitude_e6, public_visible, created_at, updated_at, location_status, assigned_distributor_user_id, area) VALUES (?, ?, ?, ?, 28100000, -16500000, ?, ?, ?, ?, ?, 'Zona fittizia')",
  ).run(id, name, island, address, visible, stamp, stamp, status, assigned);
  const delivery = ({ id, at = stamp, who = "a", island = "Tenerife", quantity = 1, unit = "copie", status = "delivered", pointId = null, scheduled = null }) => db.prepare(
    "INSERT INTO deliveries (id, distributor_user_id, island, quantity, unit, status, distribution_point_id, delivery_address, scheduled_for, completed_at, created_at, created_by, updated_at, delivery_contact_email) VALUES (?, ?, ?, ?, ?, ?, ?, 'Via fittizia 10', ?, ?, ?, 'operator', ?, 'non-includere@example.test')",
  ).run(id, who, island, quantity, unit, status, pointId, scheduled, at, at, at);
  const photo = (deliveryId) => db.prepare(
    "INSERT INTO photo_audits (id, delivery_id, distributor_user_id, island, r2_key, sha256, latitude_e6, longitude_e6, watermark_text, created_at) VALUES ('photo', ?, 'a', 'Tenerife', 'chiave-fittizia', 'synthetic', 28100000, -16500000, 'synthetic', ?)",
  ).run(deliveryId, stamp);
  return { req, point, delivery, photo };
}

test("the overview is read-only and reserved to direct operational admin sessions", async (t) => {
  const { req } = fixture(t);
  for (const role of ["super_admin", "sales_manager", "sales", "distributor"]) {
    assert.equal((await req("", { ...admin, role, sessionActor: { ...admin.sessionActor, role } })).status, 403);
  }
  assert.equal((await req("", { ...admin, impersonation: {} })).status, 403);
  assert.equal((await req("", { ...admin, sessionActor: { id: "someone-else", role: "admin" } })).status, 403);
  assert.equal((await req("", admin, "POST")).status, 405);
  assert.equal((await req("?page=-1")).status, 400);
  assert.equal((await req("?period=invalid")).status, 400);
  assert.equal((await req("?island=invalid")).status, 400);
  const allowed = await req();
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get("cache-control"), "no-store");
});

test("filters completed deliveries (not bookings) using local dates, and totals extend past the old 250-row cap", async (t) => {
  const { req, point, delivery, photo } = fixture(t);
  point({ id: "store", name: "Locale fittizio" });
  for (let i = 0; i < 253; i++) delivery({ id: `prior-${i}`, at: "2026-07-13T22:59:59.000Z" });
  delivery({ id: "midnight", at: "2026-07-13T23:00:00.000Z", scheduled: "2026-07-10", quantity: 3, unit: "copias", pointId: "store" });
  delivery({ id: "recent", quantity: 2, unit: "copies", pointId: "store" });
  delivery({ id: "other-island", who: "b", island: "Lanzarote", quantity: 4, unit: "scatole" });
  delivery({ id: "other-unit", quantity: 1, unit: "scatole" });
  delivery({ id: "uncompleted", quantity: 500, status: "assigned" });
  photo("recent");
  const all = await (await req()).json();
  assert.equal(all.total, 257);
  assert.equal(all.items.length, all.pageSize);
  assert.equal((await (await req("?page=13")).json()).items.length, 17);
  const today = await (await req("?period=today&island=Tenerife&distributor=a")).json();
  assert.equal(today.total, 3);
  assert.equal(today.withoutPhoto, 2);
  assert.deepEqual(today.quantities, [{ unit: "copie", quantity: 5 }, { unit: "scatole", quantity: 1 }]);
  assert.deepEqual(today.items.map(({ id }) => id).sort(), ["midnight", "other-unit", "recent"]);
  assert.equal(today.items.find(({ id }) => id === "recent").hasPhoto, 1);
  assert.equal(today.items.find(({ id }) => id === "other-unit").linkedPoint, 0);
  assert.doesNotMatch(JSON.stringify(today), /non-includere|chiave-fittizia/);
  assert.equal((await (await req("?island=Lanzarote")).json()).total, 1);
});

test("map counts match the real public list, keeping missing locations and unpublished records distinct", async (t) => {
  const { req, point } = fixture(t);
  point({ id: "canonical", name: "Locale fittizio" });
  point({ id: "duplicate", name: "Locale fittizio" });
  point({ id: "unresolved", name: "IMG_0001.jpg" });
  point({ id: "draft", name: "Punto senza posizione", address: "", visible: 0, status: "pending", assigned: "a" });
  point({ id: "private", name: "Locale privato", visible: 0 });
  point({ id: "other", name: "Altro locale", island: "Lanzarote" });
  const all = await (await req("?view=map")).json();
  assert.deepEqual(all.counts, { published: 2, pending: 1, hidden: 3 });
  assert.equal(all.items.length, 4);
  const pending = await (await req("?view=map&pending=1&island=Tenerife")).json();
  assert.deepEqual(pending.counts, { published: 1, pending: 1, hidden: 3 });
  assert.equal(pending.total, 1);
  assert.deepEqual(pending.items.map(({ id, status, assignedTo }) => ({ id, status, assignedTo })), [
    { id: "draft", status: "pending", assignedTo: "Distributore A" },
  ]);
});
