import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";
import { canaryDateKey } from "../app/distributor-delivery-visibility.js";

const sourceUrl = new URL("../worker/operations-api.ts", import.meta.url);
const source = await readFile(sourceUrl, "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const workerModule = outputText.replace(/from "(\.\/[^"]+)"/g, (_match, path) => `from "${new URL(path, sourceUrl)}"`);
const { handleOperationsApi } = await import(`data:text/javascript;base64,${Buffer.from(workerModule).toString("base64")}`);
const migrationsUrl = new URL("../drizzle/", import.meta.url);
// The production-only cleanup migration expects real pre-existing records. It adds no tables
// used by this workflow; all definitions come from the remaining pinned migrations.
const migrations = await Promise.all((await readdir(migrationsUrl))
  .filter((name) => name.endsWith(".sql") && !name.startsWith("0021_"))
  .sort().map((name) => readFile(new URL(name, migrationsUrl), "utf8")));

const admin = { id: "operator", email: "operator@example.test", name: "Operator", role: "admin", island: null, active: 1 };
const distributor = { id: "driver", email: "driver@example.test", name: "Driver", role: "distributor", island: "Gran Canaria", active: 1 };
const other = { id: "other", email: "other@example.test", name: "Other", role: "distributor", island: "Lanzarote", active: 1 };
const manager = { id: "manager", email: "manager@example.test", name: "Manager", role: "sales_manager", island: "Lanzarote", active: 1 };

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const migration of migrations) db.exec(migration);
  const now = new Date().toISOString();
  for (const user of [admin, distributor, other, manager]) {
    db.prepare("INSERT INTO users (id, email, name, role, island, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)")
      .run(user.id, user.email, user.name, user.role, user.island, now, now);
  }
  db.prepare("INSERT INTO distribution_points (id, name, island, address, latitude_e6, longitude_e6, stock, public_visible, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)")
    .run("point", "Private test point", "Lanzarote", "Calle de prueba", 28950000, -13590000, now, now);
  const objects = new Map();
  function candidate(query, args = []) {
    const statement = db.prepare(query);
    return {
      bind: (...values) => candidate(query, values),
      first: async () => statement.get(...args) ?? null,
      all: async () => ({ results: statement.all(...args) }),
      run: async () => execute(),
      execute,
    };
    function execute() { return { meta: { changes: Number(statement.run(...args).changes) } }; }
  }
  const env = {
    DB: {
      prepare: candidate,
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const results = statements.map((statement) => statement.execute());
          db.exec("COMMIT");
          return results;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    },
    BUCKET: {
      async put(key, bytes, metadata) { objects.set(key, { bytes, metadata }); },
      async delete(key) { objects.delete(key); },
    },
  };
  const api = (path, user, init) => handleOperationsApi(new Request(`https://test.example/api/operations${path}`, init), env, user);
  const date = canaryDateKey();
  const register = (user = admin, changes = {}) => api("/distribution-points/past-refill", user, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ distributionPointId: "point", distributorId: distributor.id, date, quantity: 10, unit: "copie", ...changes }),
  });
  const attach = (user, deliveryId) => {
    const form = new FormData();
    form.set("deliveryId", deliveryId);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9YpQbPcAAAAASUVORK5CYII=", "base64");
    form.set("photo", new Blob([png], { type: "image/png" }), "delivery.png");
    return api("/photo-audits/attach", user, { method: "POST", body: form });
  };
  return { db, objects, api, register, attach, date };
}

test("admin records a private point on its real island for a distributor without expanding their point access", async (t) => {
  const { db, api, register, date } = fixture(t);
  const result = await register();
  assert.equal(result.status, 201);
  const { id } = await result.json();
  const delivery = db.prepare("SELECT * FROM deliveries WHERE id = ?").get(id);
  assert.equal(delivery.distributor_user_id, distributor.id);
  assert.equal(delivery.created_by, admin.id);
  assert.equal(delivery.island, "Lanzarote");
  assert.equal(delivery.scheduled_for, date);
  assert.equal(delivery.status, "delivered");
  assert.equal(db.prepare("SELECT stock FROM distribution_points").get().stock, 10);
  const own = await (await api("", distributor)).json();
  assert.deepEqual(own.deliveriesAwaitingPhoto.map((row) => row.id), [id]);
  assert.deepEqual(own.distributionPoints, []);
  const notOwn = await (await api("", other)).json();
  assert.deepEqual(notOwn.deliveriesAwaitingPhoto, []);
  const event = db.prepare("SELECT actor_user_id, payload_json FROM audit_events WHERE entity_id = ?").get(id);
  assert.equal(event.actor_user_id, admin.id);
  assert.equal(JSON.parse(event.payload_json).distributorId, distributor.id);
});

test("manual registration does not permit a manager or distributor to add a delivery for somebody else", async (t) => {
  const { db, register } = fixture(t);
  assert.equal((await register(manager)).status, 403);
  assert.equal((await register(distributor, { distributorId: other.id })).status, 404);
  assert.equal((await register(admin, { distributorId: manager.id })).status, 400);
  assert.equal((await register(admin, { date: "2026-02-31" })).status, 400);
  assert.equal(db.prepare("SELECT count(*) AS n FROM deliveries").get().n, 0);
  assert.equal(db.prepare("SELECT stock FROM distribution_points").get().stock, 0);
});

test("retrying the same completed delivery cannot double the stock", async (t) => {
  const { db, register } = fixture(t);
  const responses = await Promise.all([register(), register()]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM deliveries").get().n, 1);
  assert.equal(db.prepare("SELECT stock FROM distribution_points").get().stock, 10);
});

test("a later photo is private, requires the owner, and never modifies the recorded delivery or stock", async (t) => {
  const { db, objects, api, register, attach } = fixture(t);
  const { id } = await (await register()).json();
  const before = db.prepare("SELECT * FROM deliveries WHERE id = ?").get(id);
  assert.equal((await attach(other, id)).status, 404);
  assert.equal((await attach(admin, id)).status, 403);
  const responses = await Promise.all([attach(distributor, id), attach(distributor, id)]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);
  const proof = db.prepare("SELECT * FROM photo_audits WHERE delivery_id = ?").get(id);
  assert.equal(proof.distributor_user_id, distributor.id);
  assert.equal(proof.status, "approved");
  assert.equal(proof.geofence_distance_m, null);
  assert.equal(JSON.parse(proof.ai_result_json).attachedAfterDelivery, true);
  assert.match(proof.watermark_text, /GPS non verificato/);
  assert.equal(objects.size, 1);
  assert.equal(objects.get(proof.r2_key).metadata.httpMetadata.cacheControl, "private, no-store");
  assert.deepEqual(db.prepare("SELECT * FROM deliveries WHERE id = ?").get(id), before);
  assert.equal(db.prepare("SELECT stock FROM distribution_points").get().stock, 10);
  assert.deepEqual((await (await api("", distributor)).json()).deliveriesAwaitingPhoto, []);
});
