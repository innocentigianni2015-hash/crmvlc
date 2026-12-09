import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import ts from "typescript";
import { isBadgeName } from "../worker/collaborator-badge.js";

const sourceUrl = new URL("../worker/collaborator-profile.ts", import.meta.url);
const { outputText } = ts.transpileModule(await readFile(sourceUrl, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const workerModule = outputText.replace(/from "(\.\/[^"\n]+)"/g, (_match, path) => `from "${new URL(path, sourceUrl)}"`);
const { handleCollaboratorProfileApi, collaboratorProfilesConfigured } = await import(`data:text/javascript;base64,${Buffer.from(workerModule).toString("base64")}`);

const migrationsUrl = new URL("../drizzle/", import.meta.url);
const migrations = await Promise.all((await readdir(migrationsUrl))
  // 0021 is a production-only, guarded data cleanup, not a schema migration.
  .filter((name) => name.endsWith(".sql") && !name.startsWith("0021_")).sort().map((name) => readFile(new URL(name, migrationsUrl), "utf8")));

// Synthetic solid-color JPEG. No real portrait or identity document is used.
const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAGAAQDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKWAaA//2Q==", "base64");
const date = "2026-01-03T11:00:00.000Z";
const notice = "/privacy/collaboratori-test";
const self = "/api/collaborator-profile";
const adminApi = "/api/admin/collaborator-profiles";

function identity(id, role) {
  return { id, role, active: 1, impersonation: null, sessionActor: { id, role, totp_verified_at: role === "super_admin" ? date : null } };
}
const sales = identity("sales-test", "sales");
const distributor = identity("distribution-test", "distributor");
const admin = identity("admin-test", "admin");
const manager = identity("manager-test", "sales_manager");
const superAdmin = identity("super-admin-test", "super_admin");
const oldSession = { ...superAdmin, sessionActor: { ...superAdmin.sessionActor, totp_verified_at: null } };
const impersonation = { ...sales, impersonation: { startedAt: date }, sessionActor: superAdmin.sessionActor };

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const migration of migrations) db.exec(migration);
  for (const user of [sales, distributor, admin, manager, superAdmin]) {
    db.prepare("INSERT INTO users (id, email, name, role, island, active, created_at, updated_at) VALUES (?, ?, ?, ?, 'Lanzarote', 1, ?, ?)")
      .run(user.id, `${user.id}@example.test`, `Fictional ${user.role}`, user.role, date, date);
  }
  function candidate(query, args = []) {
    const statement = db.prepare(query);
    return {
      bind: (...values) => candidate(query, values.map((value) => value instanceof ArrayBuffer ? new Uint8Array(value) : value)),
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
        } catch (error) { db.exec("ROLLBACK"); throw error; }
      },
    },
    COLLABORATOR_ASSET_KEY: "ab".repeat(32),
    COLLABORATOR_PRIVACY_NOTICE_PATH: notice,
  };
  const api = (path, actor = sales, init) => handleCollaboratorProfileApi(new Request(`https://crm.example.test${path}`, init), env, actor,
    async (action, subjectId, details, afterMutation) => candidate(`INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload_json, payload_sha256, created_at)
      SELECT ?, ?, ?, 'collaborator_profile', ?, ?, 'test-only', ?${afterMutation ? " WHERE changes() > 0" : ""}`)
      .bind(crypto.randomUUID(), actor.sessionActor.id, action, subjectId, JSON.stringify(details), date));
  const json = (path, actor, method, version, values = {}) => api(path, actor, {
    method,
    body: JSON.stringify(values),
    headers: { "content-type": "application/json", "if-match": `"${version}"` },
  });
  const upload = (kind, version, actor = sales, body = jpeg, headers = {}) => api(`${self}/assets/${kind}`, actor, {
    method: "PUT", body, headers: { "if-match": `"${version}"`, "content-type": "image/jpeg", "x-profile-notice": notice, ...headers },
  });
  async function submit(actor = sales, includeBack = true) {
    await expect(json(self, actor, "PATCH", 0, { name: "Ana María Pérez de Prueba" }), 201);
    await expect(upload("portrait", 1, actor), 201);
    await expect(upload("document", 2, actor), 201);
    if (includeBack) await expect(upload("document_back", 3, actor), 201);
    const result = await expect(json(`${self}/submit`, actor, "POST", includeBack ? 4 : 3), 200);
    return (await result.json()).profile.version;
  }
  const reviewerPath = `${adminApi}/${sales.id}`;
  return { db, env, api, json, upload, submit, reviewerPath };
}

async function expect(promise, status) {
  const response = await promise;
  assert.equal(response.status, status, response.status !== status ? await response.text() : undefined);
  return response;
}

test("profiles are not configured by default and do not accept a generic or external privacy page", async (t) => {
  const { api, env } = fixture(t);
  assert.equal(collaboratorProfilesConfigured(env), true);
  for (const path of ["", "/privacy", "https://example.test/privacy/collaboratori", "/privacy/../index"]) {
    env.COLLABORATOR_PRIVACY_NOTICE_PATH = path;
    assert.equal(collaboratorProfilesConfigured(env), false);
    await expect(api(self), 404);
  }
  env.COLLABORATOR_PRIVACY_NOTICE_PATH = notice;
  env.COLLABORATOR_ASSET_KEY = "not-a-real-key";
  await expect(api(self), 404);
});

test("each eligible account has only its own profile, with no access from impersonation, other roles or cross-site", async (t) => {
  const { json, api, reviewerPath } = fixture(t);
  await expect(json(self, sales, "PATCH", 0, { name: "Ana María Pérez", userId: distributor.id }), 201);
  const own = await (await expect(api(self), 200)).json();
  assert.equal(own.profile.name, "Ana María Pérez");
  assert.equal(own.account.id, sales.id);
  assert.equal((await (await expect(api(self, distributor), 200)).json()).profile.version, 0);
  assert.equal((await (await expect(api(self, distributor), 200)).json()).profile.name, "");
  await expect(api(reviewerPath, distributor), 403);
  await expect(api(reviewerPath, admin), 403);
  await expect(api(reviewerPath, oldSession), 403);
  await expect(api(reviewerPath, impersonation), 403);
  await expect(api(self, impersonation), 403);
  await expect(api(self, manager), 403);
  await expect(api(self, sales, { headers: { "sec-fetch-site": "cross-site" } }), 403);
  await expect(api(`${self}/${distributor.id}`), 404);
  const list = await (await expect(json(adminApi, superAdmin, "POST", 0, { query: "péREZ" }), 200)).json();
  assert.deepEqual(list.users.map(({ id }) => id), [sales.id]);
});

test("documents require the notice, JPEG and an exact version, and are encrypted in storage", async (t) => {
  const { json, upload, api, db, reviewerPath } = fixture(t);
  await expect(upload("portrait", 0), 409);
  await expect(json(self, sales, "PATCH", 0, { name: "Documento di prova" }), 201);
  await expect(upload("document", 1, sales, jpeg, { "x-profile-notice": "" }), 400);
  await expect(upload("document", 1, sales, "<svg onload='alert(1)'/>"), 415);
  await expect(upload("document_back", 1), 409);
  await expect(upload("portrait", 1), 201);
  await expect(upload("document", 1), 409);
  await expect(upload("document", 2), 201);
  await expect(upload("document", 3), 409);

  const row = db.prepare("SELECT ciphertext, iv, notice_path FROM collaborator_profile_assets WHERE user_id = ? AND kind = 'document'").get(sales.id);
  assert.equal(row.iv.byteLength, 12);
  assert.equal(row.ciphertext.byteLength, jpeg.byteLength + 16);
  assert.notDeepEqual(Buffer.from(row.ciphertext).subarray(0, jpeg.byteLength), jpeg);
  assert.equal(row.notice_path, notice);
  await expect(api(`${self}/assets/document`, distributor), 404);
  await expect(api(`${reviewerPath}/assets/document`, admin), 403);
  for (const response of [await expect(api(`${self}/assets/document`), 200), await expect(api(`${reviewerPath}/assets/document`, superAdmin), 200)]) {
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.match(response.headers.get("content-disposition"), /^attachment/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg);
  }
  const event = db.prepare("SELECT actor_user_id, payload_json FROM audit_events WHERE action = 'collaborator_profile.document_viewed' AND actor_user_id = ?").get(superAdmin.id);
  assert.equal(event.actor_user_id, superAdmin.id);
  assert.deepEqual(JSON.parse(event.payload_json), { kind: "document" });
});

test("the owner receives a one-page wallet badge only after Super Admin verification", async (t) => {
  const { submit, json, api, db, reviewerPath } = fixture(t);
  await expect(api(`${self}/badge`), 409);
  const version = await submit();
  await expect(json(self, sales, "PATCH", version, { name: "Another fictional name" }), 409);
  await expect(json(reviewerPath, admin, "PATCH", version, { action: "approve", confirmed: true }), 403);
  await expect(json(reviewerPath, superAdmin, "PATCH", version - 1, { action: "approve", confirmed: true }), 409);
  await expect(json(reviewerPath, superAdmin, "PATCH", version, { action: "approve" }), 400);
  const approval = await (await expect(json(reviewerPath, superAdmin, "PATCH", version, { action: "approve", confirmed: true }), 200)).json();
  assert.match(approval.profile.badgeCode, /^VLC-[A-F0-9]{12}$/);
  await expect(api(`${self}/badge`, distributor), 409);
  await expect(api(`${self}/badge`, impersonation), 403);
  const result = await expect(api(`${self}/badge`), 200);
  assert.equal(result.headers.get("content-type"), "application/pdf");
  assert.match(result.headers.get("cache-control"), /no-store/);
  const pdf = await PDFDocument.load(await result.arrayBuffer());
  assert.equal(pdf.getPageCount(), 1);
  assert.ok(Math.abs((pdf.getPage(0).getWidth() * 25.4 / 72) - 85.6) < 0.01);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM collaborator_profile_assets WHERE kind LIKE 'document%'").get().count, 2);

  db.prepare("UPDATE users SET island = 'Tenerife' WHERE id = ?").run(sales.id);
  await expect(api(`${self}/badge`), 409);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM collaborator_profile_assets WHERE kind LIKE 'document%'").get().count, 2);
});

test("only the Super Admin can manually delete both document sides, leaving the verified badge and an audit event", async (t) => {
  const { submit, json, api, db, reviewerPath } = fixture(t);
  const version = await submit();
  const response = await (await expect(json(reviewerPath, superAdmin, "PATCH", version, { action: "approve", confirmed: true }), 200)).json();
  const verifiedVersion = response.profile.version;
  await expect(json(`${reviewerPath}/documents`, sales, "DELETE", verifiedVersion, { confirmed: true }), 403);
  await expect(json(`${reviewerPath}/documents`, admin, "DELETE", verifiedVersion, { confirmed: true }), 403);
  await expect(json(`${reviewerPath}/documents`, oldSession, "DELETE", verifiedVersion, { confirmed: true }), 403);
  await expect(json(`${self}/assets/document`, sales, "DELETE", verifiedVersion, { confirmed: true }), 404);
  await expect(json(`${reviewerPath}/documents`, superAdmin, "DELETE", version, { confirmed: true }), 409);
  await expect(json(`${reviewerPath}/documents`, superAdmin, "DELETE", verifiedVersion), 400);
  const after = await (await expect(json(`${reviewerPath}/documents`, superAdmin, "DELETE", verifiedVersion, { confirmed: true }), 200)).json();
  assert.deepEqual(Object.keys(after.files), ["portrait"]);
  assert.equal(after.profile.badgeCode, response.profile.badgeCode);
  assert.equal(after.profile.status, "approved");
  await expect(api(`${reviewerPath}/assets/document`, superAdmin), 404);
  await expect(api(`${self}/badge`), 200);
  const events = db.prepare("SELECT actor_user_id, payload_json FROM audit_events WHERE action = 'collaborator_profile.documents_deleted'").all();
  assert.equal(events.length, 1);
  assert.equal(events[0].actor_user_id, superAdmin.id);
  assert.deepEqual(JSON.parse(events[0].payload_json), {});
});

test("badge-name validation supports accents but rejects misleading control and invisible characters", () => {
  assert.equal(isBadgeName("Ana María Pérez d’Ávila"), true);
  assert.equal(isBadgeName("Éloïse Žižek"), true);
  assert.equal(isBadgeName("Ana\u202EAro"), false);
  assert.equal(isBadgeName("Ana123"), false);
});
