import { buildCollaboratorBadge, isBadgeName } from "./collaborator-badge.js";

type Role = "super_admin" | "admin" | "sales_manager" | "sales" | "distributor";
type ProfileStatus = "draft" | "pending" | "approved" | "changes_requested";
type AssetKind = "portrait" | "document" | "document_back";
type Correction = "data" | "portrait" | "document";

type ProfileEnv = Pick<Env, "DB"> & {
  AUTH_SECRET?: string;
  COLLABORATOR_ASSET_KEY?: string;
  COLLABORATOR_PRIVACY_NOTICE_PATH?: string;
};

type Actor = {
  id: string; role: Role; active: number;
  impersonation: unknown;
  sessionActor: { id: string; role: Role; totp_verified_at?: string | null };
};

type PrepareAudit = (action: string, userId: string, details: object, afterMutation?: boolean) => Promise<D1PreparedStatement>;

type ProfileRow = {
  id: string; name: string; email: string; phone: string | null; role: Role; active: number;
  language: "es" | "it" | "en"; island: string | null;
  full_name: string | null; status: ProfileStatus; version: number; correction: Correction | null;
  badge_code: string | null; issued_at: string | null;
};

const SELF = "/api/collaborator-profile";
const ADMIN = "/api/admin/collaborator-profiles";
const FILE_LIMIT = 1_200_000;
const encoder = new TextEncoder();
const PRIVATE_HEADERS = {
  "cache-control": "private, no-store, max-age=0",
  "cross-origin-resource-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};
const PROFILE_QUERY = `SELECT u.id, u.name, u.email, u.phone, u.role, u.active, u.island, u.language,
    p.full_name, COALESCE(p.status, 'draft') AS status, COALESCE(p.version, 0) AS version, p.correction, p.badge_code, p.issued_at
  FROM users u LEFT JOIN collaborator_profiles p ON p.user_id = u.id`;

class ProfileError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export function collaboratorProfilesConfigured(env: ProfileEnv): boolean {
  return Boolean(keyHex(env) && noticePath(env));
}

function keyHex(env: ProfileEnv): string | null {
  const key = env.COLLABORATOR_ASSET_KEY?.trim() ?? "";
  return /^[\da-f]{64}$/i.test(key) && key !== env.AUTH_SECRET ? key : null;
}

function noticePath(env: ProfileEnv): string | null {
  const path = env.COLLABORATOR_PRIVACY_NOTICE_PATH?.trim() ?? "";
  return /^\/privacy\/[a-z\d][a-z\d-]{2,100}\/?$/i.test(path) ? path : null;
}

export async function handleCollaboratorProfileApi(request: Request, env: ProfileEnv, actor: Actor, audit: PrepareAudit): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  const mine = path === SELF || path.startsWith(`${SELF}/`);
  const review = path === ADMIN || path.startsWith(`${ADMIN}/`);
  if (!mine && !review) return null;

  try {
    const fetchSite = request.headers.get("sec-fetch-site");
    if ((fetchSite && fetchSite !== "same-origin" && fetchSite !== "none")
      || (request.headers.has("origin") && request.headers.get("origin") !== url.origin)) {
      throw new ProfileError(403, "wrong_origin", "Apri il profilo direttamente dal CRM.");
    }
    // Impersonation is for the operational modules, never for identity or a badge.
    if (actor.impersonation || actor.id !== actor.sessionActor.id || actor.active !== 1) {
      throw new ProfileError(403, "direct_session_required", "Accedi con il tuo account personale per usare questa sezione.");
    }
    if (mine && !isCollaborator(actor.role)) throw new ProfileError(403, "collaborator_required", "Sezione riservata a Sales e Distributori.");
    if (review && (actor.role !== "super_admin" || actor.sessionActor.role !== "super_admin")) {
      throw new ProfileError(403, "super_admin_required", "Verifica riservata al Super Admin.");
    }
    if (review && !actor.sessionActor.totp_verified_at) {
      throw new ProfileError(403, "totp_session_required", "Per verificare i profili, esci e accedi di nuovo con il codice dell’autenticatore.");
    }
    const notice = noticePath(env);
    if (!notice || !keyHex(env)) throw new ProfileError(404, "profiles_unavailable", "Profili collaboratori non ancora disponibili.");

    if (mine) {
      if (path === SELF && request.method === "GET") return await profileResponse(env.DB, actor.id, notice, true);
      if (path === SELF && request.method === "PATCH") return await saveProfile(request, env.DB, actor.id, notice, audit);
      if (path === `${SELF}/submit` && request.method === "POST") return await submitProfile(request, env.DB, actor.id, notice, audit);
      if (path === `${SELF}/badge` && request.method === "GET") return await downloadBadge(env, actor.id);
      const kind = path.match(/^\/api\/collaborator-profile\/assets\/(portrait|document|document_back)$/)?.[1] as AssetKind | undefined;
      if (kind && request.method === "PUT") return await writeAsset(request, env, actor.id, kind, notice, audit);
      if (kind && request.method === "GET") return await readAsset(env, actor.id, kind, audit, true);
    } else {
      if (path === ADMIN && request.method === "POST") return await listProfiles(env.DB, await readJson(request));
      const match = path.match(/^\/api\/admin\/collaborator-profiles\/([a-z\d_-]{1,128})(?:\/(documents|assets\/(portrait|document|document_back)))?$/i);
      if (match) {
        const [, id, endpoint, kind] = match;
        if (!endpoint && request.method === "GET") return await profileResponse(env.DB, id, notice, false);
        if (!endpoint && request.method === "PATCH") return await reviewProfile(request, env.DB, actor.id, id, notice, audit);
        if (endpoint === "documents" && request.method === "DELETE") return await deleteDocuments(request, env.DB, id, notice, audit);
        if (kind && request.method === "GET") return await readAsset(env, id, kind as AssetKind, audit, false);
      }
    }
    throw new ProfileError(404, "profile_route_not_found", "Risorsa non trovata.");
  } catch (error) {
    // Do not write document payloads, user-supplied values, or DB errors to Worker logs.
    if (error instanceof ProfileError) return json({ error: { code: error.code, message: error.message } }, error.status);
    console.error("collaborator_profile_request_failed");
    return json({ error: { code: "profile_failure", message: "Operazione sul profilo non riuscita. Riprova." } }, 500);
  }
}

function isCollaborator(role: Role): role is "sales" | "distributor" { return role === "sales" || role === "distributor"; }

async function findProfile(db: D1Database, userId: string, own: boolean): Promise<ProfileRow> {
  const row = await db.prepare(`${PROFILE_QUERY} WHERE u.id = ?`).bind(userId).first<ProfileRow>();
  if (!row || (own ? row.active !== 1 || !isCollaborator(row.role) : !row.version && !isCollaborator(row.role))) {
    throw new ProfileError(404, "profile_not_found", "Profilo collaboratore non trovato.");
  }
  return row;
}

async function profileResponse(db: D1Database, userId: string, notice: string, own: boolean, status = 200) {
  const [row, files] = await Promise.all([
    findProfile(db, userId, own),
    db.prepare("SELECT kind, created_at FROM collaborator_profile_assets WHERE user_id = ? ORDER BY kind").bind(userId).all<{ kind: AssetKind; created_at: string }>(),
  ]);
  return json({
    account: { id: row.id, name: row.name, email: row.email, phone: own ? row.phone : null, island: row.island, role: row.role, active: row.active === 1 },
    profile: { name: row.full_name ?? "", status: row.status, version: row.version, correction: row.correction, badgeCode: row.badge_code, issuedAt: row.issued_at },
    files: Object.fromEntries(files.results.map((file) => [file.kind, file.created_at])),
    notice,
  }, status);
}

async function listProfiles(db: D1Database, filters: Record<string, unknown>) {
  const page = typeof filters.page === "number" && Number.isSafeInteger(filters.page) ? Math.min(1000, Math.max(1, filters.page)) : 1;
  const query = typeof filters.query === "string" ? filters.query.trim().slice(0, 100) : "";
  const rows = await db.prepare(`SELECT u.id, u.name, u.email, u.role, u.island, u.active, COALESCE(p.status,'draft') AS status,
    EXISTS(SELECT 1 FROM collaborator_profile_assets a WHERE a.user_id = u.id AND a.kind = 'document') AS has_document
    FROM users u LEFT JOIN collaborator_profiles p ON p.user_id = u.id
    WHERE ((u.active = 1 AND u.role IN ('sales', 'distributor')) OR p.user_id IS NOT NULL)
      AND (? = '' OR instr(lower(u.name), lower(?)) > 0 OR instr(lower(u.email), lower(?)) > 0 OR instr(lower(p.full_name), lower(?)) > 0)
    ORDER BY CASE p.status WHEN 'pending' THEN 0 WHEN 'changes_requested' THEN 1 ELSE 2 END, u.name COLLATE NOCASE, u.id
    LIMIT 51 OFFSET ?`).bind(query, query, query, query, (page - 1) * 50).all();
  return json({ users: rows.results.slice(0, 50), hasMore: rows.results.length > 50 });
}

async function saveProfile(request: Request, db: D1Database, userId: string, notice: string, audit: PrepareAudit) {
  const version = requestedVersion(request);
  const body = await readJson(request);
  const name = typeof body.name === "string" ? body.name.normalize("NFC").trim().replace(/\s+/gu, " ") : "";
  if (!isBadgeName(name)) throw new ProfileError(400, "invalid_badge_name", "Inserisci il nome da riportare sul tesserino, in lettere latine come da documento.");
  const profile = await findProfile(db, userId, true);
  assertVersion(profile, version);
  if (profile.status === "pending") throw pendingProfile();
  if (profile.full_name === name) return await profileResponse(db, userId, notice, true);

  const now = new Date().toISOString();
  const mutation = version === 0
    ? db.prepare(`INSERT INTO collaborator_profiles (user_id, full_name, created_at, updated_at)
        SELECT id, ?, ?, ? FROM users WHERE id = ? AND active = 1 AND role IN ('sales', 'distributor')
        ON CONFLICT (user_id) DO NOTHING`).bind(name, now, now, userId)
    : db.prepare(`UPDATE collaborator_profiles SET full_name = ?, ${resetReview()}, updated_at = ?
        WHERE user_id = ? AND version = ? AND status <> 'pending'`).bind(name, now, userId, version);
  const [updated] = await db.batch([mutation, await audit(version ? "collaborator_profile.updated" : "collaborator_profile.created", userId, {}, true)]);
  if (!updated.meta.changes) throw staleProfile();
  return await profileResponse(db, userId, notice, true, version ? 200 : 201);
}

async function writeAsset(request: Request, env: ProfileEnv, userId: string, kind: AssetKind, notice: string, audit: PrepareAudit) {
  const version = requestedVersion(request);
  const profile = await findProfile(env.DB, userId, true);
  assertVersion(profile, version);
  if (!version) throw new ProfileError(409, "profile_fields_required", "Prima salva il tuo nome e cognome.");
  if (profile.status === "pending") throw pendingProfile();
  if (kind !== "portrait" && profile.status === "approved") {
    throw new ProfileError(409, "profile_already_approved", "Il profilo è già verificato. Contatta il Super Admin per aggiornare il documento.");
  }
  if (request.headers.get("x-profile-notice") !== notice) {
    throw new ProfileError(400, "privacy_notice_required", "Leggi l’informativa dedicata prima di caricare un file.");
  }
  if (request.headers.get("content-type")?.toLowerCase() !== "image/jpeg") {
    throw new ProfileError(415, "jpeg_required", "Carica una foto valida in formato JPG.");
  }
  const bytes = await readBody(request, FILE_LIMIT);
  if (!isProfileJpeg(bytes)) throw new ProfileError(415, "invalid_image", "La foto non è valida o supera le dimensioni ammesse.");
  const { iv, ciphertext } = await encryptAsset(env, userId, kind, bytes.buffer);
  const now = new Date().toISOString();
  const [asset] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO collaborator_profile_assets (user_id, kind, iv, ciphertext, notice_path, created_at)
      SELECT p.user_id, ?, ?, ?, ?, ? FROM collaborator_profiles p
      WHERE p.user_id = ? AND p.version = ? AND p.status <> 'pending'
        AND (? <> 'document_back' OR EXISTS (SELECT 1 FROM collaborator_profile_assets WHERE user_id = p.user_id AND kind = 'document'))
      ON CONFLICT (user_id, kind) DO UPDATE SET iv = excluded.iv, ciphertext = excluded.ciphertext,
        notice_path = excluded.notice_path, created_at = excluded.created_at
      WHERE excluded.kind = 'portrait'`).bind(kind, iv.buffer, ciphertext, notice, now, userId, version, kind),
    env.DB.prepare(`UPDATE collaborator_profiles SET ${resetReview()}, updated_at = ?
      WHERE user_id = ? AND version = ? AND changes() > 0`).bind(now, userId, version),
    await audit("collaborator_profile.asset_uploaded", userId, { kind }, true),
  ]);
  if (!asset.meta.changes) throw new ProfileError(409, "asset_not_changed", "Profilo aggiornato o documento già presente. Per sostituire un documento contatta il Super Admin.");
  return await profileResponse(env.DB, userId, notice, true, 201);
}

async function submitProfile(request: Request, db: D1Database, userId: string, notice: string, audit: PrepareAudit) {
  const version = requestedVersion(request);
  const now = new Date().toISOString();
  const [updated] = await db.batch([
    db.prepare(`UPDATE collaborator_profiles SET status = 'pending', correction = NULL, version = version + 1, updated_at = ?
      WHERE user_id = ? AND version = ? AND status IN ('draft', 'changes_requested') AND ${hasRequiredAssets()}`).bind(now, userId, version),
    await audit("collaborator_profile.submitted", userId, {}, true),
  ]);
  if (!updated.meta.changes) throw new ProfileError(409, "profile_not_ready", "Aggiorna la pagina e verifica di avere salvato nome, foto e documento.");
  return await profileResponse(db, userId, notice, true);
}

async function reviewProfile(request: Request, db: D1Database, reviewerId: string, userId: string, notice: string, audit: PrepareAudit) {
  const version = requestedVersion(request);
  const body = await readJson(request);
  const approve = body.action === "approve" && body.confirmed === true;
  const correction = body.action === "request_changes" && isCorrection(body.correction) ? body.correction : null;
  if (!approve && !correction) throw new ProfileError(400, "invalid_review", "Conferma la verifica o indica cosa correggere.");
  const now = new Date().toISOString();
  const code = approve ? `VLC-${crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}` : null;
  const [updated] = await db.batch([
    db.prepare(`UPDATE collaborator_profiles SET status = ?, correction = ?, version = version + 1, updated_at = ?,
      reviewed_by = ?, badge_code = ?, issued_at = ?
      WHERE user_id = ? AND version = ? AND (status = 'pending' OR (? = 0 AND status = 'approved'))
        AND (? = 0 OR ${hasRequiredAssets()})
        AND EXISTS (SELECT 1 FROM users WHERE id = collaborator_profiles.user_id AND active = 1 AND role IN ('sales', 'distributor'))`)
      .bind(approve ? "approved" : "changes_requested", correction, now, reviewerId, code, approve ? now : null, userId, version, approve ? 1 : 0, approve ? 1 : 0),
    await audit(approve ? "collaborator_profile.approved" : "collaborator_profile.changes_requested", userId, correction ? { correction } : {}, true),
  ]);
  if (!updated.meta.changes) throw staleProfile();
  return await profileResponse(db, userId, notice, false);
}

async function deleteDocuments(request: Request, db: D1Database, userId: string, notice: string, audit: PrepareAudit) {
  const version = requestedVersion(request);
  const body = await readJson(request);
  if (body.confirmed !== true) throw new ProfileError(400, "confirmation_required", "Conferma la cancellazione del documento.");
  const now = new Date().toISOString();
  const [removed] = await db.batch([
    db.prepare(`DELETE FROM collaborator_profile_assets WHERE user_id = ? AND kind IN ('document', 'document_back')
      AND EXISTS (SELECT 1 FROM collaborator_profiles p WHERE p.user_id = collaborator_profile_assets.user_id AND p.version = ?)`)
      .bind(userId, version),
    db.prepare(`UPDATE collaborator_profiles SET status = CASE WHEN status = 'pending' THEN 'changes_requested' ELSE status END,
      correction = CASE WHEN status = 'pending' THEN 'document' ELSE correction END, version = version + 1, updated_at = ?
      WHERE user_id = ? AND version = ? AND changes() > 0`).bind(now, userId, version),
    await audit("collaborator_profile.documents_deleted", userId, {}, true),
  ]);
  if (!removed.meta.changes) throw staleProfile();
  return await profileResponse(db, userId, notice, false);
}

async function readAsset(env: ProfileEnv, userId: string, kind: AssetKind, audit: PrepareAudit, own: boolean) {
  await findProfile(env.DB, userId, own);
  const image = await decryptAsset(env, userId, kind);
  if (kind !== "portrait") await (await audit("collaborator_profile.document_viewed", userId, { kind })).run();
  return privateFile(image, "image/jpeg", `${kind}.jpg`);
}

async function downloadBadge(env: ProfileEnv, userId: string) {
  const row = await findProfile(env.DB, userId, true);
  if (row.status !== "approved" || !row.badge_code || !row.issued_at || !row.full_name || !isCollaborator(row.role)) {
    throw new ProfileError(409, "badge_not_approved", "Il tesserino si sblocca dopo la verifica del Super Admin.");
  }
  const { full_name, role, island, badge_code, issued_at, language, version } = row;
  const portrait = await decryptAsset(env, userId, "portrait");
  const pdf = await buildCollaboratorBadge({ name: full_name, role, island, code: badge_code, issuedAt: issued_at, locale: language, portrait });
  // A concurrent profile or role change must not release an outdated badge.
  assertVersion(await findProfile(env.DB, userId, true), version);
  return privateFile(Uint8Array.from(pdf).buffer, "application/pdf", `Tesserino-${badge_code}.pdf`);
}

function isCorrection(value: unknown): value is Correction { return value === "data" || value === "portrait" || value === "document"; }

function resetReview() {
  return "status = 'draft', correction = NULL, reviewed_by = NULL, badge_code = NULL, issued_at = NULL, version = version + 1";
}

function hasRequiredAssets() {
  return "(SELECT COUNT(*) FROM collaborator_profile_assets WHERE user_id = collaborator_profiles.user_id AND kind IN ('portrait', 'document')) = 2";
}

function requestedVersion(request: Request): number {
  const version = request.headers.get("if-match")?.match(/^"(\d{1,12})"$/)?.[1];
  if (version === undefined) throw new ProfileError(428, "profile_version_required", "Ricarica il profilo prima di continuare.");
  return Number(version);
}

function assertVersion(row: ProfileRow, version: number) { if (row.version !== version) throw staleProfile(); }
function staleProfile() { return new ProfileError(409, "stale_profile", "Il profilo è cambiato. Ricaricalo prima di continuare."); }
function pendingProfile() { return new ProfileError(409, "pending_profile", "Il profilo è in verifica. Attendi prima di modificare i dati."); }

async function readBody(request: Request, max: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(request.headers.get("content-length")) > max) throw new ProfileError(413, "profile_payload_too_large", "Il file o il modulo supera il limite consentito.");
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      length += chunk.value.byteLength;
      if (length > max) {
        await reader.cancel().catch(() => undefined);
        throw new ProfileError(413, "profile_payload_too_large", "Il file o il modulo supera il limite consentito.");
      }
      chunks.push(chunk.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new ProfileError(415, "profile_json_required", "Formato del modulo non valido.");
  }
  const bytes = await readBody(request, 4096);
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch { /* Invalid JSON. */ }
  throw new ProfileError(400, "invalid_profile_json", "Dati del modulo non validi.");
}

function isProfileJpeg(bytes: Uint8Array): boolean {
  const n = bytes.byteLength;
  if (n < 20 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[n - 2] !== 0xff || bytes[n - 1] !== 0xd9) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, n);
  let seenFrame = false;
  for (let offset = 2; offset + 4 < n;) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (offset + 2 >= n) return false;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length >= n - 2) return false;
    if (marker === 0xda) return seenFrame;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (seenFrame || length < 11 || bytes[offset + 2] !== 8) return false;
      const height = view.getUint16(offset + 3);
      const width = view.getUint16(offset + 5);
      if (width < 1 || height < 1 || width > 2200 || height > 2200) return false;
      seenFrame = true;
    }
    offset += length;
  }
  return false;
}

async function encryptionKey(env: ProfileEnv) {
  const key = keyHex(env);
  if (!key) throw new Error("asset_key_missing");
  const raw = Uint8Array.from(key.match(/../g)!, (byte) => Number.parseInt(byte, 16));
  return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

function assetAad(userId: string, kind: AssetKind) { return encoder.encode(`crmvlc:collaborator:v1:${userId}:${kind}`); }

async function encryptAsset(env: ProfileEnv, userId: string, kind: AssetKind, data: ArrayBuffer) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: assetAad(userId, kind) }, await encryptionKey(env), data);
  return { iv, ciphertext };
}

async function decryptAsset(env: ProfileEnv, userId: string, kind: AssetKind) {
  const row = await env.DB.prepare("SELECT iv, ciphertext FROM collaborator_profile_assets WHERE user_id = ? AND kind = ?")
    .bind(userId, kind).first<{ iv: number[]; ciphertext: number[] }>();
  if (!row) throw new ProfileError(404, "profile_asset_not_found", "Foto o documento non disponibile.");
  return await crypto.subtle.decrypt({ name: "AES-GCM", iv: Uint8Array.from(row.iv), additionalData: assetAad(userId, kind) }, await encryptionKey(env), Uint8Array.from(row.ciphertext));
}

function privateFile(body: ArrayBuffer, type: string, filename: string) {
  return new Response(body, { headers: {
    ...PRIVATE_HEADERS,
    "content-type": type,
    "content-disposition": `attachment; filename="${filename}"`,
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  } });
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...PRIVATE_HEADERS, "content-type": "application/json; charset=utf-8" } });
}
