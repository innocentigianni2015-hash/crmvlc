import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { PDFDocument } from "pdf-lib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { isBadgeName } from "../worker/collaborator-badge.js";

const sourceUrl = new URL("../worker/collaborator-profile.ts", import.meta.url);
const { outputText } = ts.transpileModule(await readFile(sourceUrl, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const workerModule = outputText.replace(/from "(\.\/[^"\n]+)"/g, (_match, path) => `from "${new URL(path, sourceUrl)}"`);
const { handleCollaboratorProfileApi, collaboratorProfilesConfigured, collaboratorCommissionsConfigured } = await import(`data:text/javascript;base64,${Buffer.from(workerModule).toString("base64")}`);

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
const commissionApi = `${self}/commissions`;
const commissionNotice = "/privacy/commissioni-v1";

// Test-only IBANs: impossible Spanish bank code 0000, with checksum for the validator.
function testIban(suffix) {
  const bban = `0000000000000000000${suffix}`;
  return `ES${String(98n - BigInt(`${bban}142800`) % 97n).padStart(2, "0")}${bban}`;
}
const commissions = {
  address: { street: "Calle Inventada 123", postcode: "35500", city: "Arrecife", country: "España" },
  holder: "Persona Inventada",
  iban: testIban(1),
};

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
    COLLABORATOR_IDENTITY_ENABLED: "1",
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
  const saveCommissions = (revision, values = commissions, user = sales, path = commissionNotice) => api(commissionApi, user, {
    method: "PATCH", body: JSON.stringify(values),
    headers: { "content-type": "application/json", "if-match": `"${revision}"`, "x-profile-notice": path },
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
  return { db, env, api, json, upload, submit, reviewerPath, saveCommissions };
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
  env.COLLABORATOR_IDENTITY_ENABLED = "0";
  assert.equal(collaboratorProfilesConfigured(env), false);
  await expect(api(self), 404);
  env.COLLABORATOR_IDENTITY_ENABLED = "1";
  env.COLLABORATOR_ASSET_KEY = "not-a-real-key";
  await expect(api(self), 404);
});

test("the reminder gives direct collaborators only their own progress and never asks for unavailable uploads", async (t) => {
  const { api, env, saveCommissions } = fixture(t);
  const path = `${self}/progress`;
  env.COLLABORATOR_IDENTITY_ENABLED = "0";
  const unavailable = await expect(api(path), 200);
  assert.match(unavailable.headers.get("cache-control"), /no-store/);
  assert.deepEqual(await unavailable.json(), { identity: "unavailable", commissions: "unavailable", missingIdentity: [] });
  await expect(api(path, impersonation), 403);
  await expect(api(path, superAdmin), 403);
  await expect(api(path, manager), 403);
  await expect(api(path, sales, { headers: { origin: "https://different.example.test" } }), 403);
  await expect(api(`${path}/${distributor.id}`), 404);
  env.COLLABORATOR_COMMISSION_KEY = "47".repeat(32);
  const before = await (await expect(api(path), 200)).json();
  assert.equal(before.commissions, "missing");
  await expect(saveCommissions("new"), 201);
  const owner = await (await expect(api(path), 200)).json();
  assert.deepEqual(owner, { identity: "unavailable", commissions: "pending", missingIdentity: [] });
  assert.equal((await (await expect(api(path, distributor), 200)).json()).commissions, "missing");
});

test("the reminder distinguishes missing identity files, submission, review and completion", async (t) => {
  const { api, json, upload, reviewerPath } = fixture(t);
  const get = async () => (await expect(api(`${self}/progress`), 200)).json();
  assert.deepEqual(await get(), { identity: "missing", commissions: "unavailable", missingIdentity: ["name", "portrait", "document"] });
  await expect(json(self, sales, "PATCH", 0, { name: "Persona Inventada" }), 201);
  assert.deepEqual((await get()).missingIdentity, ["portrait", "document"]);
  await expect(upload("portrait", 1), 201);
  assert.deepEqual((await get()).missingIdentity, ["document"]);
  await expect(upload("document", 2), 201);
  assert.deepEqual(await get(), { identity: "submit", commissions: "unavailable", missingIdentity: [] });
  await expect(json(`${self}/submit`, sales, "POST", 3), 200);
  assert.equal((await get()).identity, "pending");
  await expect(json(reviewerPath, superAdmin, "PATCH", 4, { action: "approve", confirmed: true }), 200);
  assert.equal((await get()).identity, "complete");
});

async function loadProfileComponent(file, replace = (value) => value) {
  const src = new URL(file, import.meta.url);
  const require = createRequire(src);
  const source = replace(await readFile(src, "utf8"));
  const { outputText: transpiled } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  const code = transpiled.replace(/from "(react(?:\/jsx-runtime)?)"/g, (_match, specifier) => `from "${pathToFileURL(require.resolve(specifier)).href}"`);
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

test("the base account form renders editable contact fields without exposing sensitive upload controls", async () => {
  const { AccountProfileForm } = await loadProfileComponent("../app/account-profile-form.tsx");
  const html = renderToStaticMarkup(createElement(AccountProfileForm, {
    account: { name: "Vera Fittizia", email: "collaboratrice@example.test", phone: null }, locale: "it", onSave: async () => {},
  }));
  assert.match(html, /name="name"[^>]*value="Vera Fittizia"/);
  assert.match(html, /type="email"[^>]*name="email"[^>]*value="collaboratrice@example\.test"/);
  assert.match(html, /type="tel"[^>]*name="phone"/);
  assert.match(html, /Salva i dati personali/);
  assert.doesNotMatch(html, /disabled=|type="file"|name="iban"|name="role"/i);
});

test("the dashboard shows residence and ID requirements with a profile button, then hides the reminder when complete", async () => {
  const { CollaboratorReminderCard } = await loadProfileComponent("../app/collaborator-reminder.tsx", (value) =>
    value.replace('import { type UiLocale, usePlatformLanguage } from "./i18n";', 'type UiLocale = "it" | "es" | "en";\nfunction usePlatformLanguage() { return { locale: "it" as const }; }'));
  const render = (options = {}) => renderToStaticMarkup(createElement(CollaboratorReminderCard, {
    inProfile: false, offline: false, identityEnabled: false, commissionsEnabled: false, locale: "it", progress: null, failed: false, onOpen() {}, ...options,
  }));
  const unavailable = render();
  assert.match(unavailable, /Residenza e IBAN/);
  assert.match(unavailable, /Foto e documento d’identità/);
  assert.match(unavailable, /Non ancora attivo/);
  assert.match(unavailable, /Apri Il mio profilo/);
  const waiting = render({ identityEnabled: true, commissionsEnabled: true, progress: { identity: "missing", commissions: "pending", missingIdentity: ["document"] } });
  assert.match(waiting, /Completa il profilo/);
  assert.match(waiting, /Mancano: documento d’identità/);
  const complete = { identityEnabled: true, commissionsEnabled: true, progress: { identity: "complete", commissions: "complete", missingIdentity: [] } };
  assert.equal(render(complete), "");
  assert.match(render({ ...complete, inProfile: true }), /Hai completato il profilo/);
  const offline = render({ ...complete, offline: true });
  assert.match(offline, /Connettiti per aggiornare/);
  assert.doesNotMatch(offline, /Hai completato il profilo/);
});

test("commission details can be configured independently of ID documents and require direct personal access", async (t) => {
  const { api, env, reviewerPath, saveCommissions } = fixture(t);
  await expect(api(commissionApi), 404);
  env.COLLABORATOR_COMMISSION_KEY = env.COLLABORATOR_ASSET_KEY;
  assert.equal(collaboratorCommissionsConfigured(env), false);
  env.COLLABORATOR_COMMISSION_KEY = "47".repeat(32);
  env.COLLABORATOR_PRIVACY_NOTICE_PATH = "";
  assert.equal(collaboratorCommissionsConfigured(env), true);
  assert.equal(collaboratorProfilesConfigured(env), false);
  assert.deepEqual(await (await expect(api(commissionApi), 200)).json(), { notice: commissionNotice, details: null });
  await expect(api(self), 404);
  await expect(api(commissionApi, manager), 403);
  await expect(api(commissionApi, impersonation), 403);
  await expect(api(`${reviewerPath}/commissions`, distributor), 403);
  await expect(api(`${reviewerPath}/commissions`, admin), 403);
  await expect(api(`${reviewerPath}/commissions`, oldSession), 403);
  await expect(api(commissionApi, sales, { headers: { "sec-fetch-site": "cross-site" } }), 403);
  await expect(saveCommissions("new", commissions, sales, "/privacy"), 400);
  await expect(saveCommissions("new", { ...commissions, iban: `${commissions.iban.slice(0, -1)}9` }), 400);
  await expect(saveCommissions("new", { ...commissions, iban: "1234567890123456" }), 400);
  await expect(saveCommissions("new", { ...commissions, address: { city: "Testtown" } }), 400);
  await expect(saveCommissions("new", { ...commissions, userId: distributor.id }), 201);
  assert.equal((await (await expect(api(commissionApi, distributor), 200)).json()).details, null);
  await expect(saveCommissions("new", { ...commissions, iban: testIban(2) }, distributor), 201);
});

test("commissions are encrypted, omitted from existing profile and directory, and masked for the owner", async (t) => {
  const { api, json, env, db, saveCommissions, reviewerPath } = fixture(t);
  env.COLLABORATOR_COMMISSION_KEY = "47".repeat(32);
  const saved = await expect(saveCommissions("new", { ...commissions, iban: commissions.iban.replace(/.{4}/g, "$& ") }), 201);
  assert.match(saved.headers.get("cache-control"), /no-store/);
  const body = await saved.json();
  assert.deepEqual(body.details.address, commissions.address);
  assert.equal(body.details.maskedIban, `ES •••• ${commissions.iban.slice(-4)}`);
  assert.equal(body.details.verifiedAt, null);
  assert.equal("iban" in body.details, false);
  const record = db.prepare("SELECT * FROM collaborator_commission_details WHERE user_id = ?").get(sales.id);
  assert.equal(record.iv.byteLength, 12);
  assert.equal(record.notice_path, commissionNotice);
  for (const secret of [commissions.iban, commissions.holder, commissions.address.street]) {
    assert.ok(!Buffer.from(record.ciphertext).includes(Buffer.from(secret, "utf8")));
    assert.ok(!(await (await expect(api(self), 200)).text()).includes(secret));
    assert.ok(!(await (await expect(json(adminApi, superAdmin, "POST", 0), 200)).text()).includes(secret));
  }
  await expect(json(`${commissionApi}/reveal`, sales, "POST", body.details.revision), 404);
  const manualAccess = await expect(json(`${reviewerPath}/commissions/reveal`, superAdmin, "POST", body.details.revision), 200);
  assert.match(manualAccess.headers.get("cache-control"), /no-store/);
  assert.equal((await manualAccess.json()).iban, commissions.iban);
  const logs = JSON.stringify(db.prepare("SELECT payload_json FROM audit_events WHERE action LIKE 'collaborator_commissions.%'").all());
  for (const secret of [commissions.address.street, commissions.holder, commissions.iban]) assert.ok(!logs.includes(secret));
});

test("the Super Admin must open the relevant revision before recording a check; changing bank details invalidates it", async (t) => {
  const { api, json, env, saveCommissions, reviewerPath } = fixture(t);
  env.COLLABORATOR_COMMISSION_KEY = "47".repeat(32);
  const base = `${reviewerPath}/commissions`;
  const saved = await (await expect(saveCommissions("new"), 201)).json();
  const previous = saved.details.revision;
  await expect(json(`${base}/verify`, superAdmin, "POST", previous, { confirmed: true }), 409);
  await expect(json(`${base}/reveal`, superAdmin, "POST", previous), 200);
  await expect(json(`${base}/verify`, superAdmin, "POST", previous, { confirmed: false }), 400);
  const verified = await (await expect(json(`${base}/verify`, superAdmin, "POST", previous, { confirmed: true }), 200)).json();
  assert.ok(verified.details.verifiedAt);
  const updatedAddress = { ...commissions, address: { ...commissions.address, street: "Calle De Prueba 45" }, iban: "" };
  const address = await (await expect(saveCommissions(previous, updatedAddress), 200)).json();
  assert.equal(address.details.verifiedAt, verified.details.verifiedAt);
  assert.notEqual(address.details.revision, previous);
  await expect(saveCommissions(address.details.revision, { ...updatedAddress, holder: "Nueva Persona de Prueba" }), 400);
  const changed = await (await expect(saveCommissions(address.details.revision, { ...updatedAddress, iban: testIban(2) }), 200)).json();
  assert.equal(changed.details.verifiedAt, null);
  await expect(json(`${base}/reveal`, superAdmin, "POST", previous), 409);
  await expect(json(`${base}/verify`, superAdmin, "POST", previous, { confirmed: true }), 409);
  await expect(json(`${base}/verify`, superAdmin, "POST", changed.details.revision, { confirmed: true }), 409);
  assert.equal((await (await expect(api(commissionApi), 200)).json()).details.maskedIban, `ES •••• ${testIban(2).slice(-4)}`);
});

test("after offboarding the independent commission record can be found and deleted without touching the account", async (t) => {
  const { api, json, db, env, saveCommissions, reviewerPath } = fixture(t);
  env.COLLABORATOR_COMMISSION_KEY = "47".repeat(32);
  env.COLLABORATOR_ASSET_KEY = "";
  const saved = await (await expect(saveCommissions("new"), 201)).json();
  const target = `${reviewerPath}/commissions`;
  const rev = saved.details.revision;
  db.prepare("UPDATE users SET active = 0 WHERE id = ?").run(sales.id);
  const list = await (await expect(json(adminApi, superAdmin, "POST", 0), 200)).json();
  assert.equal(list.users.find((u) => u.id === sales.id).active, 0);
  await expect(api(commissionApi, { ...sales, active: 0 }), 403);
  await expect(json(target, admin, "DELETE", rev, { confirmed: true }), 403);
  await expect(json(target, superAdmin, "DELETE", rev, { confirmed: false }), 400);
  await expect(json(target, superAdmin, "DELETE", "new", { confirmed: true }), 409);
  assert.equal((await (await expect(json(target, superAdmin, "DELETE", rev, { confirmed: true }), 200)).json()).details, null);
  assert.equal(db.prepare("SELECT count(*) AS amount FROM collaborator_commission_details").get().amount, 0);
  assert.ok(db.prepare("SELECT id FROM users WHERE id = ?").get(sales.id));
  const event = db.prepare("SELECT actor_user_id, payload_json FROM audit_events WHERE action = 'collaborator_commissions.deleted'").get();
  assert.equal(event.actor_user_id, superAdmin.id);
  assert.equal(event.payload_json, "{}");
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
