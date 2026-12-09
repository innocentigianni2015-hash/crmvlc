import {
  canApplyQuoteDiscount,
  canAssignClientOwner,
  canCancelSignedContract,
  canCreateQuote,
  canManagePodcastCalendar,
  canManageSalesApplications,
  canManageDeliveries,
  canManageDiscountCampaigns,
  canManagePriceList,
  canManageCatalog,
  canImpersonateUsers,
  canCreateUserWithRole,
  canReadPodcastCalendar,
  canReadPriceList,
  canReadRecord,
  canUseDiscountCampaign,
  canEditDeliveryDetails,
  canTransitionDeliveryStatus,
  canWriteDelivery,
  canWriteRecord,
  canUpdateUserRole,
  deliveryScope,
  isIsland,
  normalizeEmail,
  recordScope,
} from "./authorization.js";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { timingSafeEqual } from "node:crypto";
import { calculateQuoteTotals, formatQuoteNumber, PRICING_MODELS } from "./quote-calculations.js";
import { buildQuotePdf } from "./quote-pdf.js";
import { buildContractPdf } from "./contract-pdf.js";
import { handleOperationsApi, handlePublicOperationsApi } from "./operations-api.js";
import { handleVipPublicApi } from "./vip-public-api.js";
import { handlePasswordAuth, sendUserInvitation } from "./password-auth.js";
import { createImpersonationToken, verifyImpersonationToken } from "./impersonation.js";
import { canaryDateKey, canaryLocalToIso, oneHourAfter } from "./podcast-scheduling.js";
import { handleHelpApi, loadHelpBootstrap } from "./help-assistant.js";
import { collaboratorCommissionsConfigured, collaboratorProfilesConfigured, handleCollaboratorProfileApi } from "./collaborator-profile.js";
import { handleAdminDeliverySummary } from "./admin-delivery-summary.js";

type RuntimeEnv = Env & {
  AI?: Ai;
  AI_MODEL?: string;
  AI_MONTHLY_BUDGET_MICRO_USD?: string;
  AUTH_SECRET?: string;
  DEMO_MODE?: string;
  DEMO_EMAIL?: string;
  DEMO_PASSWORD?: string;
  COLLABORATOR_ASSET_KEY?: string;
  COLLABORATOR_IDENTITY_ENABLED?: string;
  COLLABORATOR_PRIVACY_NOTICE_PATH?: string;
  COLLABORATOR_COMMISSION_KEY?: string;
};

type UserRow = {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  language?: "es" | "it" | "en";
  role: "super_admin" | "admin" | "sales_manager" | "sales" | "distributor";
  island: string | null;
  sales_manager_id?: string | null;
  sales_manager_name?: string | null;
  active: number;
  created_at?: string;
  totp_verified_at?: string | null;
};

type AuthenticatedUser = UserRow & {
  sessionActor: UserRow;
  impersonation: { startedAt: string; expiresAt: string } | null;
};

type ClientRow = {
  id: string;
  company_name: string;
  contact_name: string;
  email: string;
  phone: string | null;
  tax_id: string | null;
  fiscal_address: string | null;
  billing_email: string | null;
  legal_signer_name: string | null;
  legal_signer_role: string | null;
  island: string;
  stage: string;
  value_cents: number;
  owner_user_id: string;
  owner_name?: string;
  owner_sales_manager_id?: string | null;
  notes: string | null;
  version: number;
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
};

type ContractRow = {
  id: string;
  client_id: string;
  client_company?: string;
  quote_id: string | null;
  quote_number?: string | null;
  template_id: string | null;
  title: string;
  status: "draft" | "awaiting_signature" | "signed" | "cancelled";
  owner_user_id: string;
  owner_sales_manager_id?: string | null;
  island: string;
  signer_name: string | null;
  signer_email: string | null;
  draft_r2_key: string;
  signed_r2_key: string | null;
  evidence_r2_key: string | null;
  document_sha256: string;
  contract_data_json?: string | null;
  notes?: string | null;
  signed_document_sha256: string | null;
  signature_sha256: string | null;
  version: number;
  parent_contract_id: string | null;
  cancelled_reason: string | null;
  cancelled_at: string | null;
  signed_at: string | null;
  created_at: string;
  updated_at: string;
};

type DeliveryRow = {
  id: string;
  client_id: string;
  client_company?: string;
  distributor_user_id: string;
  distributor_name?: string;
  distribution_point_id: string | null;
  distribution_point_name?: string | null;
  distribution_point_address?: string | null;
  distribution_point_latitude_e6?: number | null;
  distribution_point_longitude_e6?: number | null;
  island: string;
  status: "assigned" | "in_progress" | "delivered" | "issue";
  quantity: number;
  unit: string;
  scheduled_for: string | null;
  delivery_contact_name: string;
  delivery_contact_email: string;
  delivery_contact_phone: string | null;
  delivery_address: string | null;
  notes: string | null;
  version: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

type ChallengeRow = {
  id: string;
  email: string;
  purpose: "login" | "contract_sign";
  subject_id: string | null;
  code_hash: string;
  expires_at: string;
  attempts: number;
  consumed_at: string | null;
};

type EmailOutboxRow = {
  id: string;
  recipient: string;
  subject: string;
  body_text: string;
  attachment_r2_key: string | null;
  attachment_filename: string | null;
  attempts: number;
};

type EmailChangeFlowRow = {
  id: string;
  user_id: string;
  data_json: string | null;
  expires_at: string;
  consumed_at: string | null;
  old_email: string;
};

type PriceListRow = {
  id: string;
  name: string;
  version: string;
  currency: string;
  tax_name: string;
  tax_rate_bps: number;
  prices_include_tax: number;
  valid_from: string | null;
  active: number;
  notes: string | null;
  updated_at: string;
};

type PriceItemRow = {
  id: string;
  price_list_id: string;
  code: string;
  category: string;
  item_type: "ad_space" | "article" | "service";
  pricing_model: "monthly" | "per_issue" | "one_time";
  giftable: number;
  name: string;
  dimensions: string;
  monthly_price_cents: number;
  included_services: string | null;
  active: number;
  sort_order: number;
  version: number;
  updated_at: string;
};

type QuoteRow = {
  id: string;
  quote_number: string;
  sequence: number;
  year: number;
  client_id: string;
  client_company?: string;
  price_list_id: string;
  status: "issued" | "converted";
  owner_user_id: string;
  owner_sales_manager_id?: string | null;
  island: string;
  customer_company: string;
  customer_contact: string;
  customer_email: string;
  currency: string;
  tax_name: string;
  tax_rate_bps: number;
  months: number;
  subtotal_cents: number;
  discount_campaign_id: string | null;
  discount_bps: number;
  discount_reason: string | null;
  discount_cents: number;
  net_cents: number;
  tax_cents: number;
  total_cents: number;
  customer_note: string | null;
  valid_until: string;
  pdf_r2_key: string;
  pdf_sha256: string;
  converted_contract_id: string | null;
  converted_at: string | null;
  created_by: string;
  created_at: string;
};

type DiscountCampaignRow = {
  id: string;
  title: string;
  message: string;
  discount_bps: number;
  starts_on: string;
  ends_on: string;
  active: number;
  created_by: string;
  created_at: string;
  deactivated_at: string | null;
  deactivated_by: string | null;
  usage_count?: number;
};

type PodcastAppointmentRow = {
  id: string;
  guest_name: string;
  topic: string;
  interviewer_user_id: string;
  interviewer_name?: string;
  starts_at: string;
  ends_at: string;
  notes: string | null;
  package_code: PodcastPackageCode;
  package_name: string;
  package_price_cents: number;
  marcolifestyle_add_on: number;
  marcolifestyle_price_cents: number;
  subtotal_cents: number;
  tax_name: string;
  tax_rate_bps: number;
  tax_cents: number;
  total_cents: number;
  status: "scheduled" | "cancelled";
  version: number;
  created_by: string;
  created_at: string;
  updated_at: string;
};

type PodcastPackageCode = "one_minute_free" | "three_to_five_minutes";
const PODCAST_PACKAGES: Record<PodcastPackageCode, { name: string; priceCents: number }> = {
  one_minute_free: { name: "1 minuto · 1 telecamera", priceCents: 0 },
  three_to_five_minutes: { name: "3–5 minuti · 3 telecamere + montaggio", priceCents: 49_900 },
};
const MARCOLIFESTYLE_PRICE_CENTS = 50_000;

const SESSION_COOKIE = "vlc_session";
const IMPERSONATION_COOKIE = "vlc_impersonation";
const IMPERSONATION_SECONDS = 60 * 60;
const MAX_JSON_BYTES = 512_000;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_CONTRACT_BYTES = 2_750_000;
const MAX_SIGNATURE_BYTES = 450_000;
const OTP_TTL_MINUTES = 10;
const textEncoder = new TextEncoder();

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function handleCrmApi(
  request: Request,
  env: RuntimeEnv,
  ctx: ExecutionContext,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/")) return null;

  try {
    if (request.method === "OPTIONS") return new Response(null, { status: 204 });
    verifySameOrigin(request, url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({
        ok: true,
        configured: {
          database: Boolean(env.DB),
          documents: Boolean(env.BUCKET),
          email: Boolean(env.EMAIL && env.EMAIL_FROM),
          admin: Boolean(env.ADMIN_EMAIL),
          authSecret: Boolean(env.AUTH_SECRET),
          ai: Boolean(env.AI),
          demo: isDemoEnabled(env),
        },
      });
    }

    if (url.pathname === "/api/auth/config" && request.method === "GET") {
      const demoEnabled = isDemoEnabled(env);
      return json({
        demoEnabled,
        demoEmail: demoEnabled ? normalizeEmail(env.DEMO_EMAIL) : null,
        passwordEnabled: Boolean(env.DB && env.AUTH_SECRET),
        contractOtpEnabled: Boolean(env.DB && env.EMAIL && env.AUTH_SECRET && env.EMAIL_FROM),
      });
    }

    if (url.pathname === "/api/public/leads" && request.method === "POST") {
      return await createPublicLandingLead(request, env);
    }
    if (url.pathname === "/api/public/sales-applications" && request.method === "POST") {
      return await createPublicSalesApplication(request, env);
    }

    if (url.pathname.startsWith("/api/auth/password/") || url.pathname.startsWith("/api/auth/totp/")) {
      await ensureBootstrapAdmin(env);
      const passwordResponse = await handlePasswordAuth(request, env);
      if (passwordResponse) {
        if (passwordResponse.ok) passwordResponse.headers.append("Set-Cookie", clearImpersonationCookie(request));
        return passwordResponse;
      }
    }

    if (url.pathname === "/api/auth/demo" && request.method === "POST") {
      return loginDemo(request, env);
    }

    if (url.pathname === "/api/auth/request" && request.method === "POST") {
      throw new ApiError(410, "password_login_required", "L’accesso al CRM ora usa email e password.");
    }
    if (url.pathname === "/api/auth/verify" && request.method === "POST") {
      throw new ApiError(410, "password_login_required", "L’accesso al CRM ora usa email e password.");
    }
    if (url.pathname === "/api/auth/logout" && request.method === "POST") {
      return logout(request, env);
    }

    if (url.pathname === "/api/profile/email/confirm" && request.method === "POST") {
      const confirmationResponse = await confirmProfileEmail(request, env);
      return confirmationResponse;
    }

    const vipResponse = await handleVipPublicApi(request, env, ctx);
    if (vipResponse) return vipResponse;

    const publicOperationsResponse = await handlePublicOperationsApi(request, env);
    if (publicOperationsResponse) return publicOperationsResponse;

    const user = await requireUser(request, env, ctx);

    if (url.pathname === "/api/admin/delivery-summary") {
      return await handleAdminDeliverySummary(request, env, user);
    }

    const collaboratorResponse = await handleCollaboratorProfileApi(request, env, user, (action, subjectId, details, afterMutation) => (
      prepareAudit(env, request, user, action, "collaborator_profile", subjectId, details, afterMutation)
    ));
    if (collaboratorResponse) return collaboratorResponse;

    const helpResponse = await handleHelpApi(request, env, user, (auditRequest, _actor, action, entityType, entityId, payload) => (
      appendAudit(env, auditRequest, user, action, entityType, entityId, payload)
    ));
    if (helpResponse) return helpResponse;

    if (url.pathname === "/api/admin/impersonation/start" && request.method === "POST") {
      return startImpersonation(request, user, env);
    }
    if (url.pathname === "/api/admin/impersonation/stop" && request.method === "POST") {
      return stopImpersonation(request, user, env);
    }
    if (url.pathname === "/api/bootstrap" && request.method === "GET") {
      return bootstrap(user, env);
    }
    const salesApplicationMatch = url.pathname.match(/^\/api\/sales-applications\/([^/]+)$/);
    if (salesApplicationMatch && request.method === "PATCH") {
      return updateSalesApplication(request, salesApplicationMatch[1], user, env);
    }
    if (url.pathname === "/api/profile" && request.method === "PATCH") {
      // Changing the login email while impersonating would let an operator take over the account.
      if (user.impersonation || user.id !== user.sessionActor.id) {
        throw new ApiError(403, "direct_session_required", "I dati dell’account si modificano solo accedendo con il proprio utente.");
      }
      const profileResponse = await updateProfile(request, user, env);
      return profileResponse;
    }
    if (url.pathname === "/api/clients" && request.method === "POST") {
      return createClient(request, user, env);
    }
    const clientMatch = url.pathname.match(/^\/api\/clients\/([^/]+)$/);
    if (clientMatch && request.method === "PATCH") {
      return updateClient(request, clientMatch[1], user, env);
    }
    const clientArchiveMatch = url.pathname.match(/^\/api\/clients\/([^/]+)\/archive$/);
    if (clientArchiveMatch && request.method === "PATCH") {
      return setClientArchived(request, clientArchiveMatch[1], user, env);
    }

    if (url.pathname === "/api/deliveries" && request.method === "POST") {
      return createDelivery(request, user, env);
    }
    const deliveryMatch = url.pathname.match(/^\/api\/deliveries\/([^/]+)$/);
    if (deliveryMatch && request.method === "PATCH") {
      return updateDelivery(request, deliveryMatch[1], user, env);
    }

    if (url.pathname === "/api/price-items" && request.method === "POST") {
      return createPriceItem(request, user, env);
    }
    const priceItemMatch = url.pathname.match(/^\/api\/price-items\/([^/]+)$/);
    if (priceItemMatch && request.method === "PATCH") {
      return updatePriceItem(request, priceItemMatch[1], user, env);
    }

    if (url.pathname === "/api/discount-campaigns" && request.method === "POST") {
      return createDiscountCampaign(request, user, env);
    }
    const discountCampaignMatch = url.pathname.match(/^\/api\/discount-campaigns\/([^/]+)$/);
    if (discountCampaignMatch && request.method === "PATCH") {
      return deactivateDiscountCampaign(request, discountCampaignMatch[1], user, env);
    }

    if (url.pathname === "/api/podcast-appointments" && request.method === "POST") {
      return createPodcastAppointment(request, user, env);
    }
    const podcastAppointmentMatch = url.pathname.match(/^\/api\/podcast-appointments\/([^/]+)$/);
    if (podcastAppointmentMatch && request.method === "PATCH") {
      return updatePodcastAppointment(request, podcastAppointmentMatch[1], user, env);
    }

    if (url.pathname === "/api/quotes" && request.method === "POST") {
      return createQuote(request, user, env, ctx);
    }
    const quoteDownload = url.pathname.match(/^\/api\/quotes\/([^/]+)\/download$/);
    if (quoteDownload && request.method === "GET") {
      return downloadQuote(quoteDownload[1], user, env);
    }
    const quoteConversion = url.pathname.match(/^\/api\/quotes\/([^/]+)\/convert$/);
    if (quoteConversion && request.method === "POST") {
      return convertQuoteToContract(request, quoteConversion[1], user, env, ctx);
    }

    if (url.pathname === "/api/users" && request.method === "POST") {
      return createUser(request, user, env);
    }
    const userMatch = url.pathname.match(/^\/api\/users\/([^/]+)$/);
    if (userMatch && request.method === "PATCH") {
      return updateUser(request, userMatch[1], user, env);
    }
    const retryEmailMatch = url.pathname.match(/^\/api\/email-outbox\/([^/]+)\/retry$/);
    if (retryEmailMatch && request.method === "POST") {
      return retryOutboxMessage(request, retryEmailMatch[1], user, env, ctx);
    }
    if (url.pathname === "/api/templates" && request.method === "POST") {
      return uploadTemplate(request, user, env, ctx);
    }
    const templateDownload = url.pathname.match(/^\/api\/templates\/([^/]+)\/download$/);
    if (templateDownload && request.method === "GET") {
      return downloadTemplate(templateDownload[1], user, env);
    }

    if (url.pathname === "/api/contracts" && request.method === "POST") {
      return createContract(request, user, env, ctx);
    }
    const contractDownload = url.pathname.match(/^\/api\/contracts\/([^/]+)\/download$/);
    if (contractDownload && request.method === "GET") {
      return downloadContract(contractDownload[1], user, env);
    }
    const evidenceDownload = url.pathname.match(/^\/api\/contracts\/([^/]+)\/evidence$/);
    if (evidenceDownload && request.method === "GET") {
      return downloadEvidence(evidenceDownload[1], user, env);
    }
    const requestSignature = url.pathname.match(/^\/api\/contracts\/([^/]+)\/request-signature$/);
    if (requestSignature && request.method === "POST") {
      return requestContractSignature(request, requestSignature[1], user, env);
    }
    const completeSignature = url.pathname.match(/^\/api\/contracts\/([^/]+)\/complete-signature$/);
    if (completeSignature && request.method === "POST") {
      return completeContractSignature(request, completeSignature[1], user, env, ctx);
    }
    const supersedeContract = url.pathname.match(/^\/api\/contracts\/([^/]+)\/supersede$/);
    if (supersedeContract && request.method === "POST") {
      return supersedeSignedContract(request, supersedeContract[1], user, env, ctx);
    }
    const contractNotes = url.pathname.match(/^\/api\/contracts\/([^/]+)\/notes$/);
    if (contractNotes && request.method === "PATCH") {
      return updateContractNotes(request, contractNotes[1], user, env);
    }
    const contractUpdateData = url.pathname.match(/^\/api\/contracts\/([^/]+)\/update-data$/);
    if (contractUpdateData && request.method === "POST") {
      return updateContractData(request, contractUpdateData[1], user, env, ctx);
    }
    const contractDelete = url.pathname.match(/^\/api\/contracts\/([^/]+)$/);
    if (contractDelete && request.method === "DELETE") {
      return deleteDraftContract(request, contractDelete[1], user, env, ctx);
    }

    const operationsResponse = await handleOperationsApi(request, env, user);
    if (operationsResponse) return operationsResponse;

    throw new ApiError(404, "not_found", "Risorsa non trovata.");
  } catch (error) {
    if (error instanceof ApiError) return apiError(error);
    const requestId = request.headers.get("cf-ray") ?? crypto.randomUUID();
    console.error(JSON.stringify({ level: "error", event: "api_failure", requestId, error: error instanceof Error ? error.message : "unknown" }));
    return apiError(new ApiError(500, "internal_error", `Errore interno. Riferimento: ${requestId}`));
  }
}

async function loginDemo(request: Request, env: RuntimeEnv): Promise<Response> {
  if (!isDemoEnabled(env)) throw new ApiError(404, "not_found", "Risorsa non trovata.");
  const body = await readJson<{ email?: string; password?: string }>(request);
  const email = normalizeEmail(body.email);
  const password = String(body.password ?? "");
  const configuredEmail = normalizeEmail(env.DEMO_EMAIL);
  const configuredPassword = String(env.DEMO_PASSWORD ?? "");
  if (password.length > 256) throw new ApiError(401, "invalid_credentials", "Credenziali di prova non valide.");

  const [emailMatches, passwordMatches] = await Promise.all([
    timingSafeEqualText(email, configuredEmail),
    timingSafeEqualText(password, configuredPassword),
  ]);
  if (!emailMatches || !passwordMatches) {
    throw new ApiError(401, "invalid_credentials", "Credenziali di prova non valide.");
  }

  const user = await ensureDemoAccount(env);
  const token = randomToken(32);
  const sessionId = await sha256(token);
  const now = new Date();
  const hours = clampNumber(Number(env.SESSION_HOURS || "4"), 1, 12);
  const expiresAt = new Date(now.getTime() + hours * 60 * 60 * 1000).toISOString();
  await env.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)")
    .bind(sessionId, user.id, expiresAt, now.toISOString(), now.toISOString()).run();
  await appendAudit(env, request, user, "auth.demo_login", "user", user.id, { email: user.email, demo: true });

  const response = json({ user: publicUser(user), demoMode: true });
  response.headers.append("Set-Cookie", sessionCookie(token, request, hours * 60 * 60));
  response.headers.append("Set-Cookie", clearImpersonationCookie(request));
  return response;
}

async function logout(request: Request, env: RuntimeEnv): Promise<Response> {
  const token = cookieValue(request, SESSION_COOKIE);
  if (token) {
    const sessionId = await sha256(token);
    await env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sessionId).run();
  }
  const response = json({ ok: true });
  response.headers.append("Set-Cookie", clearSessionCookie(request));
  response.headers.append("Set-Cookie", clearImpersonationCookie(request));
  return response;
}

async function startImpersonation(request: Request, user: AuthenticatedUser, env: RuntimeEnv): Promise<Response> {
  const actor = user.sessionActor;
  if (!canImpersonateUsers(actor)) throw new ApiError(403, "impersonation_not_allowed", "Solo Super Admin e Admin possono usare le viste operative.");
  if (!env.AUTH_SECRET) throw new ApiError(503, "auth_not_configured", "La chiave di autenticazione non è configurata.");

  const body = await readJson<{ userId?: string }>(request);
  const targetId = cleanText(body.userId, 128);
  const target = targetId ? await env.DB.prepare(
    "SELECT id, email, name, phone, language, role, island, sales_manager_id, active FROM users WHERE id = ? AND active = 1 LIMIT 1",
  ).bind(targetId).first<UserRow>() : null;
  if (!target || !["sales", "distributor"].includes(target.role)) {
    throw new ApiError(404, "impersonation_target_not_found", "Seleziona un Sales o Distributore attivo.");
  }

  const startedAt = Math.floor(Date.now() / 1000);
  const expiresAt = startedAt + IMPERSONATION_SECONDS;
  const token = await createImpersonationToken(env.AUTH_SECRET, {
    version: 1,
    actorId: actor.id,
    targetId: target.id,
    startedAt,
    expiresAt,
  });
  await appendAudit(env, request, actor, "impersonation.started", "user", target.id, {
    effectiveUserId: target.id,
    effectiveUserName: target.name,
    effectiveRole: target.role,
    expiresAt: new Date(expiresAt * 1000).toISOString(),
  });

  const response = json({
    ok: true,
    user: publicUser(target),
    expiresAt: new Date(expiresAt * 1000).toISOString(),
  });
  response.headers.append("Set-Cookie", impersonationCookie(token, request, 12 * 60 * 60));
  return response;
}

async function stopImpersonation(request: Request, user: AuthenticatedUser, env: RuntimeEnv): Promise<Response> {
  const actor = user.sessionActor;
  if (!canImpersonateUsers(actor)) throw new ApiError(403, "impersonation_not_allowed", "Solo Super Admin e Admin possono terminare la vista operativa.");
  if (user.impersonation) {
    await appendAudit(env, request, user, "impersonation.stopped", "user", user.id, {
      effectiveUserId: user.id,
      effectiveUserName: user.name,
      effectiveRole: user.role,
    });
  }
  const response = json({ ok: true, user: publicUser(actor) });
  response.headers.append("Set-Cookie", clearImpersonationCookie(request));
  return response;
}

async function updateProfile(request: Request, user: UserRow, env: RuntimeEnv): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(request);
  const name = body.name === undefined ? user.name : cleanText(body.name, 120);
  const phone = body.phone === undefined ? user.phone : normalizePhone(body.phone);
  const requestedEmail = body.email === undefined ? user.email : normalizeEmail(body.email);
  const language = body.language === undefined ? (user.language ?? "es") : normalizeUiLanguage(body.language);
  if (!name || !isEmail(requestedEmail)) throw new ApiError(400, "invalid_profile", "Nome ed email devono essere validi.");

  const emailChanged = requestedEmail !== user.email;
  let verificationSent = false;
  if (emailChanged) {
    if (!env.AUTH_SECRET || !env.EMAIL || !env.EMAIL_FROM) {
      throw new ApiError(503, "email_not_configured", "La verifica del nuovo indirizzo email non è configurata.");
    }
    const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1")
      .bind(requestedEmail, user.id).first();
    if (existing) throw new ApiError(409, "email_exists", "Esiste già un utente con questa email.");

    const token = randomToken(32);
    const tokenHash = await sha256(token);
    const flowId = crypto.randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 60_000).toISOString();
    await env.DB.batch([
      env.DB.prepare("UPDATE auth_flow_tokens SET consumed_at = ? WHERE user_id = ? AND purpose = 'email_change' AND consumed_at IS NULL")
        .bind(now.toISOString(), user.id),
      env.DB.prepare("INSERT INTO auth_flow_tokens (id, token_hash, user_id, purpose, data_json, expires_at, consumed_at, created_at) VALUES (?, ?, ?, 'email_change', ?, ?, NULL, ?)")
        .bind(flowId, tokenHash, user.id, JSON.stringify({ newEmail: requestedEmail, language }), expiresAt, now.toISOString()),
    ]);
    const verificationUrl = new URL("/login", request.url);
    verificationUrl.searchParams.set("email-change", token);
    const verificationMessage = profileVerificationEmail(language, verificationUrl.toString());
    try {
      await env.EMAIL.send({
        from: { name: "CRMVLC", email: env.EMAIL_FROM },
        to: requestedEmail,
        subject: verificationMessage.subject,
        text: verificationMessage.text,
        html: verificationMessage.html,
      });
      verificationSent = true;
    } catch (error) {
      await env.DB.prepare("DELETE FROM auth_flow_tokens WHERE id = ?").bind(flowId).run();
      console.error(JSON.stringify({ level: "error", event: "profile_email_verification_failed", userId: user.id, error: error instanceof Error ? error.message : "unknown" }));
      throw new ApiError(503, "email_delivery_failed", "Non è stato possibile inviare la verifica al nuovo indirizzo.");
    }
  }

  const now = new Date().toISOString();
  await env.DB.prepare("UPDATE users SET name = ?, phone = ?, language = ?, updated_at = ? WHERE id = ?")
    .bind(name, phone, language, now, user.id).run();
  await appendAudit(env, request, user, "user.profile_updated", "user", user.id, {
    nameChanged: name !== user.name,
    phoneChanged: phone !== user.phone,
    languageChanged: language !== (user.language ?? "es"),
    emailChangeRequested: emailChanged,
  });
  if (emailChanged) {
    await appendAudit(env, request, user, "user.email_change_requested", "user", user.id, { newEmail: requestedEmail });
  }
  return json({
    user: publicUser({ ...user, name, phone, language }),
    verificationSent,
    message: verificationSent
      ? localizedUi(language, { es: "Perfil actualizado. Abre el enlace enviado a la nueva dirección para confirmar el email.", it: "Profilo aggiornato. Apri il collegamento inviato al nuovo indirizzo per confermare l’email.", en: "Profile updated. Open the link sent to the new address to confirm the email." })
      : localizedUi(language, { es: "Perfil actualizado.", it: "Profilo aggiornato.", en: "Profile updated." }),
  });
}

async function confirmProfileEmail(request: Request, env: RuntimeEnv): Promise<Response> {
  const body = await readJson<{ token?: string }>(request);
  const token = String(body.token ?? "");
  if (token.length < 32 || token.length > 200) throw new ApiError(400, "invalid_email_change", "Collegamento di verifica non valido o scaduto.");
  const tokenHash = await sha256(token);
  const flow = await env.DB.prepare(
    "SELECT f.id, f.user_id, f.data_json, f.expires_at, f.consumed_at, u.email AS old_email FROM auth_flow_tokens f JOIN users u ON u.id = f.user_id WHERE f.token_hash = ? AND f.purpose = 'email_change' LIMIT 1",
  ).bind(tokenHash).first<EmailChangeFlowRow>();
  if (!flow || flow.consumed_at || Date.parse(flow.expires_at) <= Date.now()) {
    throw new ApiError(400, "invalid_email_change", "Collegamento di verifica non valido o scaduto.");
  }

  let newEmail = "";
  let language: "es" | "it" | "en" = "es";
  try {
    const data = JSON.parse(flow.data_json ?? "{}") as { newEmail?: string; language?: string };
    newEmail = normalizeEmail(data.newEmail);
    language = normalizeUiLanguage(data.language);
  } catch {
    throw new ApiError(400, "invalid_email_change", "Collegamento di verifica non valido o scaduto.");
  }
  if (!isEmail(newEmail)) throw new ApiError(400, "invalid_email_change", "Collegamento di verifica non valido o scaduto.");
  const duplicate = await env.DB.prepare("SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1").bind(newEmail, flow.user_id).first();
  if (duplicate) throw new ApiError(409, "email_exists", "Questo indirizzo email è già utilizzato.");

  const now = new Date().toISOString();
  try {
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE users SET email = ?, updated_at = ? WHERE id = ? AND email = ?")
        .bind(newEmail, now, flow.user_id, flow.old_email),
      env.DB.prepare("UPDATE auth_flow_tokens SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL")
        .bind(now, flow.id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(flow.user_id),
    ]);
    if (Number(results[0].meta.changes ?? 0) !== 1 || Number(results[1].meta.changes ?? 0) !== 1) {
      throw new ApiError(409, "email_change_conflict", "Il profilo è cambiato. Richiedi nuovamente la modifica email.");
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (String(error).includes("UNIQUE")) throw new ApiError(409, "email_exists", "Questo indirizzo email è già utilizzato.");
    throw error;
  }
  await appendAudit(env, request, flow.user_id, "user.email_changed", "user", flow.user_id, { oldEmail: flow.old_email, newEmail });

  if (env.EMAIL && env.EMAIL_FROM && flow.old_email !== newEmail) {
    try {
      const notice = profileSecurityNotice(language, newEmail);
      await env.EMAIL.send({
        from: { name: "CRMVLC", email: env.EMAIL_FROM },
        to: flow.old_email,
        subject: notice.subject,
        text: notice.text,
      });
    } catch (error) {
      console.error(JSON.stringify({ level: "error", event: "profile_email_security_notice_failed", userId: flow.user_id, error: error instanceof Error ? error.message : "unknown" }));
    }
  }
  const response = json({ message: localizedUi(language, { es: "Email confirmado. Vuelve a acceder con la nueva dirección.", it: "Email confermata. Accedi nuovamente con il nuovo indirizzo.", en: "Email confirmed. Sign in again with the new address." }) });
  response.headers.append("Set-Cookie", clearSessionCookie(request));
  response.headers.append("Set-Cookie", clearImpersonationCookie(request));
  return response;
}

async function createPublicLandingLead(request: Request, env: RuntimeEnv): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(request);
  if (cleanText(body.website, 200)) return json({ accepted: true }, 202);

  const company = cleanText(body.company, 120);
  const contact = cleanText(body.contact, 120);
  const phone = normalizePhone(body.phone);
  const email = normalizeEmail(body.email);
  const city = cleanText(body.city, 100);
  const island = cleanText(body.island, 40);
  const service = cleanText(body.service, 20);
  const locale = normalizeUiLanguage(body.locale);
  const notes = cleanText(body.notes, 1000);

  if (!company || !contact || !phone || !isEmail(email) || !city) {
    throw new ApiError(400, "required_fields", "Completa azienda, referente, telefono, email e città.");
  }
  if (!isIsland(island)) throw new ApiError(400, "invalid_island", "Seleziona una delle cinque isole.");
  if (!(["magazine", "podcast", "both"] as string[]).includes(service)) {
    throw new ApiError(400, "invalid_service", "Seleziona il servizio richiesto.");
  }
  if (body.consent !== true) throw new ApiError(400, "consent_required", "Il consenso privacy è obbligatorio.");

  await consumePublicLeadRateLimit(request, env);

  const now = new Date();
  const nowIso = now.toISOString();
  const duplicateSince = new Date(now.getTime() - 10 * 60_000).toISOString();
  const duplicate = await env.DB.prepare(
    "SELECT id FROM landing_leads WHERE email = ? AND phone = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1",
  ).bind(email, phone, duplicateSince).first<{ id: string }>();
  if (duplicate) return json({ accepted: true, leadId: duplicate.id, duplicate: true }, 202);

  const manager = await env.DB.prepare(
    `SELECT u.id, u.name
     FROM users u
     LEFT JOIN landing_leads l ON l.assigned_manager_id = u.id
     WHERE u.role = 'sales_manager' AND u.active = 1 AND u.island = ?
     GROUP BY u.id, u.name, u.created_at
     ORDER BY COUNT(l.id) ASC, MAX(l.created_at) ASC, u.created_at ASC, u.id ASC
     LIMIT 1`,
  ).bind(island).first<{ id: string; name: string }>();

  const fallbackOwner = manager ? null : await env.DB.prepare(
    "SELECT id, name FROM users WHERE active = 1 AND role IN ('admin', 'super_admin') ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, created_at ASC, id ASC LIMIT 1",
  ).first<{ id: string; name: string }>();
  const owner = manager ?? fallbackOwner;

  const leadId = crypto.randomUUID();
  const clientId = owner ? crypto.randomUUID() : null;
  const status = manager ? "assigned" : "pending_manager";
  const auditPayload = {
    company,
    island,
    service,
    status,
    assignedManagerId: manager?.id ?? null,
    fallbackOwnerId: manager ? null : fallbackOwner?.id ?? null,
    clientId,
  };
  const auditPayloadJson = stableJson(auditPayload);
  const rawIp = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const ipHash = rawIp ? await sha256(`${env.AUTH_SECRET ?? "crmvlc"}:landing:${rawIp}`) : null;
  const auditId = crypto.randomUUID();

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO landing_leads (
        id, company, contact, phone, email, city, island, service, notes, locale,
        source, status, assigned_manager_id, client_id, consent_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'crmvlc_landing', ?, ?, ?, ?, ?)`,
    ).bind(leadId, company, contact, phone, email, city, island, service, notes, locale, status, manager?.id ?? null, clientId, nowIso, nowIso),
    env.DB.prepare(
      "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload_json, payload_sha256, ip_hash, user_agent, created_at) VALUES (?, NULL, 'landing_lead.created', 'landing_lead', ?, ?, ?, ?, ?, ?)",
    ).bind(auditId, leadId, auditPayloadJson, await sha256(auditPayloadJson), ipHash, cleanOptionalText(request.headers.get("user-agent"), 300), nowIso),
  ];

  if (owner && clientId) {
    const crmNotes = [`Lead landing · ${service} · ${city}`, notes].filter(Boolean).join("\n");
    statements.splice(1, 0, env.DB.prepare(
      "INSERT INTO clients (id, company_name, contact_name, email, phone, island, stage, value_cents, owner_user_id, notes, version, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'lead', 0, ?, ?, 1, ?, ?, ?)",
    ).bind(clientId, company, contact, email, phone, island, owner.id, crmNotes, owner.id, nowIso, nowIso));
  }

  await env.DB.batch(statements);
  return json({ accepted: true, leadId, routedTo: island, managerAssigned: Boolean(manager) }, 201);
}

async function consumePublicLeadRateLimit(request: Request, env: RuntimeEnv): Promise<void> {
  const rawIp = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const key = await sha256(`${env.AUTH_SECRET ?? "crmvlc"}:landing-rate:${rawIp}`);
  const now = new Date();
  const row = await env.DB.prepare(
    "SELECT attempts, window_started_at, blocked_until FROM auth_rate_limits WHERE key = ? LIMIT 1",
  ).bind(key).first<{ attempts: number; window_started_at: string; blocked_until: string | null }>();
  if (row?.blocked_until && Date.parse(row.blocked_until) > now.getTime()) {
    throw new ApiError(429, "too_many_requests", "Troppe richieste. Riprova più tardi.");
  }

  const reset = !row || now.getTime() - Date.parse(row.window_started_at) >= 60 * 60_000;
  const attempts = reset ? 1 : row.attempts + 1;
  const blockedUntil = attempts > 10 ? new Date(now.getTime() + 60 * 60_000).toISOString() : null;
  await env.DB.prepare(
    "INSERT INTO auth_rate_limits (key, attempts, window_started_at, blocked_until) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET attempts = excluded.attempts, window_started_at = excluded.window_started_at, blocked_until = excluded.blocked_until",
  ).bind(key, attempts, reset ? now.toISOString() : row!.window_started_at, blockedUntil).run();
  if (blockedUntil) throw new ApiError(429, "too_many_requests", "Troppe richieste. Riprova più tardi.");
}

async function createPublicSalesApplication(request: Request, env: RuntimeEnv): Promise<Response> {
  const body = await readJson<Record<string, unknown>>(request);
  if (cleanText(body.website, 200)) return json({ accepted: true }, 202);

  const name = cleanText(body.name, 120);
  const email = normalizeEmail(body.email);
  const phone = normalizePhone(body.phone);
  const city = cleanText(body.city, 100);
  const island = cleanText(body.island, 40);
  const languages = cleanText(body.languages, 180);
  const availability = cleanText(body.availability, 40);
  const presentation = cleanText(body.presentation, 1500);
  const locale = normalizeUiLanguage(body.locale);

  if (!name || !isEmail(email) || !phone || !city || !languages || !availability || presentation.length < 40) {
    throw new ApiError(400, "required_fields", "Completa tutti i campi e inserisci una breve presentazione di almeno 40 caratteri.");
  }
  if (!isIsland(island)) throw new ApiError(400, "invalid_island", "Seleziona una delle cinque isole.");
  if (!( ["immediate", "two_weeks", "one_month"] as string[]).includes(availability)) {
    throw new ApiError(400, "invalid_availability", "Seleziona una disponibilità valida.");
  }
  if (body.consent !== true) throw new ApiError(400, "consent_required", "Il consenso privacy è obbligatorio.");

  await consumePublicApplicationRateLimit(request, env);
  const now = new Date();
  const nowIso = now.toISOString();
  const duplicateSince = new Date(now.getTime() - 24 * 60 * 60_000).toISOString();
  const duplicate = await env.DB.prepare(
    "SELECT id FROM sales_applications WHERE email = ? AND phone = ? AND created_at >= ? ORDER BY created_at DESC LIMIT 1",
  ).bind(email, phone, duplicateSince).first<{ id: string }>();
  if (duplicate) return json({ accepted: true, applicationId: duplicate.id, duplicate: true }, 202);

  const applicationId = crypto.randomUUID();
  const auditPayload = { name, email, island, city, collaborationType: "commission", status: "new" };
  const payloadJson = stableJson(auditPayload);
  const rawIp = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const ipHash = rawIp ? await sha256(`${env.AUTH_SECRET ?? "crmvlc"}:careers:${rawIp}`) : null;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO sales_applications (
        id, name, email, phone, city, island, languages, availability, presentation,
        collaboration_type, locale, status, admin_notes, consent_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'commission', ?, 'new', '', ?, ?, ?)`,
    ).bind(applicationId, name, email, phone, city, island, languages, availability, presentation, locale, nowIso, nowIso, nowIso),
    env.DB.prepare(
      "INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload_json, payload_sha256, ip_hash, user_agent, created_at) VALUES (?, NULL, 'sales_application.created', 'sales_application', ?, ?, ?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), applicationId, payloadJson, await sha256(payloadJson), ipHash, cleanOptionalText(request.headers.get("user-agent"), 300), nowIso),
  ]);
  return json({ accepted: true, applicationId }, 201);
}

async function consumePublicApplicationRateLimit(request: Request, env: RuntimeEnv): Promise<void> {
  const rawIp = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const key = await sha256(`${env.AUTH_SECRET ?? "crmvlc"}:careers-rate:${rawIp}`);
  const now = new Date();
  const row = await env.DB.prepare("SELECT attempts, window_started_at, blocked_until FROM auth_rate_limits WHERE key = ? LIMIT 1")
    .bind(key).first<{ attempts: number; window_started_at: string; blocked_until: string | null }>();
  if (row?.blocked_until && Date.parse(row.blocked_until) > now.getTime()) throw new ApiError(429, "too_many_requests", "Troppe richieste. Riprova più tardi.");
  const reset = !row || now.getTime() - Date.parse(row.window_started_at) >= 60 * 60_000;
  const attempts = reset ? 1 : row.attempts + 1;
  const blockedUntil = attempts > 5 ? new Date(now.getTime() + 60 * 60_000).toISOString() : null;
  await env.DB.prepare(
    "INSERT INTO auth_rate_limits (key, attempts, window_started_at, blocked_until) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET attempts = excluded.attempts, window_started_at = excluded.window_started_at, blocked_until = excluded.blocked_until",
  ).bind(key, attempts, reset ? now.toISOString() : row!.window_started_at, blockedUntil).run();
  if (blockedUntil) throw new ApiError(429, "too_many_requests", "Troppe richieste. Riprova più tardi.");
}

async function bootstrap(user: AuthenticatedUser, env: RuntimeEnv): Promise<Response> {
  const scope = recordScope(user);
  const clients = user.role === "distributor"
    ? (await env.DB.prepare(
      "SELECT DISTINCT c.id, c.company_name, c.contact_name, c.email, c.phone, c.island, 'lead' AS stage, 0 AS value_cents, c.owner_user_id, '' AS notes, c.version, c.created_by, c.created_at, c.updated_at, u.name AS owner_name, u.sales_manager_id AS owner_sales_manager_id FROM clients c JOIN users u ON u.id = c.owner_user_id JOIN deliveries d ON d.client_id = c.id WHERE c.archived_at IS NULL AND d.distributor_user_id = ? ORDER BY c.updated_at DESC LIMIT 250",
    ).bind(user.id).all<ClientRow>()).results
    : (await env.DB.prepare(
      `SELECT c.*, u.name AS owner_name, u.sales_manager_id AS owner_sales_manager_id FROM clients c JOIN users u ON u.id = c.owner_user_id WHERE c.archived_at IS NULL${scope.sql.replaceAll("island", "c.island").replaceAll("owner_user_id", "c.owner_user_id")} ORDER BY c.updated_at DESC LIMIT 250`,
    ).bind(...scope.values).all<ClientRow>()).results;
  const contracts = user.role === "distributor"
    ? []
    : (await env.DB.prepare(
      `SELECT ct.*, c.company_name AS client_company, q.quote_number, ou.sales_manager_id AS owner_sales_manager_id FROM contracts ct JOIN clients c ON c.id = ct.client_id JOIN users ou ON ou.id = ct.owner_user_id LEFT JOIN quotes q ON q.id = ct.quote_id WHERE 1 = 1${scope.sql.replaceAll("island", "ct.island").replaceAll("owner_user_id", "ct.owner_user_id")} ORDER BY ct.updated_at DESC LIMIT 250`,
    ).bind(...scope.values).all<ContractRow>()).results;
  const quotes = user.role === "distributor"
    ? []
    : (await env.DB.prepare(
      `SELECT q.*, c.company_name AS client_company, ou.sales_manager_id AS owner_sales_manager_id FROM quotes q JOIN clients c ON c.id = q.client_id JOIN users ou ON ou.id = q.owner_user_id WHERE 1 = 1${scope.sql.replaceAll("island", "q.island").replaceAll("owner_user_id", "q.owner_user_id")} ORDER BY q.created_at DESC LIMIT 250`,
    ).bind(...scope.values).all<QuoteRow>()).results;
  const templates = user.role === "distributor"
    ? []
    : (await env.DB.prepare(
      "SELECT id, name, version, mime_type, original_filename, active, created_at FROM contract_templates WHERE active = 1 ORDER BY created_at DESC",
    ).all()).results;
  const deliveryFilter = deliveryScope(user);
  const deliveries = (await env.DB.prepare(
    `SELECT d.*, EXISTS (SELECT 1 FROM photo_audits a WHERE a.delivery_id = d.id) AS has_delivery_photo, c.company_name AS client_company, u.name AS distributor_name, p.name AS distribution_point_name, p.address AS distribution_point_address, p.latitude_e6 AS distribution_point_latitude_e6, p.longitude_e6 AS distribution_point_longitude_e6 FROM deliveries d LEFT JOIN clients c ON c.id = d.client_id JOIN users u ON u.id = d.distributor_user_id LEFT JOIN distribution_points p ON p.id = d.distribution_point_id WHERE 1 = 1${deliveryFilter.sql} ORDER BY CASE d.status WHEN 'issue' THEN 0 WHEN 'assigned' THEN 1 WHEN 'in_progress' THEN 2 ELSE 3 END, d.updated_at DESC LIMIT 250`,
  ).bind(...deliveryFilter.values).all<DeliveryRow>()).results;

  const distributionPoints = user.role === "distributor"
    ? (await env.DB.prepare(
      "SELECT DISTINCT p.id, p.client_id, p.name, p.island, p.address, p.latitude_e6, p.longitude_e6, p.capacity, p.stock FROM distribution_points p JOIN deliveries d ON d.distribution_point_id = p.id WHERE p.public_visible = 1 AND d.distributor_user_id = ? ORDER BY p.name LIMIT 500",
    ).bind(user.id).all()).results
    : (await env.DB.prepare(
      `SELECT p.id, p.client_id, p.name, p.island, p.address, p.latitude_e6, p.longitude_e6, p.capacity, p.stock FROM distribution_points p WHERE p.public_visible = 1${isGlobalOperator(user) ? "" : " AND p.island = ?"} ORDER BY p.island, p.name LIMIT 500`,
    ).bind(...(isGlobalOperator(user) ? [] : [String(user.island ?? "")])).all()).results;

  let priceList: PriceListRow | null = null;
  let priceItems: PriceItemRow[] = [];
  let archivedPriceItems: PriceItemRow[] = [];
  if (canReadPriceList(user)) {
    priceList = await env.DB.prepare(
      "SELECT id, name, version, currency, tax_name, tax_rate_bps, prices_include_tax, valid_from, active, notes, updated_at FROM price_lists WHERE active = 1 ORDER BY updated_at DESC LIMIT 1",
    ).first<PriceListRow>();
    if (priceList) {
      priceItems = (await env.DB.prepare(
        "SELECT id, price_list_id, code, category, item_type, pricing_model, giftable, name, dimensions, monthly_price_cents, included_services, active, sort_order, version, updated_at FROM price_items WHERE price_list_id = ? AND active = 1 ORDER BY sort_order, name",
      ).bind(priceList.id).all<PriceItemRow>()).results;
      if (canManageCatalog(user)) {
        archivedPriceItems = (await env.DB.prepare(
          "SELECT id, price_list_id, code, category, item_type, pricing_model, giftable, name, dimensions, monthly_price_cents, included_services, active, sort_order, version, updated_at FROM price_items WHERE price_list_id = ? AND active = 0 ORDER BY sort_order, name",
        ).bind(priceList.id).all<PriceItemRow>()).results;
      }
    }
  }

  let discountCampaigns: DiscountCampaignRow[] = [];
  if (canManageDiscountCampaigns(user)) {
    discountCampaigns = (await env.DB.prepare(
      "SELECT dc.*, (SELECT COUNT(*) FROM quotes q WHERE q.discount_campaign_id = dc.id) AS usage_count FROM discount_campaigns dc ORDER BY dc.created_at DESC LIMIT 250",
    ).all<DiscountCampaignRow>()).results;
  } else if (canUseDiscountCampaign(user)) {
    const today = canaryDateKey();
    discountCampaigns = (await env.DB.prepare(
      "SELECT dc.*, (SELECT COUNT(*) FROM quotes q WHERE q.discount_campaign_id = dc.id) AS usage_count FROM discount_campaigns dc WHERE dc.active = 1 AND dc.starts_on <= ? AND dc.ends_on >= ? ORDER BY dc.created_at DESC LIMIT 50",
    ).bind(today, today).all<DiscountCampaignRow>()).results;
  }

  let podcastAppointments: PodcastAppointmentRow[] = [];
  let podcastInterviewers: Record<string, unknown>[] = [];
  if (canReadPodcastCalendar(user)) {
    const globalPodcastAccess = isGlobalOperator(user);
    podcastAppointments = (await env.DB.prepare(
      `SELECT p.*, u.name AS interviewer_name FROM podcast_appointments p JOIN users u ON u.id = p.interviewer_user_id${globalPodcastAccess ? "" : " WHERE u.island = ?"} ORDER BY p.starts_at DESC LIMIT 500`,
    ).bind(...(globalPodcastAccess ? [] : [String(user.island ?? "")])).all<PodcastAppointmentRow>()).results;
    if (canManagePodcastCalendar(user)) {
      podcastInterviewers = (await env.DB.prepare(
        "SELECT id, email, name, phone, language, role, island, active FROM users WHERE active = 1 AND role <> 'distributor' ORDER BY name",
      ).all()).results;
    }
  }

  let users: Record<string, unknown>[] = [];
  let audit: Record<string, unknown>[] = [];
  let emailOutbox: Record<string, unknown>[] = [];
  let salesApplications: Record<string, unknown>[] = [];
  if (user.role === "super_admin" || user.role === "admin") {
    users = (await env.DB.prepare("SELECT u.id, u.email, u.name, u.phone, u.language, u.role, u.island, u.sales_manager_id, u.active, u.created_at, m.name AS sales_manager_name FROM users u LEFT JOIN users m ON m.id = u.sales_manager_id ORDER BY u.role, u.name").all()).results;
    salesApplications = (await env.DB.prepare("SELECT a.*, u.name AS reviewed_by_name FROM sales_applications a LEFT JOIN users u ON u.id = a.reviewed_by ORDER BY CASE a.status WHEN 'new' THEN 0 WHEN 'contacted' THEN 1 WHEN 'interview' THEN 2 WHEN 'approved' THEN 3 ELSE 4 END, a.created_at DESC LIMIT 500").all()).results;
  }
  if (user.role === "super_admin") {
    audit = (await env.DB.prepare("SELECT a.id, a.action, a.entity_type, a.entity_id, a.payload_json, a.created_at, u.name AS actor_name FROM audit_events a LEFT JOIN users u ON u.id = a.actor_user_id ORDER BY a.created_at DESC LIMIT 80").all()).results;
    emailOutbox = (await env.DB.prepare("SELECT id, recipient, subject, status, attempts, next_attempt_at, last_error, created_at, sent_at FROM email_outbox WHERE status <> 'sent' ORDER BY created_at DESC LIMIT 50").all()).results;
  } else if (user.role === "sales_manager") {
    users = (await env.DB.prepare("SELECT u.id, u.email, u.name, u.phone, u.language, u.role, u.island, u.sales_manager_id, u.active, u.created_at, m.name AS sales_manager_name FROM users u LEFT JOIN users m ON m.id = u.sales_manager_id WHERE u.active = 1 AND ((u.role = 'sales' AND u.sales_manager_id = ?) OR (u.role = 'distributor' AND u.island = ?) OR u.id = ?) ORDER BY u.role, u.name")
      .bind(user.id, user.island, user.id).all()).results;
  }

  const impersonationUsers = canImpersonateUsers(user.sessionActor)
    ? (await env.DB.prepare(
      "SELECT id, email, name, phone, language, role, island, sales_manager_id, active, created_at FROM users WHERE active = 1 AND role IN ('sales', 'distributor') ORDER BY role, island, name",
    ).all()).results
    : [];
  const help = await loadHelpBootstrap(env, user);

  return json({
    user: publicUser(user),
    sessionActor: publicUser(user.sessionActor),
    impersonation: user.impersonation,
    impersonationUsers,
    clients,
    contracts,
    quotes,
    templates,
    deliveries,
    distributionPoints,
    users,
    audit,
    emailOutbox,
    priceList,
    priceItems,
    archivedPriceItems,
    discountCampaigns,
    podcastAppointments,
    podcastInterviewers,
    salesApplications,
    help,
    collaboratorProfilesEnabled: collaboratorProfilesConfigured(env),
    collaboratorCommissionsEnabled: collaboratorCommissionsConfigured(env),
    demoMode: isDemoEnabled(env) && user.email === normalizeEmail(env.DEMO_EMAIL),
  });
}

const PRICE_ITEM_TYPES = ["ad_space", "article", "service"] as const;
const PRICE_ITEM_COLUMNS = "id, price_list_id, code, category, item_type, pricing_model, giftable, name, dimensions, monthly_price_cents, included_services, active, sort_order, version, updated_at";

function categoryForItemType(itemType: string): string {
  return itemType === "article" ? "sponsored_article" : itemType === "service" ? "service" : "ad_space";
}

function parsePriceEuros(value: unknown): number {
  const euros = Number(value);
  if (!Number.isFinite(euros) || euros < 0 || euros > 1_000_000) throw new ApiError(400, "invalid_price", "Inserisci un prezzo valido.");
  return Math.round(euros * 100);
}

function parseItemType(value: unknown): PriceItemRow["item_type"] {
  const itemType = String(value ?? "");
  if (!(PRICE_ITEM_TYPES as readonly string[]).includes(itemType)) throw new ApiError(400, "invalid_item_type", "Tipo di prodotto non valido.");
  return itemType as PriceItemRow["item_type"];
}

function parsePricingModel(value: unknown): PriceItemRow["pricing_model"] {
  const model = String(value ?? "");
  if (!PRICING_MODELS.includes(model)) throw new ApiError(400, "invalid_pricing_model", "Modello di prezzo non valido.");
  return model as PriceItemRow["pricing_model"];
}

async function createPriceItem(request: Request, user: UserRow, env: RuntimeEnv): Promise<Response> {
  if (!canManageCatalog(user)) throw new ApiError(403, "catalog_manager_required", "Solo il Super Admin può creare nuovi prodotti.");
  const body = await readJson<Record<string, unknown>>(request);
  const name = cleanText(body.name, 120);
  const code = cleanText(body.code, 40).toUpperCase().replace(/[^A-Z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  const dimensions = cleanText(body.dimensions, 160);
  const itemType = parseItemType(body.itemType);
  const pricingModel = parsePricingModel(body.pricingModel);
  const priceCents = parsePriceEuros(body.priceEuros);
  const includedServices = cleanOptionalText(body.includedServices, 1200);
  const giftable = body.giftable === true || body.giftable === 1 ? 1 : 0;
  if (!name || !code || !dimensions) throw new ApiError(400, "invalid_price_item", "Nome, codice e formato/descrizione sono obbligatori.");
  const priceList = await env.DB.prepare("SELECT id FROM price_lists WHERE active = 1 ORDER BY updated_at DESC LIMIT 1").first<{ id: string }>();
  if (!priceList) throw new ApiError(409, "price_list_missing", "Non esiste un listino attivo.");
  const duplicate = await env.DB.prepare("SELECT id FROM price_items WHERE code = ? LIMIT 1").bind(code).first();
  if (duplicate) throw new ApiError(409, "duplicate_code", "Esiste già un prodotto con questo codice.");
  const maxSort = await env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM price_items WHERE price_list_id = ?").bind(priceList.id).first<{ max_sort: number }>();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO price_items (id, price_list_id, code, category, item_type, pricing_model, giftable, name, dimensions, monthly_price_cents, included_services, active, sort_order, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)",
  ).bind(id, priceList.id, code, categoryForItemType(itemType), itemType, pricingModel, giftable, name, dimensions, priceCents, includedServices, Number(maxSort?.max_sort ?? 0) + 10, now, now).run();
  await env.DB.prepare("UPDATE price_lists SET updated_at = ? WHERE id = ?").bind(now, priceList.id).run();
  await appendAudit(env, request, user, "price_item.created", "price_item", id, { code, name, itemType, pricingModel, priceCents });
  return json({ id }, 201);
}

async function updatePriceItem(request: Request, itemId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  if (!canManagePriceList(user)) throw new ApiError(403, "price_list_manager_required", "Solo Super Admin e Admin possono modificare il listino.");
  const current = await env.DB.prepare(`SELECT ${PRICE_ITEM_COLUMNS} FROM price_items WHERE id = ? LIMIT 1`).bind(itemId).first<PriceItemRow>();
  if (!current) throw new ApiError(404, "price_item_not_found", "Voce di listino non trovata.");

  const body = await readJson<Record<string, unknown>>(request);
  const version = Number(body.version);
  if (version !== current.version) throw new ApiError(409, "version_conflict", "Il prodotto è stato modificato da un altro utente. Ricarica i dati.");

  // Il prezzo puo' essere aggiornato da Admin e Super Admin; struttura, modello di prezzo e archiviazione solo dal Super Admin.
  const structural = ["name", "dimensions", "includedServices", "itemType", "pricingModel", "giftable", "active"].some((key) => body[key] !== undefined);
  if (structural && !canManageCatalog(user)) throw new ApiError(403, "catalog_manager_required", "Solo il Super Admin può modificare la struttura dei prodotti.");

  const next = {
    priceCents: current.monthly_price_cents,
    name: current.name,
    dimensions: current.dimensions,
    includedServices: current.included_services,
    itemType: current.item_type,
    pricingModel: current.pricing_model,
    giftable: current.giftable,
    active: current.active,
  };
  const priceInput = body.priceEuros ?? body.monthlyPriceEuros;
  if (priceInput !== undefined) next.priceCents = parsePriceEuros(priceInput);
  if (body.name !== undefined) next.name = cleanText(body.name, 120);
  if (body.dimensions !== undefined) next.dimensions = cleanText(body.dimensions, 160);
  if (body.includedServices !== undefined) next.includedServices = cleanOptionalText(body.includedServices, 1200);
  if (body.itemType !== undefined) next.itemType = parseItemType(body.itemType);
  if (body.pricingModel !== undefined) next.pricingModel = parsePricingModel(body.pricingModel);
  if (body.giftable !== undefined) next.giftable = body.giftable === true || body.giftable === 1 ? 1 : 0;
  if (body.active !== undefined) next.active = body.active === true || body.active === 1 ? 1 : 0;
  if (!next.name || !next.dimensions) throw new ApiError(400, "invalid_price_item", "Nome e formato/descrizione sono obbligatori.");
  const category = next.itemType === current.item_type ? current.category : categoryForItemType(next.itemType);

  const now = new Date().toISOString();
  const result = await env.DB.prepare(
    "UPDATE price_items SET monthly_price_cents = ?, name = ?, dimensions = ?, included_services = ?, item_type = ?, pricing_model = ?, giftable = ?, category = ?, active = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
  ).bind(next.priceCents, next.name, next.dimensions, next.includedServices, next.itemType, next.pricingModel, next.giftable, category, next.active, now, current.id, version).run();
  if (Number(result.meta.changes ?? 0) !== 1) throw new ApiError(409, "version_conflict", "Aggiornamento concorrente rilevato.");
  await env.DB.prepare("UPDATE price_lists SET updated_at = ? WHERE id = ?").bind(now, current.price_list_id).run();
  await appendAudit(env, request, user, "price_item.updated", "price_item", current.id, {
    code: current.code,
    previousPriceCents: current.monthly_price_cents,
    monthlyPriceCents: next.priceCents,
    previousPricingModel: current.pricing_model,
    pricingModel: next.pricingModel,
    itemType: next.itemType,
    active: next.active,
    version: version + 1,
  });
  return json({ ok: true });
}

async function createDiscountCampaign(request: Request, user: UserRow, env: RuntimeEnv): Promise<Response> {
  requireDiscountCampaignManager(user);
  const body = await readJson<Record<string, unknown>>(request);
  const title = cleanText(body.title, 120);
  const message = cleanText(body.message, 300);
  const discountPercent = Number(body.discountPercent);
  const startsOn = strictDateKey(body.startsOn);
  const endsOn = strictDateKey(body.endsOn);
  if (!title || !message) throw new ApiError(400, "invalid_campaign", "Inserisci titolo e messaggio della promozione.");
  if (!Number.isFinite(discountPercent) || discountPercent <= 0 || discountPercent > 100) {
    throw new ApiError(400, "invalid_discount", "Lo sconto deve essere maggiore di 0 e non può superare il 100%.");
  }
  if (startsOn > endsOn) throw new ApiError(400, "invalid_campaign_dates", "La data finale deve essere uguale o successiva alla data iniziale.");

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const discountBps = Math.round(discountPercent * 100);
  await env.DB.prepare(
    "INSERT INTO discount_campaigns (id, title, message, discount_bps, starts_on, ends_on, active, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)",
  ).bind(id, title, message, discountBps, startsOn, endsOn, user.id, now).run();
  await appendAudit(env, request, user, "discount_campaign.created", "discount_campaign", id, {
    title,
    discountBps,
    startsOn,
    endsOn,
  });
  return json({ id }, 201);
}

async function deactivateDiscountCampaign(request: Request, campaignId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  requireDiscountCampaignManager(user);
  const body = await readJson<Record<string, unknown>>(request);
  if (body.active !== false) {
    throw new ApiError(400, "campaign_deactivation_required", "Le promozioni non si modificano: puoi solo disattivarle e crearne una nuova.");
  }
  const current = await env.DB.prepare("SELECT * FROM discount_campaigns WHERE id = ? LIMIT 1")
    .bind(campaignId).first<DiscountCampaignRow>();
  if (!current) throw new ApiError(404, "campaign_not_found", "Promozione non trovata.");
  if (current.active === 0) return json({ ok: true });

  const now = new Date().toISOString();
  await env.DB.prepare(
    "UPDATE discount_campaigns SET active = 0, deactivated_at = ?, deactivated_by = ? WHERE id = ? AND active = 1",
  ).bind(now, user.id, current.id).run();
  await appendAudit(env, request, user, "discount_campaign.deactivated", "discount_campaign", current.id, {
    title: current.title,
    usageCount: Number(current.usage_count ?? 0),
  });
  return json({ ok: true });
}

async function createPodcastAppointment(request: Request, user: UserRow, env: RuntimeEnv): Promise<Response> {
  requirePodcastManager(user);
  const body = await readJson<Record<string, unknown>>(request);
  const appointment = await validatePodcastAppointment(body, env);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO podcast_appointments (id, guest_name, topic, interviewer_user_id, starts_at, ends_at, notes, package_code, package_name, package_price_cents, marcolifestyle_add_on, marcolifestyle_price_cents, subtotal_cents, tax_name, tax_rate_bps, tax_cents, total_cents, status, version, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 1, ?, ?, ?)",
  ).bind(id, appointment.guestName, appointment.topic, appointment.interviewerUserId, appointment.startsAt, appointment.endsAt, appointment.notes, appointment.packageCode, appointment.packageName, appointment.packagePriceCents, appointment.marcolifestyleAddOn ? 1 : 0, appointment.marcolifestylePriceCents, appointment.subtotalCents, appointment.taxName, appointment.taxRateBps, appointment.taxCents, appointment.totalCents, user.id, now, now).run();
  await appendAudit(env, request, user, "podcast_appointment.created", "podcast_appointment", id, appointment);
  return json({ id }, 201);
}

async function updatePodcastAppointment(request: Request, appointmentId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  requirePodcastManager(user);
  const current = await env.DB.prepare("SELECT * FROM podcast_appointments WHERE id = ? LIMIT 1")
    .bind(appointmentId).first<PodcastAppointmentRow>();
  if (!current) throw new ApiError(404, "podcast_appointment_not_found", "Appuntamento podcast non trovato.");
  const body = await readJson<Record<string, unknown>>(request);
  const version = Number(body.version);
  if (!Number.isInteger(version) || version !== current.version) {
    throw new ApiError(409, "version_conflict", "L’appuntamento è stato modificato da un altro utente. Ricarica il calendario.");
  }

  const now = new Date().toISOString();
  if (body.status === "cancelled") {
    if (current.status === "cancelled") return json({ ok: true });
    const result = await env.DB.prepare(
      "UPDATE podcast_appointments SET status = 'cancelled', version = version + 1, updated_at = ? WHERE id = ? AND version = ? AND status = 'scheduled'",
    ).bind(now, current.id, version).run();
    if (Number(result.meta.changes ?? 0) !== 1) throw new ApiError(409, "version_conflict", "Aggiornamento concorrente rilevato.");
    await appendAudit(env, request, user, "podcast_appointment.cancelled", "podcast_appointment", current.id, {
      startsAt: current.starts_at,
      interviewerUserId: current.interviewer_user_id,
    });
    return json({ ok: true });
  }
  if (current.status === "cancelled") {
    throw new ApiError(409, "cancelled_appointment_immutable", "Un appuntamento annullato resta nello storico. Creane uno nuovo.");
  }

  const appointment = await validatePodcastAppointment(body, env, current.id);
  const result = await env.DB.prepare(
    "UPDATE podcast_appointments SET guest_name = ?, topic = ?, interviewer_user_id = ?, starts_at = ?, ends_at = ?, notes = ?, package_code = ?, package_name = ?, package_price_cents = ?, marcolifestyle_add_on = ?, marcolifestyle_price_cents = ?, subtotal_cents = ?, tax_name = ?, tax_rate_bps = ?, tax_cents = ?, total_cents = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ? AND status = 'scheduled'",
  ).bind(appointment.guestName, appointment.topic, appointment.interviewerUserId, appointment.startsAt, appointment.endsAt, appointment.notes, appointment.packageCode, appointment.packageName, appointment.packagePriceCents, appointment.marcolifestyleAddOn ? 1 : 0, appointment.marcolifestylePriceCents, appointment.subtotalCents, appointment.taxName, appointment.taxRateBps, appointment.taxCents, appointment.totalCents, now, current.id, version).run();
  if (Number(result.meta.changes ?? 0) !== 1) throw new ApiError(409, "version_conflict", "Aggiornamento concorrente rilevato.");
  await appendAudit(env, request, user, "podcast_appointment.updated", "podcast_appointment", current.id, appointment);
  return json({ ok: true });
}

async function validatePodcastAppointment(body: Record<string, unknown>, env: RuntimeEnv, excludeId?: string) {
  const guestName = cleanText(body.guestName, 120);
  const topic = cleanText(body.topic, 180);
  const interviewerUserId = cleanText(body.interviewerUserId, 128);
  const date = strictDateKey(body.date);
  const time = cleanText(body.time, 5);
  const startsAt = canaryLocalToIso(date, time);
  if (!guestName || !topic || !interviewerUserId) {
    throw new ApiError(400, "invalid_podcast_appointment", "Inserisci ospite, argomento e intervistatore.");
  }
  if (!startsAt) throw new ApiError(400, "invalid_podcast_time", "Data o orario non validi per il fuso delle Canarie.");
  if (new Date(startsAt).getTime() < Date.now() - 5 * 60_000) {
    throw new ApiError(400, "podcast_time_in_past", "L’appuntamento deve iniziare nel futuro.");
  }
  if (new Date(startsAt).getTime() > Date.now() + 2 * 365 * 24 * 60 * 60_000) {
    throw new ApiError(400, "podcast_time_too_far", "Puoi pianificare appuntamenti entro i prossimi due anni.");
  }
  const endsAt = oneHourAfter(startsAt);
  const notes = cleanOptionalText(body.notes, 1000);
  const packageCode = cleanText(body.packageCode, 40) as PodcastPackageCode;
  const selectedPackage = PODCAST_PACKAGES[packageCode];
  if (!selectedPackage) throw new ApiError(400, "invalid_podcast_package", "Seleziona un pacchetto podcast valido.");
  const marcolifestyleAddOn = body.marcolifestyleAddOn === true || body.marcolifestyleAddOn === 1 || body.marcolifestyleAddOn === "1" || body.marcolifestyleAddOn === "on";
  const taxConfig = await env.DB.prepare(
    "SELECT tax_name, tax_rate_bps FROM price_lists WHERE active = 1 ORDER BY updated_at DESC LIMIT 1",
  ).first<{ tax_name: string; tax_rate_bps: number }>();
  const taxName = cleanText(taxConfig?.tax_name ?? "IGIC", 20) || "IGIC";
  const taxRateBps = Number.isInteger(Number(taxConfig?.tax_rate_bps)) && Number(taxConfig?.tax_rate_bps) >= 0 && Number(taxConfig?.tax_rate_bps) <= 10_000
    ? Number(taxConfig?.tax_rate_bps)
    : 700;
  const packagePriceCents = selectedPackage.priceCents;
  const marcolifestylePriceCents = marcolifestyleAddOn ? MARCOLIFESTYLE_PRICE_CENTS : 0;
  const subtotalCents = packagePriceCents + marcolifestylePriceCents;
  const taxCents = Math.round(subtotalCents * taxRateBps / 10_000);
  const totalCents = subtotalCents + taxCents;
  const interviewer = await env.DB.prepare(
    "SELECT id FROM users WHERE id = ? AND active = 1 AND role <> 'distributor' LIMIT 1",
  ).bind(interviewerUserId).first();
  if (!interviewer) throw new ApiError(400, "invalid_interviewer", "L’intervistatore selezionato non è disponibile.");

  const conflict = excludeId
    ? await env.DB.prepare(
      "SELECT id FROM podcast_appointments WHERE interviewer_user_id = ? AND status = 'scheduled' AND starts_at < ? AND ends_at > ? AND id <> ? LIMIT 1",
    ).bind(interviewerUserId, endsAt, startsAt, excludeId).first()
    : await env.DB.prepare(
      "SELECT id FROM podcast_appointments WHERE interviewer_user_id = ? AND status = 'scheduled' AND starts_at < ? AND ends_at > ? LIMIT 1",
    ).bind(interviewerUserId, endsAt, startsAt).first();
  if (conflict) throw new ApiError(409, "interviewer_not_available", "L’intervistatore ha già un appuntamento in questa fascia oraria.");
  return {
    guestName, topic, interviewerUserId, startsAt, endsAt, notes,
    packageCode, packageName: selectedPackage.name, packagePriceCents,
    marcolifestyleAddOn, marcolifestylePriceCents, subtotalCents,
    taxName, taxRateBps, taxCents, totalCents,
  };
}

async function createQuote(request: Request, user: UserRow, env: RuntimeEnv, ctx: ExecutionContext): Promise<Response> {
  if (!canCreateQuote(user)) throw new ApiError(403, "not_allowed", "Il Distributore non può creare preventivi.");
  const body = await readJson<Record<string, unknown>>(request);
  const clientId = cleanText(body.clientId, 80);
  const client = await getClient(env, clientId);
  if (!client || !canWriteRecord(user, client)) throw new ApiError(404, "client_not_found", "Cliente non trovato nel tuo perimetro.");

  const months = positiveInteger(body.months, 36);
  const validDays = positiveInteger(body.validDays ?? 30, 90);
  const discountCampaignId = cleanOptionalText(body.discountCampaignId, 128);
  let discountBps = 0;
  let discountReason: string | null = null;
  if (discountCampaignId) {
    if (!canUseDiscountCampaign(user)) {
      throw new ApiError(403, "discount_campaign_not_allowed", "Il tuo ruolo non può usare promozioni commerciali.");
    }
    const campaign = await env.DB.prepare("SELECT * FROM discount_campaigns WHERE id = ? LIMIT 1")
      .bind(discountCampaignId).first<DiscountCampaignRow>();
    const today = canaryDateKey();
    if (!campaign || campaign.active !== 1 || campaign.starts_on > today || campaign.ends_on < today) {
      throw new ApiError(409, "discount_campaign_unavailable", "La promozione selezionata non è più disponibile.");
    }
    discountBps = campaign.discount_bps;
    discountReason = campaign.title;
  } else {
    const discountPercent = Number(body.discountPercent ?? 0);
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
      throw new ApiError(400, "invalid_discount", "Lo sconto deve essere compreso tra 0 e 100%.");
    }
    discountBps = Math.round(discountPercent * 100);
    if (discountBps > 0 && !canApplyQuoteDiscount(user)) {
      throw new ApiError(403, "discount_not_allowed", "Il tuo ruolo non può applicare sconti manuali.");
    }
    discountReason = cleanOptionalText(body.discountReason, 300);
    if (discountBps > 0 && !discountReason) throw new ApiError(400, "discount_reason_required", "Indica il motivo dello sconto.");
  }
  const customerNote = cleanOptionalText(body.customerNote, 700);

  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 30) {
    throw new ApiError(400, "invalid_quote_items", "Seleziona almeno una voce di listino.");
  }
  const requestedItems = body.items.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError(400, "invalid_quote_items", "Le voci del preventivo non sono valide.");
    const item = value as Record<string, unknown>;
    return { priceItemId: cleanText(item.priceItemId, 100), quantity: positiveInteger(item.quantity, 99), complimentary: item.complimentary === true };
  });
  if (requestedItems.some((item) => !item.priceItemId) || new Set(requestedItems.map((item) => item.priceItemId)).size !== requestedItems.length) {
    throw new ApiError(400, "invalid_quote_items", "Ogni voce di listino può comparire una sola volta.");
  }

  const priceList = await env.DB.prepare(
    "SELECT id, name, version, currency, tax_name, tax_rate_bps, prices_include_tax, valid_from, active, notes, updated_at FROM price_lists WHERE active = 1 ORDER BY updated_at DESC LIMIT 1",
  ).first<PriceListRow>();
  if (!priceList) throw new ApiError(409, "price_list_missing", "Non esiste un listino attivo.");
  if (priceList.prices_include_tax !== 0) throw new ApiError(409, "invalid_price_list", "Il listino attivo deve contenere prezzi netti con IGIC escluso.");

  const placeholders = requestedItems.map(() => "?").join(", ");
  const priceRows = (await env.DB.prepare(
    `SELECT id, price_list_id, code, category, item_type, pricing_model, giftable, name, dimensions, monthly_price_cents, included_services, active, sort_order, version, updated_at FROM price_items WHERE price_list_id = ? AND active = 1 AND id IN (${placeholders})`,
  ).bind(priceList.id, ...requestedItems.map((item) => item.priceItemId)).all<PriceItemRow>()).results;
  if (priceRows.length !== requestedItems.length) throw new ApiError(400, "invalid_quote_items", "Una o più voci non appartengono al listino attivo.");
  const priceById = new Map(priceRows.map((item) => [item.id, item]));
  const totals = calculateQuoteTotals(requestedItems.map((requested) => {
    const item = priceById.get(requested.priceItemId);
    if (!item) throw new ApiError(400, "invalid_quote_items", "Voce di listino non trovata.");
    if (requested.complimentary && item.giftable !== 1) throw new ApiError(400, "not_giftable", `${item.name} non può essere offerto in omaggio.`);
    return {
      priceItemId: item.id,
      complimentary: requested.complimentary,
      code: item.code,
      name: item.name,
      dimensions: item.dimensions,
      monthlyPriceCents: item.monthly_price_cents,
      pricingModel: item.pricing_model ?? "per_issue",
      quantity: requested.quantity,
    };
  }), months, priceList.tax_rate_bps, discountBps);

  const now = new Date();
  const createdAt = now.toISOString();
  const year = now.getUTCFullYear();
  const counter = await env.DB.prepare(
    "INSERT INTO quote_counters (year, next_number) VALUES (?, 2) ON CONFLICT(year) DO UPDATE SET next_number = quote_counters.next_number + 1 RETURNING next_number - 1 AS sequence",
  ).bind(year).first<{ sequence: number }>();
  const sequence = Number(counter?.sequence);
  if (!Number.isInteger(sequence) || sequence < 1) throw new ApiError(500, "quote_number_failed", "Non è stato possibile assegnare il numero del preventivo.");
  const quoteNumber = formatQuoteNumber(year, sequence);
  const validUntil = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + validDays)).toISOString().slice(0, 10);
  const id = crypto.randomUUID();
  const pdfBytes = await buildQuotePdf({
    quoteNumber,
    customerCompany: client.company_name,
    customerContact: client.contact_name,
    customerEmail: client.email,
    island: client.island,
    createdAt,
    validUntil,
    months,
    taxName: priceList.tax_name,
    taxRateBps: priceList.tax_rate_bps,
    subtotalCents: totals.subtotalCents,
    discountBps,
    discountReason,
    discountCents: totals.discountCents,
    netCents: totals.netCents,
    taxCents: totals.taxCents,
    totalCents: totals.totalCents,
    customerNote,
    items: totals.lines,
  });
  const pdfSha256 = await sha256(pdfBytes);
  const pdfKey = `quotes/${year}/${id}/${quoteNumber}.pdf`;
  await env.BUCKET.put(pdfKey, pdfBytes, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { sha256: pdfSha256, quoteNumber, createdBy: user.id },
  });

  try {
    const statements = [
      env.DB.prepare(
        "INSERT INTO quotes (id, quote_number, sequence, year, client_id, price_list_id, status, owner_user_id, island, customer_company, customer_contact, customer_email, currency, tax_name, tax_rate_bps, months, subtotal_cents, discount_campaign_id, discount_bps, discount_reason, discount_cents, net_cents, tax_cents, total_cents, customer_note, valid_until, pdf_r2_key, pdf_sha256, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 'issued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(id, quoteNumber, sequence, year, client.id, priceList.id, client.owner_user_id, client.island, client.company_name, client.contact_name, client.email, priceList.currency, priceList.tax_name, priceList.tax_rate_bps, months, totals.subtotalCents, discountCampaignId, discountBps, discountReason, totals.discountCents, totals.netCents, totals.taxCents, totals.totalCents, customerNote, validUntil, pdfKey, pdfSha256, user.id, createdAt),
      ...totals.lines.map((item) => env.DB.prepare(
        "INSERT INTO quote_items (id, quote_id, price_item_id, code, name, dimensions, monthly_price_cents, quantity, months, line_subtotal_cents, pricing_model, complimentary) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).bind(crypto.randomUUID(), id, item.priceItemId, item.code, item.name, item.dimensions, item.monthlyPriceCents, item.quantity, item.months, item.lineSubtotalCents, item.pricingModel, item.complimentary ? 1 : 0)),
    ];
    await env.DB.batch(statements);
  } catch (error) {
    ctx.waitUntil(env.BUCKET.delete(pdfKey));
    throw error;
  }
  await appendAudit(env, request, user, "quote.issued", "quote", id, {
    quoteNumber,
    clientId: client.id,
    island: client.island,
    subtotalCents: totals.subtotalCents,
    discountCampaignId,
    discountBps,
    netCents: totals.netCents,
    taxRateBps: priceList.tax_rate_bps,
    taxCents: totals.taxCents,
    totalCents: totals.totalCents,
    pdfSha256,
  });
  return json({ id, quoteNumber, totalCents: totals.totalCents }, 201);
}

async function downloadQuote(quoteId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  const quote = await getQuote(env, quoteId);
  if (!quote || !canReadRecord(user, quote)) throw new ApiError(404, "quote_not_found", "Preventivo non trovato.");
  return r2Download(env, quote.pdf_r2_key, "application/pdf", `${quote.quote_number}-${clientFileCode(quote.customer_company)}.pdf`);
}

async function convertQuoteToContract(request: Request, quoteId: string, user: UserRow, env: RuntimeEnv, ctx: ExecutionContext): Promise<Response> {
  if (!canCreateQuote(user)) throw new ApiError(403, "not_allowed", "Il Distributore non può convertire preventivi.");
  const quote = await getQuote(env, quoteId);
  if (!quote || !canWriteRecord(user, quote)) throw new ApiError(404, "quote_not_found", "Preventivo non trovato.");
  if (quote.status !== "issued") throw new ApiError(409, "quote_already_converted", "Il preventivo è già stato convertito in contratto.");
  if (quote.valid_until < new Date().toISOString().slice(0, 10)) throw new ApiError(409, "quote_expired", "Il preventivo è scaduto e non può essere convertito.");

  const client = await getClient(env, quote.client_id);
  if (!client || !canWriteRecord(user, client)) throw new ApiError(404, "client_not_found", "Cliente non trovato nel tuo perimetro.");
  const body = await readJson<Record<string, unknown>>(request);
  const taxId = cleanText(body.taxId, 40);
  const fiscalAddress = cleanText(body.fiscalAddress, 300);
  const billingEmail = normalizeEmail(body.billingEmail);
  const legalSignerName = cleanText(body.legalSignerName, 120);
  const legalSignerRole = cleanText(body.legalSignerRole, 120);
  const customerPhone = normalizePhone(body.customerPhone);
  const campaignStartDate = strictDateKey(body.campaignStartDate);
  const destinationUrl = cleanText(body.destinationUrl, 500);
  const printEdition = cleanText(body.printEdition, 120);
  const printRun = positiveInteger(body.printRun, 10_000_000);
  const distribution = cleanText(body.distribution, 500);
  const complimentaryNote = cleanOptionalText(body.complimentaryNote, 500);
  if (!taxId || !fiscalAddress || !isEmail(billingEmail) || !legalSignerName || !legalSignerRole || !customerPhone || !printEdition || !distribution) {
    throw new ApiError(400, "contract_data_incomplete", "Completa tutti i dati fiscali, del firmatario e della campagna prima di generare il contratto.");
  }
  let parsedDestination: URL;
  try {
    parsedDestination = new URL(destinationUrl);
  } catch {
    throw new ApiError(400, "invalid_destination_url", "Inserisci un URL di destinazione completo, ad esempio https://azienda.es.");
  }
  if (!["http:", "https:"].includes(parsedDestination.protocol)) {
    throw new ApiError(400, "invalid_destination_url", "L’URL di destinazione deve iniziare con http:// o https://.");
  }
  const items = (await env.DB.prepare(
    "SELECT code, name, dimensions, monthly_price_cents, quantity, months, line_subtotal_cents, pricing_model, complimentary FROM quote_items WHERE quote_id = ? ORDER BY rowid",
  ).bind(quote.id).all<{
    code: string; name: string; dimensions: string; monthly_price_cents: number; quantity: number; months: number; line_subtotal_cents: number; pricing_model: string; complimentary: number;
  }>()).results;
  if (!items.length) throw new ApiError(409, "quote_items_missing", "Il preventivo non contiene prodotti convertibili.");

  const contractId = crypto.randomUUID();
  const now = new Date().toISOString();
  const campaignEndDate = contractEndDate(campaignStartDate, quote.months);
  const contractData = {
    schema: "crmvlc.dynamic-contract.v1",
    documentLanguage: "es",
    sourceTemplate: "Acuerdo comercial publicidad Vivi le Canarie",
    quoteId: quote.id,
    quoteNumber: quote.quote_number,
    customerCompany: quote.customer_company,
    customerEmail: quote.customer_email,
    customerPhone,
    taxId,
    fiscalAddress,
    billingEmail,
    legalSignerName,
    legalSignerRole,
    island: quote.island,
    campaignStartDate,
    campaignEndDate,
    destinationUrl: parsedDestination.toString(),
    printEdition,
    printRun,
    distribution,
    complimentaryNote,
    months: quote.months,
    currency: quote.currency,
    taxName: quote.tax_name,
    taxRateBps: quote.tax_rate_bps,
    subtotalCents: quote.subtotal_cents,
    discountBps: quote.discount_bps,
    discountReason: quote.discount_reason,
    discountCents: quote.discount_cents,
    netCents: quote.net_cents,
    taxCents: quote.tax_cents,
    totalCents: quote.total_cents,
    generatedAt: now,
    editorSigner: { name: "Marco Notarbartolo", role: "Director Canarias" },
    items: items.map((item) => ({
      code: item.code,
      name: item.name,
      dimensions: item.dimensions,
      monthlyPriceCents: item.monthly_price_cents,
      quantity: item.quantity,
      months: item.months,
      pricingModel: item.pricing_model,
      complimentary: item.complimentary === 1,
      lineSubtotalCents: item.line_subtotal_cents,
    })),
  };
  const pdfBytes = await buildContractPdf(contractData);
  const documentSha256 = await sha256(pdfBytes);
  const contractKey = `contracts/${contractId}/v1/document.pdf`;
  await env.BUCKET.put(contractKey, pdfBytes, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { sha256: documentSha256, convertedFromQuote: quote.id, quoteNumber: quote.quote_number, language: "es" },
  });
  try {
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE quotes SET status = 'converted', converted_contract_id = ?, converted_at = ? WHERE id = ? AND status = 'issued'")
        .bind(contractId, now, quote.id),
      env.DB.prepare("INSERT INTO contracts (id, client_id, quote_id, template_id, title, status, owner_user_id, island, draft_r2_key, document_sha256, contract_data_json, version, created_by, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, 'draft', ?, ?, ?, ?, ?, 1, ?, ?, ?)")
        .bind(contractId, quote.client_id, quote.id, `Acuerdo comercial ${quote.quote_number}`, quote.owner_user_id, quote.island, contractKey, documentSha256, JSON.stringify(contractData), user.id, now, now),
      env.DB.prepare("UPDATE clients SET phone = ?, tax_id = ?, fiscal_address = ?, billing_email = ?, legal_signer_name = ?, legal_signer_role = ?, version = version + 1, updated_at = ? WHERE id = ?")
        .bind(customerPhone, taxId, fiscalAddress, billingEmail, legalSignerName, legalSignerRole, now, client.id),
    ]);
    if (Number(results[0].meta.changes ?? 0) !== 1 || Number(results[1].meta.changes ?? 0) !== 1) {
      throw new ApiError(409, "quote_already_converted", "Il preventivo è già stato convertito in contratto.");
    }
  } catch (error) {
    ctx.waitUntil(env.BUCKET.delete(contractKey));
    if (error instanceof ApiError) throw error;
    const latest = await getQuote(env, quote.id);
    if (latest?.status === "converted") throw new ApiError(409, "quote_already_converted", "Il preventivo è già stato convertito in contratto.");
    throw error;
  }
  await appendAudit(env, request, user, "quote.converted_to_contract", "quote", quote.id, {
    quoteNumber: quote.quote_number,
    contractId,
    documentSha256,
    contractData,
  });
  return json({ contractId, quoteNumber: quote.quote_number }, 201);
}

async function createClient(request: Request, user: UserRow, env: RuntimeEnv): Promise<Response> {
  if (user.role === "distributor") throw new ApiError(403, "not_allowed", "Il Distributore può operare soltanto sulle consegne assegnate.");
  const body = await readJson<Record<string, unknown>>(request);
  const companyName = cleanText(body.companyName, 120);
  const contactName = cleanText(body.contactName, 120);
  const email = normalizeEmail(body.email);
  const phone = cleanOptionalText(body.phone, 40);
  const notes = cleanOptionalText(body.notes, 2000);
  const stage = String(body.stage ?? "lead");
  const requestedIsland = String(body.island ?? "");
  const island = isGlobalOperator(user) ? requestedIsland : String(user.island ?? "");
  if (!companyName || !contactName || !isEmail(email) || !isIsland(island)) {
    throw new ApiError(400, "invalid_client", "Azienda, contatto, email e isola sono obbligatori.");
  }
  if (!["lead", "qualified", "proposal", "standby", "won", "lost"].includes(stage)) throw new ApiError(400, "invalid_stage", "Fase CRM non valida.");

  const ownerUserId = await resolveOwner(env, user, String(body.ownerUserId ?? user.id), island);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const valueCents = Math.round(clampNumber(Number(body.valueEuros ?? 0), 0, 100_000_000) * 100);
  await env.DB.prepare(
    "INSERT INTO clients (id, company_name, contact_name, email, phone, island, stage, value_cents, owner_user_id, notes, version, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
  ).bind(id, companyName, contactName, email, phone, island, stage, valueCents, ownerUserId, notes, user.id, now, now).run();
  await appendAudit(env, request, user, "client.created", "client", id, { companyName, island, ownerUserId });
  return json({ id }, 201);
}

async function updateClient(request: Request, clientId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  const current = await getClient(env, clientId);
  if (!current || !canWriteRecord(user, current)) throw new ApiError(404, "client_not_found", "Cliente non trovato.");
  const body = await readJson<Record<string, unknown>>(request);
  const version = Number(body.version);
  if (version !== current.version) throw new ApiError(409, "version_conflict", "La scheda è stata aggiornata da un altro utente. Ricarica i dati.");

  const stage = String(body.stage ?? current.stage);
  if (!["lead", "qualified", "proposal", "standby", "won", "lost"].includes(stage)) throw new ApiError(400, "invalid_stage", "Fase CRM non valida.");
  const notes = body.notes === undefined ? current.notes : cleanOptionalText(body.notes, 2000);
  const valueCents = body.valueEuros === undefined ? current.value_cents : Math.round(clampNumber(Number(body.valueEuros), 0, 100_000_000) * 100);
  let ownerUserId = current.owner_user_id;
  if (body.ownerUserId !== undefined && String(body.ownerUserId) !== current.owner_user_id) {
    if (user.role === "sales") throw new ApiError(403, "owner_not_allowed", "Il Sales non può riassegnare i clienti.");
    ownerUserId = await resolveOwner(env, user, String(body.ownerUserId), current.island);
  }
  const now = new Date().toISOString();
  const results = await env.DB.batch([
    env.DB.prepare(
      "UPDATE clients SET stage = ?, notes = ?, value_cents = ?, owner_user_id = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
    ).bind(stage, notes, valueCents, ownerUserId, now, clientId, version),
    env.DB.prepare("UPDATE quotes SET owner_user_id = ? WHERE client_id = ? AND owner_user_id <> ? AND EXISTS (SELECT 1 FROM clients WHERE id = ? AND version = ? AND owner_user_id = ?)")
      .bind(ownerUserId, clientId, ownerUserId, clientId, version + 1, ownerUserId),
    env.DB.prepare("UPDATE contracts SET owner_user_id = ?, updated_at = ? WHERE client_id = ? AND owner_user_id <> ? AND EXISTS (SELECT 1 FROM clients WHERE id = ? AND version = ? AND owner_user_id = ?)")
      .bind(ownerUserId, now, clientId, ownerUserId, clientId, version + 1, ownerUserId),
  ]);
  if (Number(results[0].meta.changes ?? 0) !== 1) throw new ApiError(409, "version_conflict", "Aggiornamento concorrente rilevato.");
  await appendAudit(env, request, user, "client.updated", "client", clientId, {
    stage,
    valueCents,
    previousOwnerUserId: current.owner_user_id,
    ownerUserId,
    relatedRecordsTransferred: ownerUserId !== current.owner_user_id,
    version: version + 1,
  });
  return json({ ok: true });
}

async function setClientArchived(request: Request, clientId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  if (user.role !== "super_admin") throw new ApiError(403, "super_admin_required", "Solo il Super Admin può archiviare o ripristinare un cliente.");
  const body = await readJson<{ archived?: boolean }>(request);
  const archived = Boolean(body.archived);
  const current = await env.DB.prepare("SELECT id, archived_at FROM clients WHERE id = ?").bind(clientId).first<{ id: string; archived_at: string | null }>();
  if (!current) throw new ApiError(404, "client_not_found", "Cliente non trovato.");
  const now = new Date().toISOString();
  await env.DB.prepare("UPDATE clients SET archived_at = ?, updated_at = ? WHERE id = ?")
    .bind(archived ? now : null, now, clientId)
    .run();
  await appendAudit(env, request, user, archived ? "client.archived" : "client.restored", "client", clientId, { archived });
  return json({ ok: true, archived });
}

async function createDelivery(request: Request, user: UserRow, env: RuntimeEnv): Promise<Response> {
  if (!canManageDeliveries(user)) throw new ApiError(403, "not_allowed", "Operazione riservata al Sales Manager o al Super Admin.");
  const body = await readJson<Record<string, unknown>>(request);
  const clientId = String(body.clientId ?? "");
  const distributorUserId = String(body.distributorUserId ?? "");
  const distributionPointId = String(body.distributionPointId ?? "");
  const client = await getClient(env, clientId);
  if (!client || !canReadRecord(user, client)) throw new ApiError(404, "client_not_found", "Azienda non trovata nel tuo perimetro.");

  const distributor = await env.DB.prepare(
    "SELECT id, email, name, role, island, active FROM users WHERE id = ? AND role = 'distributor' AND active = 1 LIMIT 1",
  ).bind(distributorUserId).first<UserRow>();
  if (!distributor || distributor.island !== client.island) {
    throw new ApiError(400, "invalid_distributor", "Il Distributore deve essere attivo e assegnato alla stessa isola dell'azienda.");
  }
  const distributionPoint = await env.DB.prepare(
    "SELECT id, client_id, name, address, island FROM distribution_points WHERE id = ? AND island = ? AND public_visible = 1 AND (client_id IS NULL OR client_id = ?) LIMIT 1",
  ).bind(distributionPointId, client.island, client.id).first<{ id: string; client_id: string | null; name: string; address: string; island: string }>();
  if (!distributionPoint) {
    throw new ApiError(400, "invalid_distribution_point", "Seleziona un punto di distribuzione autorizzato della stessa isola e azienda.");
  }

  const quantity = positiveInteger(body.quantity, 1_000_000);
  const unit = cleanText(body.unit, 30) || "copie";
  const scheduledFor = optionalDate(body.scheduledFor);
  const deliveryContactName = cleanText(body.deliveryContactName, 120) || client.contact_name;
  const deliveryContactEmail = normalizeEmail(body.deliveryContactEmail || client.email);
  const deliveryContactPhone = cleanOptionalText(body.deliveryContactPhone ?? client.phone, 40);
  const deliveryAddress = cleanOptionalText(body.deliveryAddress, 300) ?? distributionPoint.address;
  const notes = cleanOptionalText(body.notes, 2000);
  if (!isEmail(deliveryContactEmail)) throw new ApiError(400, "invalid_delivery_contact", "Inserisci un'email valida per il referente della consegna.");

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    "INSERT INTO deliveries (id, client_id, distributor_user_id, distribution_point_id, island, status, quantity, unit, scheduled_for, delivery_contact_name, delivery_contact_email, delivery_contact_phone, delivery_address, notes, version, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'assigned', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
  ).bind(id, client.id, distributor.id, distributionPoint.id, client.island, quantity, unit, scheduledFor, deliveryContactName, deliveryContactEmail, deliveryContactPhone, deliveryAddress, notes, user.id, now, now).run();
  await appendAudit(env, request, user, "delivery.created", "delivery", id, { clientId, distributorUserId, distributionPointId: distributionPoint.id, island: client.island, quantity, unit, scheduledFor });
  return json({ id }, 201);
}

async function updateDelivery(request: Request, deliveryId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  const current = await getDelivery(env, deliveryId);
  if (!current || !canWriteDelivery(user, current)) throw new ApiError(404, "delivery_not_found", "Consegna non trovata.");
  const body = await readJson<Record<string, unknown>>(request);
  const version = Number(body.version);
  if (version !== current.version) throw new ApiError(409, "version_conflict", "La consegna è stata aggiornata da un altro utente. Ricarica i dati.");

  const canEditDetails = canEditDeliveryDetails(user);
  const status = String(body.status ?? current.status);
  if (!isDeliveryStatus(status)) throw new ApiError(400, "invalid_delivery_status", "Stato della consegna non valido.");
  if (!canTransitionDeliveryStatus(user, current.status, status)) {
    throw new ApiError(409, "invalid_delivery_transition", "Lo stato della consegna non può tornare indietro.");
  }
  const quantity = !canEditDetails || body.quantity === undefined ? current.quantity : positiveInteger(body.quantity, 1_000_000);
  const unit = !canEditDetails || body.unit === undefined ? current.unit : cleanText(body.unit, 30);
  const scheduledFor = !canEditDetails || body.scheduledFor === undefined ? current.scheduled_for : optionalDate(body.scheduledFor);
  const deliveryContactName = !canEditDetails || body.deliveryContactName === undefined ? current.delivery_contact_name : cleanText(body.deliveryContactName, 120);
  const deliveryContactEmail = !canEditDetails || body.deliveryContactEmail === undefined ? current.delivery_contact_email : normalizeEmail(body.deliveryContactEmail);
  const deliveryContactPhone = !canEditDetails || body.deliveryContactPhone === undefined ? current.delivery_contact_phone : cleanOptionalText(body.deliveryContactPhone, 40);
  const deliveryAddress = !canEditDetails || body.deliveryAddress === undefined ? current.delivery_address : cleanOptionalText(body.deliveryAddress, 300);
  const notes = body.notes === undefined ? current.notes : cleanOptionalText(body.notes, 2000);
  const distributionPointId = !canEditDetails || body.distributionPointId === undefined ? current.distribution_point_id : String(body.distributionPointId ?? "");
  const distributionPoint = await env.DB.prepare(
    "SELECT id FROM distribution_points WHERE id = ? AND island = ? AND public_visible = 1 AND (client_id IS NULL OR client_id = ?) LIMIT 1",
  ).bind(distributionPointId, current.island, current.client_id).first<{ id: string }>();
  if (!distributionPoint) throw new ApiError(400, "invalid_distribution_point", "Seleziona un punto di distribuzione autorizzato.");
  if (!unit || !deliveryContactName || !isEmail(deliveryContactEmail)) {
    throw new ApiError(400, "invalid_delivery", "Quantità, unità e referente della consegna devono essere validi.");
  }

  const now = new Date().toISOString();
  const completedAt = status === "delivered" ? current.completed_at ?? now : null;
  const result = await env.DB.prepare(
    "UPDATE deliveries SET distribution_point_id = ?, status = ?, quantity = ?, unit = ?, scheduled_for = ?, delivery_contact_name = ?, delivery_contact_email = ?, delivery_contact_phone = ?, delivery_address = ?, notes = ?, completed_at = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?",
  ).bind(distributionPoint.id, status, quantity, unit, scheduledFor, deliveryContactName, deliveryContactEmail, deliveryContactPhone, deliveryAddress, notes, completedAt, now, deliveryId, version).run();
  if (Number(result.meta.changes ?? 0) !== 1) throw new ApiError(409, "version_conflict", "Aggiornamento concorrente rilevato.");
  await appendAudit(env, request, user, "delivery.updated", "delivery", deliveryId, { distributionPointId: distributionPoint.id, status, quantity, unit, scheduledFor, version: version + 1 });
  return json({ ok: true });
}

async function createUser(request: Request, user: UserRow, env: RuntimeEnv): Promise<Response> {
  requireUserManager(user);
  const body = await readJson<Record<string, unknown>>(request);
  const email = normalizeEmail(body.email);
  const name = cleanText(body.name, 120);
  const role = String(body.role ?? "");
  const requestedIsland = String(body.island ?? "");
  const language = normalizeUiLanguage(body.language);
  if (!isEmail(email) || !name || !canCreateUserWithRole(user, role)) {
    throw new ApiError(400, "invalid_user", "Nome, email e ruolo operativo sono obbligatori.");
  }
  const island = role === "admin" ? null : requestedIsland;
  if (role !== "admin" && !isIsland(requestedIsland)) throw new ApiError(400, "invalid_island", "Assegna una delle cinque isole.");
  const salesManagerId = role === "sales"
    ? await validateSalesManager(env, cleanOptionalText(body.salesManagerId, 128), String(island ?? ""))
    : null;
  if (!env.AUTH_SECRET || !env.EMAIL || !env.EMAIL_FROM) {
    throw new ApiError(503, "invitation_not_configured", "L’invio degli inviti non è configurato.");
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  try {
    await env.DB.prepare("INSERT INTO users (id, email, name, language, role, island, sales_manager_id, active, password_hash, password_salt, password_iterations, must_change_password, password_changed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, NULL, NULL, NULL, 0, NULL, ?, ?)")
      .bind(id, email, name, language, role, island, salesManagerId, now, now).run();
  } catch (error) {
    if (!String(error).includes("UNIQUE")) throw error;
    throw new ApiError(409, "email_exists", "Esiste già un utente con questa email.");
  }
  try {
    await sendUserInvitation(request, env, { id, email, name, language });
  } catch (error) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM auth_flow_tokens WHERE user_id = ?").bind(id),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id),
    ]);
    console.error(JSON.stringify({ level: "error", event: "user_invitation_failed", userId: id, error: error instanceof Error ? error.message : "unknown" }));
    throw new ApiError(503, "invitation_delivery_failed", "Non è stato possibile inviare l’invito. L’utente non è stato creato.");
  }
  await appendAudit(env, request, user, "user.created", "user", id, { email, language, role, island, salesManagerId, invitationSent: true });
  return json({ id, invitationSent: true }, 201);
}

async function updateUser(request: Request, targetUserId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  requireUserManager(user);
  const target = await env.DB.prepare("SELECT id, email, name, phone, role, island, sales_manager_id, active FROM users WHERE id = ? LIMIT 1")
    .bind(targetUserId).first<UserRow>();
  if (!target || target.role === "super_admin" || (target.role === "admin" && user.role !== "super_admin")) {
    throw new ApiError(404, "user_not_found", "Utente operativo non trovato.");
  }
  const body = await readJson<Record<string, unknown>>(request);
  const role = body.role === undefined ? target.role : String(body.role);
  const requestedIsland = body.island === undefined ? target.island : String(body.island);
  const island = role === "admin" ? null : requestedIsland;
  const active = body.active === undefined ? target.active : body.active === true ? 1 : body.active === false ? 0 : -1;
  if (!canUpdateUserRole(user, target.role, role) || (role !== "admin" && !isIsland(String(island ?? ""))) || ![0, 1].includes(active)) {
    throw new ApiError(400, "invalid_user", "Ruolo, isola o stato utente non validi.");
  }
  const requestedManagerId = body.salesManagerId === undefined ? target.sales_manager_id ?? null : cleanOptionalText(body.salesManagerId, 128);
  const salesManagerId = role === "sales"
    ? await validateSalesManager(env, requestedManagerId, String(island ?? ""))
    : null;
  if (target.role === "sales_manager" && (role !== "sales_manager" || island !== target.island || active === 0)) {
    const assignedSales = await env.DB.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'sales' AND sales_manager_id = ?")
      .bind(target.id).first<{ count: number }>();
    if (Number(assignedSales?.count ?? 0) > 0) {
      throw new ApiError(409, "manager_has_sales", "Prima di modificare o disattivare questo Sales Manager, trasferisci o rimuovi tutti i Sales assegnati.");
    }
  }
  if (target.role === "sales" && (role !== "sales" || island !== target.island)) {
    const ownedClients = await env.DB.prepare("SELECT COUNT(*) AS count FROM clients WHERE owner_user_id = ? AND archived_at IS NULL")
      .bind(target.id).first<{ count: number }>();
    if (Number(ownedClients?.count ?? 0) > 0) {
      throw new ApiError(409, "sales_has_clients", "Prima di cambiare ruolo o isola a questo Sales, riassegna tutti i suoi clienti dalla pipeline.");
    }
  }
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET role = ?, island = ?, sales_manager_id = ?, active = ?, updated_at = ? WHERE id = ? AND role <> 'super_admin'")
      .bind(role, island, salesManagerId, active, now, target.id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(target.id),
  ]);
  await appendAudit(env, request, user, "user.updated", "user", target.id, {
    role,
    island,
    active: active === 1,
    previousSalesManagerId: target.sales_manager_id ?? null,
    salesManagerId,
  });
  return json({ ok: true });
}

async function updateSalesApplication(request: Request, applicationId: string, user: AuthenticatedUser, env: RuntimeEnv): Promise<Response> {
  if (!canManageSalesApplications(user)) throw new ApiError(403, "admin_required", "Solo Admin e Super Admin possono gestire le candidature.");
  const current = await env.DB.prepare("SELECT id, status, admin_notes FROM sales_applications WHERE id = ? LIMIT 1")
    .bind(applicationId).first<{ id: string; status: string; admin_notes: string }>();
  if (!current) throw new ApiError(404, "application_not_found", "Candidatura non trovata.");
  const body = await readJson<Record<string, unknown>>(request);
  const status = body.status === undefined ? current.status : cleanText(body.status, 30);
  const adminNotes = body.adminNotes === undefined ? current.admin_notes : cleanText(body.adminNotes, 2000);
  if (!( ["new", "contacted", "interview", "approved", "rejected"] as string[]).includes(status)) {
    throw new ApiError(400, "invalid_status", "Stato candidatura non valido.");
  }
  const now = new Date().toISOString();
  await env.DB.prepare("UPDATE sales_applications SET status = ?, admin_notes = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?")
    .bind(status, adminNotes, user.sessionActor.id, now, now, current.id).run();
  await appendAudit(env, request, user, "sales_application.updated", "sales_application", current.id, {
    previousStatus: current.status,
    status,
    notesChanged: adminNotes !== current.admin_notes,
  });
  return json({ ok: true });
}

async function retryOutboxMessage(request: Request, messageId: string, user: UserRow, env: RuntimeEnv, ctx: ExecutionContext): Promise<Response> {
  requireSuperAdmin(user);
  const now = new Date().toISOString();
  const result = await env.DB.prepare("UPDATE email_outbox SET status = 'pending', attempts = 0, next_attempt_at = ?, last_error = NULL WHERE id = ? AND status <> 'sent'")
    .bind(now, messageId).run();
  if (Number(result.meta.changes ?? 0) !== 1) throw new ApiError(404, "email_not_found", "Invio email non trovato o già completato.");
  await appendAudit(env, request, user, "email.retry_requested", "email_outbox", messageId, {});
  ctx.waitUntil(deliverOutboxMessage(env, messageId));
  return json({ ok: true }, 202);
}

async function uploadTemplate(request: Request, user: UserRow, env: RuntimeEnv, ctx: ExecutionContext): Promise<Response> {
  requireSuperAdmin(user);
  const form = await readFormData(request);
  const file = requiredFile(form, "file", ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]);
  const name = cleanText(form.get("name"), 120);
  const version = cleanText(form.get("version"), 30) || "1";
  requireSpanishDocumentConfirmation(form);
  if (!name) throw new ApiError(400, "invalid_template", "Il nome del modello è obbligatorio.");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const key = `templates/${id}/${safeFilename(file.name)}`;
  await env.BUCKET.put(key, file.stream(), { httpMetadata: { contentType: file.type }, customMetadata: { uploadedBy: user.id, createdAt: now } });
  try {
    await env.DB.prepare("INSERT INTO contract_templates (id, name, version, r2_key, mime_type, original_filename, active, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)")
      .bind(id, name, version, key, file.type, safeFilename(file.name), user.id, now).run();
  } catch (error) {
    ctx.waitUntil(env.BUCKET.delete(key));
    throw error;
  }
  await appendAudit(env, request, user, "template.created", "contract_template", id, { name, version, filename: safeFilename(file.name) });
  return json({ id }, 201);
}

async function downloadTemplate(templateId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  if (user.role === "distributor") throw new ApiError(404, "template_not_found", "Modello non trovato.");
  const template = await env.DB.prepare("SELECT r2_key, mime_type, original_filename FROM contract_templates WHERE id = ? AND active = 1")
    .bind(templateId).first<{ r2_key: string; mime_type: string; original_filename: string }>();
  if (!template) throw new ApiError(404, "template_not_found", "Modello non trovato.");
  return r2Download(env, template.r2_key, template.mime_type, template.original_filename);
}

async function createContract(request: Request, user: UserRow, env: RuntimeEnv, ctx: ExecutionContext): Promise<Response> {
  const form = await readFormData(request);
  const file = requiredFile(form, "file", ["application/pdf"], MAX_CONTRACT_BYTES);
  const clientId = String(form.get("clientId") ?? "");
  const templateId = cleanOptionalText(form.get("templateId"), 80);
  const title = cleanText(form.get("title"), 160);
  requireSpanishDocumentConfirmation(form);
  const client = await getClient(env, clientId);
  if (!client || !canWriteRecord(user, client)) throw new ApiError(404, "client_not_found", "Cliente non trovato.");
  if (!title) throw new ApiError(400, "invalid_contract", "Il titolo del contratto è obbligatorio.");
  if (templateId) {
    const template = await env.DB.prepare("SELECT id FROM contract_templates WHERE id = ? AND active = 1").bind(templateId).first();
    if (!template) throw new ApiError(400, "invalid_template", "Modello di contratto non valido.");
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const fileBytes = await file.arrayBuffer();
  await validatePdf(fileBytes);
  const documentSha256 = await sha256(fileBytes);
  const key = `contracts/${id}/v1/document.pdf`;
  await env.BUCKET.put(key, fileBytes, { httpMetadata: { contentType: "application/pdf" }, customMetadata: { sha256: documentSha256, uploadedBy: user.id } });
  try {
    await env.DB.prepare("INSERT INTO contracts (id, client_id, template_id, title, status, owner_user_id, island, draft_r2_key, document_sha256, version, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, 1, ?, ?, ?)")
      .bind(id, clientId, templateId, title, client.owner_user_id, client.island, key, documentSha256, user.id, now, now).run();
  } catch (error) {
    ctx.waitUntil(env.BUCKET.delete(key));
    throw error;
  }
  await appendAudit(env, request, user, "contract.created", "contract", id, { clientId, title, documentSha256, version: 1 });
  return json({ id }, 201);
}

async function downloadContract(contractId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  const contract = await getContract(env, contractId);
  if (!contract || !canReadRecord(user, contract)) throw new ApiError(404, "contract_not_found", "Contratto non trovato.");
  const key = contract.signed_r2_key ?? contract.draft_r2_key;
  return r2Download(env, key, "application/pdf", await contractFilename(env, contract, contract.signed_r2_key ? "-firmado" : "", "pdf"));
}

async function downloadEvidence(contractId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  const contract = await getContract(env, contractId);
  if (!contract || !canReadRecord(user, contract) || !contract.evidence_r2_key) throw new ApiError(404, "evidence_not_found", "Evidenza di firma non trovata.");
  return r2Download(env, contract.evidence_r2_key, "application/json", await contractFilename(env, contract, "-evidencia-firma", "json"));
}

async function requestContractSignature(request: Request, contractId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  requireAuthConfiguration(env);
  const contract = await getContract(env, contractId);
  if (!contract || !canWriteRecord(user, contract)) throw new ApiError(404, "contract_not_found", "Contratto non trovato.");
  if (contract.status !== "draft" && contract.status !== "awaiting_signature") throw new ApiError(409, "invalid_contract_state", "Questo contratto non può essere inviato alla firma.");
  const body = await readJson<{ signerName?: string; signerEmail?: string }>(request);
  const signerName = cleanText(body.signerName, 120);
  const signerEmail = normalizeEmail(body.signerEmail);
  if (!signerName || !isEmail(signerEmail)) throw new ApiError(400, "invalid_signer", "Nome ed email del firmatario sono obbligatori.");

  const challenge = await createChallenge(env, signerEmail, "contract_sign", contract.id, user.id);
  try {
    if (challenge.code) await sendOtp(env, signerEmail, challenge.code, "Firma del contrato CRMVLC", `Código de confirmación para el contrato «${contract.title}»`);
    await env.DB.prepare("UPDATE contracts SET status = 'awaiting_signature', signer_name = ?, signer_email = ?, updated_at = ? WHERE id = ?")
      .bind(signerName, signerEmail, new Date().toISOString(), contract.id).run();
  } catch (error) {
    await env.DB.prepare("DELETE FROM auth_challenges WHERE id = ?").bind(challenge.id).run();
    throw error;
  }
  await appendAudit(env, request, user, "contract.signature_requested", "contract", contract.id, { signerEmail, challengeId: challenge.id });
  return json({ challengeId: challenge.id, expiresInMinutes: OTP_TTL_MINUTES });
}

async function completeContractSignature(request: Request, contractId: string, user: UserRow, env: RuntimeEnv, ctx: ExecutionContext): Promise<Response> {
  requireAuthConfiguration(env);
  const contract = await getContract(env, contractId);
  if (!contract || !canWriteRecord(user, contract)) throw new ApiError(404, "contract_not_found", "Contratto non trovato.");
  if (contract.status !== "awaiting_signature" || !contract.signer_email || !contract.signer_name) {
    throw new ApiError(409, "invalid_contract_state", "Richiedi prima il codice di firma.");
  }
  const body = await readJson<{ challengeId?: string; code?: string; signatureDataUrl?: string; agentConfirmed?: boolean }>(request);
  if (body.agentConfirmed !== true) throw new ApiError(400, "agent_confirmation_required", "L'agente deve confermare la presenza del firmatario.");
  const challengeId = String(body.challengeId ?? "");
  const code = String(body.code ?? "").replace(/\D/g, "");
  const challenge = await env.DB.prepare("SELECT id, email, purpose, subject_id, code_hash, expires_at, attempts, consumed_at FROM auth_challenges WHERE id = ? AND purpose = 'contract_sign' AND subject_id = ? AND email = ? LIMIT 1")
    .bind(challengeId, contract.id, contract.signer_email).first<ChallengeRow>();
  await assertChallenge(env, challenge, code);

  const signature = parseSignature(body.signatureDataUrl);
  const signatureSha256 = await sha256(signature);
  const signedAt = new Date().toISOString();
  const signatureKey = `contracts/${contract.id}/v${contract.version}/${challengeId}/signature.png`;
  const signedDocumentKey = `contracts/${contract.id}/v${contract.version}/${challengeId}/signed.pdf`;
  const evidenceKey = `contracts/${contract.id}/v${contract.version}/${challengeId}/evidence.json`;
  const evidenceBase = {
    schema: "vlc-os.contract-signature.v1",
    documentLanguage: "es",
    contractId: contract.id,
    contractVersion: contract.version,
    documentSha256: contract.document_sha256,
    signatureSha256,
    signer: { name: contract.signer_name, email: contract.signer_email, otpVerified: true },
    agent: { id: user.id, name: user.name, email: user.email, presenceConfirmed: true },
    signedAt,
    challengeId,
    userAgent: cleanOptionalText(request.headers.get("user-agent"), 300),
  };

  const original = await env.BUCKET.get(contract.draft_r2_key);
  if (!original) throw new ApiError(404, "file_not_found", "Il PDF originale non è disponibile.");
  const signedPdf = await buildSignedPdf(await original.arrayBuffer(), signature, evidenceBase);
  const signedDocumentSha256 = await sha256(signedPdf);
  const evidence = { ...evidenceBase, signedDocumentSha256 };
  const outboxId = crypto.randomUUID();
  const receiptSubject = "Copia del contrato firmado";
  const receiptBody = `La firma del contrato «${contract.title}» se registró el ${signedAt}. Se adjunta la copia firmada con el certificado de firma CRMVLC.`;

  await Promise.all([
    env.BUCKET.put(signatureKey, signature, { httpMetadata: { contentType: "image/png" }, customMetadata: { sha256: signatureSha256 } }),
    env.BUCKET.put(signedDocumentKey, signedPdf, { httpMetadata: { contentType: "application/pdf" }, customMetadata: { sha256: signedDocumentSha256, originalSha256: contract.document_sha256 } }),
    env.BUCKET.put(evidenceKey, JSON.stringify(evidence, null, 2), { httpMetadata: { contentType: "application/json" } }),
  ]);
  try {
    const results = await env.DB.batch([
      env.DB.prepare("UPDATE auth_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL").bind(signedAt, challengeId),
      env.DB.prepare("UPDATE contracts SET status = 'signed', signed_r2_key = ?, signature_r2_key = ?, evidence_r2_key = ?, signed_document_sha256 = ?, signature_sha256 = ?, signed_at = ?, updated_at = ? WHERE id = ? AND status = 'awaiting_signature'")
        .bind(signedDocumentKey, signatureKey, evidenceKey, signedDocumentSha256, signatureSha256, signedAt, signedAt, contract.id),
      env.DB.prepare("INSERT INTO email_outbox (id, kind, recipient, subject, body_text, attachment_r2_key, attachment_filename, status, attempts, next_attempt_at, created_at) VALUES (?, 'contract_receipt', ?, ?, ?, ?, ?, 'pending', 0, ?, ?)")
        .bind(outboxId, contract.signer_email, receiptSubject, receiptBody, signedDocumentKey, `${safeFilename(contract.title)}-firmado.pdf`, signedAt, signedAt),
    ]);
    if (Number(results[0].meta.changes ?? 0) !== 1 || Number(results[1].meta.changes ?? 0) !== 1) {
      throw new ApiError(409, "signature_already_completed", "La firma è già stata registrata.");
    }
  } catch (error) {
    ctx.waitUntil(Promise.all([env.BUCKET.delete(signatureKey), env.BUCKET.delete(signedDocumentKey), env.BUCKET.delete(evidenceKey)]).then(() => undefined));
    throw error;
  }
  await appendAudit(env, request, user, "contract.signed", "contract", contract.id, evidence);
  ctx.waitUntil(deliverOutboxMessage(env, outboxId));
  return json({ ok: true, signedAt, documentSha256: contract.document_sha256, signedDocumentSha256, signatureSha256 });
}

async function supersedeSignedContract(request: Request, contractId: string, user: UserRow, env: RuntimeEnv, ctx: ExecutionContext): Promise<Response> {
  const contract = await getContract(env, contractId);
  if (!contract || !canCancelSignedContract(user, contract)) throw new ApiError(403, "not_allowed", "Solo il Super Admin può annullare un contratto firmato.");
  const form = await readFormData(request);
  const file = requiredFile(form, "file", ["application/pdf"], MAX_CONTRACT_BYTES);
  const reason = cleanText(form.get("reason"), 500);
  const title = cleanText(form.get("title"), 160) || contract.title;
  requireSpanishDocumentConfirmation(form);
  if (!reason) throw new ApiError(400, "reason_required", "La motivazione dell'annullamento è obbligatoria.");

  const newId = crypto.randomUUID();
  const newVersion = contract.version + 1;
  const now = new Date().toISOString();
  const bytes = await file.arrayBuffer();
  await validatePdf(bytes);
  const documentSha256 = await sha256(bytes);
  const key = `contracts/${newId}/v${newVersion}/document.pdf`;
  await env.BUCKET.put(key, bytes, { httpMetadata: { contentType: "application/pdf" }, customMetadata: { sha256: documentSha256, supersedes: contract.id } });
  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE contracts SET status = 'cancelled', cancelled_reason = ?, cancelled_at = ?, cancelled_by = ?, updated_at = ? WHERE id = ? AND status = 'signed'")
        .bind(reason, now, user.id, now, contract.id),
      env.DB.prepare("INSERT INTO contracts (id, client_id, template_id, title, status, owner_user_id, island, draft_r2_key, document_sha256, version, parent_contract_id, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(newId, contract.client_id, contract.template_id, title, contract.owner_user_id, contract.island, key, documentSha256, newVersion, contract.id, user.id, now, now),
    ]);
  } catch (error) {
    ctx.waitUntil(env.BUCKET.delete(key));
    throw error;
  }
  await appendAudit(env, request, user, "contract.cancelled_and_superseded", "contract", contract.id, { reason, newContractId: newId, newVersion, documentSha256 });
  return json({ id: newId, version: newVersion }, 201);
}

async function updateContractNotes(request: Request, contractId: string, user: UserRow, env: RuntimeEnv): Promise<Response> {
  const contract = await getContract(env, contractId);
  if (!contract || !canWriteRecord(user, contract)) throw new ApiError(404, "contract_not_found", "Contratto non trovato.");
  const body = await readJson<{ notes?: string }>(request);
  const notes = cleanOptionalText(body.notes, 4000);
  await env.DB.prepare("UPDATE contracts SET notes = ?, updated_at = ? WHERE id = ?").bind(notes, new Date().toISOString(), contract.id).run();
  await appendAudit(env, request, user, "contract.notes_updated", "contract", contract.id, { hasNotes: Boolean(notes) });
  return json({ ok: true, notes });
}

async function updateContractData(request: Request, contractId: string, user: UserRow, env: RuntimeEnv, ctx: ExecutionContext): Promise<Response> {
  const contract = await getContract(env, contractId);
  if (!contract || !canWriteRecord(user, contract)) throw new ApiError(404, "contract_not_found", "Contratto non trovato.");
  if (contract.status !== "draft") throw new ApiError(409, "invalid_contract_state", "Solo le bozze possono essere modificate.");
  if (!contract.contract_data_json) {
    throw new ApiError(409, "not_editable", "Questo contratto è un PDF caricato manualmente: cancella la bozza e ricaricala per correggerla.");
  }
  let existing: Record<string, unknown>;
  try {
    existing = JSON.parse(contract.contract_data_json);
  } catch {
    throw new ApiError(500, "corrupt_contract_data", "Dati contrattuali non leggibili.");
  }

  const body = await readJson<Record<string, unknown>>(request);
  const customerCompany = cleanText(body.customerCompany, 160);
  const taxId = cleanText(body.taxId, 40);
  const fiscalAddress = cleanText(body.fiscalAddress, 300);
  const billingEmail = normalizeEmail(body.billingEmail);
  const legalSignerName = cleanText(body.legalSignerName, 120);
  const legalSignerRole = cleanText(body.legalSignerRole, 120);
  const customerPhone = normalizePhone(body.customerPhone);
  const campaignStartDate = strictDateKey(body.campaignStartDate);
  const destinationUrl = cleanText(body.destinationUrl, 500);
  const printEdition = cleanText(body.printEdition, 120);
  const printRun = positiveInteger(body.printRun, 10_000_000);
  const distribution = cleanText(body.distribution, 500);
  const complimentaryNote = cleanOptionalText(body.complimentaryNote, 500);
  if (!customerCompany || !taxId || !fiscalAddress || !isEmail(billingEmail) || !legalSignerName || !legalSignerRole || !customerPhone || !printEdition || !distribution) {
    throw new ApiError(400, "contract_data_incomplete", "Completa tutti i dati fiscali, del firmatario e della campagna.");
  }
  let parsedDestination: URL;
  try {
    parsedDestination = new URL(destinationUrl);
  } catch {
    throw new ApiError(400, "invalid_destination_url", "Inserisci un URL di destinazione completo, ad esempio https://azienda.es.");
  }
  if (!["http:", "https:"].includes(parsedDestination.protocol)) {
    throw new ApiError(400, "invalid_destination_url", "L'URL di destinazione deve iniziare con http:// o https://.");
  }

  let months = Number(existing.months ?? 1);
  let productFields: Record<string, unknown> = {};
  if (body.items !== undefined) {
    // Solo le bozze: prodotti, quantita e durata si possono cambiare; i prezzi restano congelati
    // a meno che la riga chieda esplicitamente di allinearsi al listino attuale.
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 30) {
      throw new ApiError(400, "invalid_contract_items", "Il contratto deve contenere da 1 a 30 prodotti.");
    }
    months = body.months !== undefined ? positiveInteger(body.months, 36) : months;
    const existingItems = (Array.isArray(existing.items) ? existing.items : []) as Array<Record<string, unknown>>;
    const seenCodes = new Set<string>();
    const lines: Array<{ code: string; name: string; dimensions: string; monthlyPriceCents: number; pricingModel: string; quantity: number; complimentary: boolean }> = [];
    for (const raw of body.items) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ApiError(400, "invalid_contract_items", "Prodotto non valido.");
      const entry = raw as Record<string, unknown>;
      const quantity = positiveInteger(entry.quantity, 99);
      const code = cleanText(entry.code, 100);
      const priceItemId = cleanText(entry.priceItemId, 100);
      const refresh = entry.refresh === true;
      const current = existingItems.find((item) => item.code === code);
      let catalogRow: PriceItemRow | null = null;
      if (priceItemId) {
        catalogRow = await env.DB.prepare(`SELECT ${PRICE_ITEM_COLUMNS} FROM price_items WHERE id = ? AND active = 1 LIMIT 1`).bind(priceItemId).first<PriceItemRow>();
        if (!catalogRow) throw new ApiError(400, "invalid_contract_items", "Prodotto non presente nel listino attivo.");
      } else if (refresh) {
        catalogRow = await env.DB.prepare(`SELECT ${PRICE_ITEM_COLUMNS} FROM price_items WHERE code = ? LIMIT 1`).bind(code).first<PriceItemRow>();
        if (!catalogRow) throw new ApiError(400, "invalid_contract_items", `Il prodotto ${code} non esiste più nel listino.`);
      } else if (!current) {
        throw new ApiError(400, "invalid_contract_items", "Prodotto non presente nel contratto.");
      }
      const complimentary = entry.complimentary === true;
      if (complimentary && !(current?.complimentary === true)) {
        const giftCheck = catalogRow ?? await env.DB.prepare(`SELECT ${PRICE_ITEM_COLUMNS} FROM price_items WHERE code = ? LIMIT 1`).bind(code).first<PriceItemRow>();
        if (!giftCheck || giftCheck.giftable !== 1) throw new ApiError(400, "not_giftable", `${giftCheck?.name ?? code} non può essere offerto in omaggio.`);
      }
      const line = catalogRow
        ? { code: catalogRow.code, name: catalogRow.name, dimensions: catalogRow.dimensions, monthlyPriceCents: catalogRow.monthly_price_cents, pricingModel: catalogRow.pricing_model ?? "per_issue", quantity, complimentary }
        : { code: String(current?.code), name: String(current?.name), dimensions: String(current?.dimensions), monthlyPriceCents: Number(current?.monthlyPriceCents), pricingModel: String(current?.pricingModel ?? "per_issue"), quantity, complimentary };
      if (!catalogRow) {
        // Il prezzo resta quello concordato, ma nome e descrizione seguono il listino attuale (es. traduzione in spagnolo).
        const labels = await env.DB.prepare("SELECT name, dimensions FROM price_items WHERE code = ? LIMIT 1").bind(code).first<{ name: string; dimensions: string }>();
        if (labels) { line.name = labels.name; line.dimensions = labels.dimensions; }
      }
      if (seenCodes.has(line.code)) throw new ApiError(400, "invalid_contract_items", "Ogni prodotto può comparire una sola volta.");
      seenCodes.add(line.code);
      lines.push(line);
    }
    const totals = calculateQuoteTotals(lines, months, Number(existing.taxRateBps ?? 0), Number(existing.discountBps ?? 0));
    productFields = {
      months,
      items: totals.lines.map((line) => ({ code: line.code, name: line.name, dimensions: line.dimensions, monthlyPriceCents: line.monthlyPriceCents, quantity: line.quantity, months: line.months, pricingModel: line.pricingModel, complimentary: line.complimentary, lineSubtotalCents: line.lineSubtotalCents })),
      subtotalCents: totals.subtotalCents,
      discountCents: totals.discountCents,
      netCents: totals.netCents,
      taxCents: totals.taxCents,
      totalCents: totals.totalCents,
      itemsEditedAt: new Date().toISOString(),
    };
  }
  const campaignEndDate = contractEndDate(campaignStartDate, months);
  const contractData = {
    ...existing,
    ...productFields,
    customerCompany,
    customerPhone,
    taxId,
    fiscalAddress,
    billingEmail,
    legalSignerName,
    legalSignerRole,
    campaignStartDate,
    campaignEndDate,
    destinationUrl: parsedDestination.toString(),
    printEdition,
    printRun,
    distribution,
    complimentaryNote,
    generatedAt: new Date().toISOString(),
  };
  const pdfBytes = await buildContractPdf(contractData);
  const documentSha256 = await sha256(pdfBytes);
  await env.BUCKET.put(contract.draft_r2_key, pdfBytes, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { sha256: documentSha256, updatedBy: user.id },
  });
  const now = new Date().toISOString();
  const result = await env.DB.prepare("UPDATE contracts SET document_sha256 = ?, contract_data_json = ?, updated_at = ? WHERE id = ? AND status = 'draft'")
    .bind(documentSha256, JSON.stringify(contractData), now, contract.id).run();
  if (Number(result.meta.changes ?? 0) !== 1) throw new ApiError(409, "invalid_contract_state", "Solo le bozze possono essere modificate.");
  await env.DB.prepare("UPDATE clients SET phone = ?, tax_id = ?, fiscal_address = ?, billing_email = ?, legal_signer_name = ?, legal_signer_role = ?, version = version + 1, updated_at = ? WHERE id = ?")
    .bind(customerPhone, taxId, fiscalAddress, billingEmail, legalSignerName, legalSignerRole, now, contract.client_id).run();
  await appendAudit(env, request, user, "contract.data_updated", "contract", contract.id, { documentSha256, contractData });
  return json({ ok: true, documentSha256 });
}

async function deleteDraftContract(request: Request, contractId: string, user: UserRow, env: RuntimeEnv, ctx: ExecutionContext): Promise<Response> {
  const contract = await getContract(env, contractId);
  if (!contract || !canWriteRecord(user, contract)) throw new ApiError(404, "contract_not_found", "Contratto non trovato.");
  if (contract.status !== "draft") throw new ApiError(409, "invalid_contract_state", "Solo le bozze possono essere cancellate.");
  if (contract.quote_id) {
    throw new ApiError(409, "quote_linked_contract", "Questo contratto è collegato a un preventivo e il preventivo non è cancellabile: correggi i dati invece di cancellare la bozza.");
  }
  await env.DB.prepare("INSERT INTO r2_deletion_queue (r2_key, source, created_at, attempts) VALUES (?, 'contract_draft_deleted', ?, 0)")
    .bind(contract.draft_r2_key, new Date().toISOString()).run();
  const result = await env.DB.prepare("DELETE FROM contracts WHERE id = ? AND status = 'draft'").bind(contract.id).run();
  if (Number(result.meta.changes ?? 0) !== 1) throw new ApiError(409, "invalid_contract_state", "Solo le bozze possono essere cancellate.");
  await appendAudit(env, request, user, "contract.draft_deleted", "contract", contract.id, { title: contract.title });
  return json({ ok: true });
}

async function ensureBootstrapAdmin(env: RuntimeEnv): Promise<void> {
  const email = normalizeEmail(env.ADMIN_EMAIL);
  if (!email) return;
  const existing = await env.DB.prepare("SELECT id FROM users LIMIT 1").first();
  if (existing) return;
  const now = new Date().toISOString();
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, email, name, role, island, active, created_at, updated_at) VALUES (?, ?, ?, 'super_admin', NULL, 1, ?, ?)")
    .bind(crypto.randomUUID(), email, cleanText(env.ADMIN_NAME, 120) || "CRMVLC Super Admin", now, now).run();
}

async function ensureDemoAccount(env: RuntimeEnv): Promise<UserRow> {
  const email = normalizeEmail(env.DEMO_EMAIL);
  let user = await env.DB.prepare("SELECT id, email, name, phone, language, role, island, sales_manager_id, active FROM users WHERE email = ? LIMIT 1")
    .bind(email).first<UserRow>();
  const now = new Date().toISOString();

  if (!user) {
    const id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO users (id, email, name, role, island, active, created_at, updated_at) VALUES (?, ?, 'Demo Super Admin', 'super_admin', NULL, 1, ?, ?)")
      .bind(id, email, now, now).run();
    user = { id, email, name: "Demo Super Admin", phone: null, role: "super_admin", island: null, active: 1 };
  } else if (user.role !== "super_admin" || user.active !== 1) {
    await env.DB.prepare("UPDATE users SET name = 'Demo Super Admin', role = 'super_admin', island = NULL, active = 1, updated_at = ? WHERE id = ?")
      .bind(now, user.id).run();
    user = { ...user, name: "Demo Super Admin", role: "super_admin", island: null, active: 1 };
  }

  return user;
}

async function requireUser(request: Request, env: RuntimeEnv, ctx: ExecutionContext): Promise<AuthenticatedUser> {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) throw new ApiError(401, "authentication_required", "Accedi per continuare.");
  const sessionId = await sha256(token);
  const now = new Date().toISOString();
  const sessionActor = await env.DB.prepare(
    "SELECT u.id, u.email, u.name, u.phone, u.language, u.role, u.island, u.sales_manager_id, u.active, s.totp_verified_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ? AND u.active = 1 LIMIT 1",
  ).bind(sessionId, now).first<UserRow>();
  if (!sessionActor) throw new ApiError(401, "session_expired", "Sessione scaduta. Accedi nuovamente.");
  ctx.waitUntil(env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").bind(now, sessionId).run().then(() => undefined));

  const authenticatedActor: AuthenticatedUser = { ...sessionActor, sessionActor, impersonation: null };
  const impersonationToken = cookieValue(request, IMPERSONATION_COOKIE);
  if (!impersonationToken || !canImpersonateUsers(sessionActor)) return authenticatedActor;
  const stoppingImpersonation = new URL(request.url).pathname === "/api/admin/impersonation/stop";
  if (!env.AUTH_SECRET) {
    if (stoppingImpersonation) return authenticatedActor;
    throw new ApiError(503, "auth_not_configured", "La chiave di autenticazione non è configurata.");
  }

  const claims = await verifyImpersonationToken(env.AUTH_SECRET, impersonationToken);
  if (!claims || claims.actorId !== sessionActor.id) {
    if (stoppingImpersonation) return authenticatedActor;
    throw new ApiError(409, "impersonation_expired", "La modalità operativa è scaduta. Torna alla dashboard Super Admin e riaprila.");
  }
  const target = await env.DB.prepare(
    "SELECT id, email, name, phone, language, role, island, sales_manager_id, active FROM users WHERE id = ? AND active = 1 LIMIT 1",
  ).bind(claims.targetId).first<UserRow>();
  if (!target || !["sales", "distributor"].includes(target.role)) {
    if (stoppingImpersonation) return authenticatedActor;
    throw new ApiError(409, "impersonation_target_unavailable", "L’utente operativo non è più disponibile. Torna alla dashboard Super Admin.");
  }

  return {
    ...target,
    sessionActor,
    impersonation: {
      startedAt: new Date(claims.startedAt * 1000).toISOString(),
      expiresAt: new Date(claims.expiresAt * 1000).toISOString(),
    },
  };
}

async function createChallenge(env: RuntimeEnv, email: string, purpose: "login" | "contract_sign", subjectId: string | null, requestedBy: string | null) {
  if (!env.AUTH_SECRET) throw new ApiError(503, "auth_not_configured", "La chiave di autenticazione non è configurata.");
  const recent = await env.DB.prepare(
    "SELECT id, created_at FROM auth_challenges WHERE email = ? AND purpose = ? AND ((subject_id = ?) OR (subject_id IS NULL AND ? IS NULL)) AND consumed_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1",
  ).bind(email, purpose, subjectId, subjectId, new Date().toISOString()).first<{ id: string; created_at: string }>();
  if (recent && Date.now() - Date.parse(recent.created_at) < 60_000) return { id: recent.id, code: null };
  const id = crypto.randomUUID();
  const code = randomOtp();
  const codeHash = await otpHash(env.AUTH_SECRET, id, code);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MINUTES * 60 * 1000).toISOString();
  await env.DB.batch([
    env.DB.prepare("UPDATE auth_challenges SET consumed_at = ? WHERE email = ? AND purpose = ? AND consumed_at IS NULL")
      .bind(now.toISOString(), email, purpose),
    env.DB.prepare("INSERT INTO auth_challenges (id, email, purpose, subject_id, code_hash, expires_at, attempts, requested_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)")
      .bind(id, email, purpose, subjectId, codeHash, expiresAt, requestedBy, now.toISOString()),
  ]);
  return { id, code };
}

async function assertChallenge(env: RuntimeEnv, challenge: ChallengeRow | null, code: string): Promise<void> {
  if (!challenge || challenge.consumed_at || challenge.attempts >= 5 || Date.parse(challenge.expires_at) <= Date.now()) {
    throw new ApiError(400, "invalid_otp", "Il codice è errato o scaduto.");
  }
  if (!env.AUTH_SECRET || code.length !== 6) throw new ApiError(400, "invalid_otp", "Il codice è errato o scaduto.");
  const candidate = await otpHash(env.AUTH_SECRET, challenge.id, code);
  if (!timingSafeEqualHex(candidate, challenge.code_hash)) {
    await env.DB.prepare("UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = ?").bind(challenge.id).run();
    throw new ApiError(400, "invalid_otp", "Il codice è errato o scaduto.");
  }
}

async function appendAudit(
  env: RuntimeEnv,
  request: Request,
  actor: UserRow | AuthenticatedUser | string | null,
  action: string,
  entityType: string,
  entityId: string,
  payload: unknown,
): Promise<void> {
  await (await prepareAudit(env, request, actor, action, entityType, entityId, payload)).run();
}

async function prepareAudit(
  env: RuntimeEnv,
  request: Request,
  actor: UserRow | AuthenticatedUser | string | null,
  action: string,
  entityType: string,
  entityId: string,
  payload: unknown,
  afterMutation = false,
): Promise<D1PreparedStatement> {
  const authenticated = typeof actor === "object" && actor !== null && "sessionActor" in actor ? actor as AuthenticatedUser : null;
  const actorUserId = typeof actor === "string" || actor === null ? actor : authenticated?.sessionActor.id ?? actor.id;
  const auditedPayload = authenticated?.impersonation
    ? withImpersonationAudit(payload, authenticated)
    : payload;
  const payloadJson = stableJson(auditedPayload);
  const payloadSha256 = await sha256(payloadJson);
  const rawIp = request.headers.get("cf-connecting-ip");
  const ipHash = rawIp ? await sha256(`${env.AUTH_SECRET ?? "vlc"}:${rawIp}`) : null;
  // When the audit is appended to a D1 batch, only record a successful mutation.
  return env.DB.prepare(`INSERT INTO audit_events (id, actor_user_id, action, entity_type, entity_id, payload_json, payload_sha256, ip_hash, user_agent, created_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${afterMutation ? " WHERE changes() > 0" : ""}`)
    .bind(crypto.randomUUID(), actorUserId, action, entityType, entityId, payloadJson, payloadSha256, ipHash, cleanOptionalText(request.headers.get("user-agent"), 300), new Date().toISOString());
}

function withImpersonationAudit(payload: unknown, user: AuthenticatedUser): Record<string, unknown> {
  const base = payload !== null && typeof payload === "object" && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : { value: payload };
  return {
    ...base,
    impersonation: {
      actorUserId: user.sessionActor.id,
      actorName: user.sessionActor.name,
      effectiveUserId: user.id,
      effectiveUserName: user.name,
      effectiveRole: user.role,
      startedAt: user.impersonation?.startedAt ?? null,
    },
  };
}

async function sendOtp(env: RuntimeEnv, to: string, code: string, subject: string, intro: string): Promise<void> {
  if (!env.EMAIL_FROM) throw new ApiError(503, "email_not_configured", "Il mittente email non è configurato.");
  await env.EMAIL.send({
    from: { name: "CRMVLC", email: env.EMAIL_FROM },
    to,
    subject,
    text: `${intro}. Código: ${code}. Caduca en ${OTP_TTL_MINUTES} minutos. Si no has solicitado esta operación, ignora el mensaje.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto"><h2>CRMVLC</h2><p>${escapeHtml(intro)}.</p><p style="font-size:32px;font-weight:700;letter-spacing:8px">${code}</p><p>El código caduca en ${OTP_TTL_MINUTES} minutos.</p><p style="color:#667085">Si no has solicitado esta operación, ignora el mensaje.</p></div>`,
  });
}

export async function processEmailOutbox(env: RuntimeEnv): Promise<void> {
  if (!env.DB || !env.BUCKET || !env.EMAIL || !env.EMAIL_FROM) return;
  const pending = await env.DB.prepare(
    "SELECT id, recipient, subject, body_text, attachment_r2_key, attachment_filename, attempts FROM email_outbox WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY created_at LIMIT 10",
  ).bind(new Date().toISOString()).all<EmailOutboxRow>();
  await Promise.all(pending.results.map((message) => deliverOutboxMessage(env, message.id)));
}

export async function processR2DeletionQueue(env: RuntimeEnv): Promise<void> {
  let objects: { r2_key: string }[];
  try {
    objects = (await env.DB.prepare(
      "SELECT r2_key FROM r2_deletion_queue WHERE attempts < 20 ORDER BY created_at ASC LIMIT 50",
    ).all<{ r2_key: string }>()).results;
  } catch (error) {
    // Deployments created before the cleanup migration do not have the queue yet.
    if (String(error).toLowerCase().includes("no such table")) return;
    throw error;
  }

  for (const object of objects) {
    try {
      await env.BUCKET.delete(object.r2_key);
      await env.DB.prepare("DELETE FROM r2_deletion_queue WHERE r2_key = ?")
        .bind(object.r2_key).run();
    } catch (error) {
      await env.DB.prepare(
        "UPDATE r2_deletion_queue SET attempts = attempts + 1, last_error = ? WHERE r2_key = ?",
      ).bind(cleanText(error instanceof Error ? error.message : String(error), 1000), object.r2_key).run();
    }
  }
}

export async function cleanupExpiredAuthState(env: RuntimeEnv): Promise<void> {
  if (!env.DB) return;
  const now = new Date().toISOString();
  await Promise.all([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(now).run(),
    env.DB.prepare("DELETE FROM auth_flow_tokens WHERE consumed_at IS NULL AND expires_at < ?").bind(now).run(),
    env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at < ?").bind(now).run(),
  ]);
}

async function deliverOutboxMessage(env: RuntimeEnv, messageId: string): Promise<void> {
  const message = await env.DB.prepare(
    "SELECT id, recipient, subject, body_text, attachment_r2_key, attachment_filename, attempts FROM email_outbox WHERE id = ? AND status = 'pending' LIMIT 1",
  ).bind(messageId).first<EmailOutboxRow>();
  if (!message) return;

  try {
    if (!env.EMAIL_FROM) throw new Error("EMAIL_FROM is not configured");
    const attachments: Array<{ filename: string; type: string; disposition: "attachment"; content: ArrayBuffer }> = [];
    if (message.attachment_r2_key && message.attachment_filename) {
      const object = await env.BUCKET.get(message.attachment_r2_key);
      if (!object) throw new Error("Contract attachment is missing");
      attachments.push({
        filename: safeFilename(message.attachment_filename),
        type: "application/pdf",
        disposition: "attachment",
        content: await object.arrayBuffer(),
      });
    }
    await env.EMAIL.send({
      from: { name: "CRMVLC", email: env.EMAIL_FROM },
      to: message.recipient,
      subject: message.subject,
      text: message.body_text,
      attachments,
    });
    await env.DB.prepare("UPDATE email_outbox SET status = 'sent', sent_at = ?, last_error = NULL WHERE id = ? AND status = 'pending'")
      .bind(new Date().toISOString(), message.id).run();
  } catch (error) {
    const attempts = message.attempts + 1;
    const status = attempts >= 5 ? "dead" : "pending";
    const delayMinutes = Math.min(60, 5 * (2 ** Math.max(0, attempts - 1)));
    const nextAttemptAt = new Date(Date.now() + delayMinutes * 60_000).toISOString();
    const reason = cleanText(error instanceof Error ? error.message : "unknown", 500);
    await env.DB.prepare("UPDATE email_outbox SET status = ?, attempts = ?, next_attempt_at = ?, last_error = ? WHERE id = ? AND status = 'pending'")
      .bind(status, attempts, nextAttemptAt, reason, message.id).run();
    console.error(JSON.stringify({ level: "error", event: "email_outbox_delivery_failed", messageId: message.id, attempts, status, reason }));
  }
}

async function getClient(env: RuntimeEnv, id: string): Promise<ClientRow | null> {
  return env.DB.prepare("SELECT c.*, owner.sales_manager_id AS owner_sales_manager_id FROM clients c JOIN users owner ON owner.id = c.owner_user_id WHERE c.id = ? AND c.archived_at IS NULL LIMIT 1").bind(id).first<ClientRow>();
}

async function getContract(env: RuntimeEnv, id: string): Promise<ContractRow | null> {
  return env.DB.prepare("SELECT ct.*, owner.sales_manager_id AS owner_sales_manager_id FROM contracts ct JOIN users owner ON owner.id = ct.owner_user_id WHERE ct.id = ? LIMIT 1").bind(id).first<ContractRow>();
}

async function getDelivery(env: RuntimeEnv, id: string): Promise<DeliveryRow | null> {
  return env.DB.prepare("SELECT * FROM deliveries WHERE id = ? LIMIT 1").bind(id).first<DeliveryRow>();
}

async function getQuote(env: RuntimeEnv, id: string): Promise<QuoteRow | null> {
  return env.DB.prepare("SELECT q.*, owner.sales_manager_id AS owner_sales_manager_id FROM quotes q JOIN users owner ON owner.id = q.owner_user_id WHERE q.id = ? LIMIT 1").bind(id).first<QuoteRow>();
}

async function resolveOwner(env: RuntimeEnv, actor: UserRow, requestedOwner: string, island: string): Promise<string> {
  if (actor.role === "sales") return actor.id;
  const owner = await env.DB.prepare("SELECT id, email, name, phone, role, island, sales_manager_id, active FROM users WHERE id = ? AND active = 1 LIMIT 1")
    .bind(requestedOwner).first<UserRow>();
  if (!owner || !canAssignClientOwner(actor, owner)) {
    throw new ApiError(403, "owner_not_allowed", actor.role === "sales_manager"
      ? "Puoi assegnare clienti soltanto ai Sales attivi del tuo team."
      : "Seleziona un Sales attivo autorizzato.");
  }
  if (owner.island !== island) throw new ApiError(400, "owner_island_mismatch", "Il responsabile del cliente deve appartenere alla stessa isola.");
  return owner.id;
}

async function validateSalesManager(env: RuntimeEnv, requestedManagerId: string | null, island: string): Promise<string | null> {
  if (!requestedManagerId) return null;
  const manager = await env.DB.prepare("SELECT id, role, island, active FROM users WHERE id = ? LIMIT 1")
    .bind(requestedManagerId).first<UserRow>();
  if (!manager || manager.role !== "sales_manager" || manager.active !== 1) {
    throw new ApiError(400, "invalid_sales_manager", "Seleziona un Sales Manager attivo.");
  }
  if (manager.island !== island) {
    throw new ApiError(400, "manager_island_mismatch", "Sales e Sales Manager devono appartenere alla stessa isola.");
  }
  return manager.id;
}

async function r2Download(env: RuntimeEnv, key: string, contentType: string, filename: string): Promise<Response> {
  const object = await env.BUCKET.get(key);
  if (!object) throw new ApiError(404, "file_not_found", "File non trovato.");
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("content-type", contentType);
  headers.set("content-disposition", `attachment; filename="${safeFilename(filename)}"`);
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "private, no-store");
  return new Response(object.body, { headers });
}

async function validatePdf(bytes: ArrayBuffer): Promise<void> {
  try {
    await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
  } catch {
    throw new ApiError(400, "invalid_pdf", "Il PDF non è valido o è protetto da password.");
  }
}

async function buildSignedPdf(original: ArrayBuffer, signature: Uint8Array, evidence: {
  contractId: string;
  contractVersion: number;
  documentSha256: string;
  signatureSha256: string;
  signer: { name: string; email: string; otpVerified: boolean };
  agent: { id: string; name: string; email: string; presenceConfirmed: boolean };
  signedAt: string;
}): Promise<Uint8Array> {
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(original, { ignoreEncryption: false, updateMetadata: false });
  } catch {
    throw new ApiError(400, "invalid_pdf", "Il PDF non può essere completato con la firma.");
  }
  const [font, bold, signatureImage] = await Promise.all([
    pdf.embedFont(StandardFonts.Helvetica),
    pdf.embedFont(StandardFonts.HelveticaBold),
    pdf.embedPng(signature),
  ]);
  const page = pdf.addPage([595.28, 841.89]);
  const dark = rgb(0.06, 0.16, 0.26);
  const muted = rgb(0.36, 0.43, 0.49);
  page.drawText("CRMVLC", { x: 48, y: 785, size: 11, font: bold, color: rgb(0.9, 0.3, 0.23) });
  page.drawText("CERTIFICADO DE FIRMA", { x: 48, y: 748, size: 22, font: bold, color: dark });
  page.drawText("Anexo integrante del documento contractual", { x: 48, y: 726, size: 10, font, color: muted });
  page.drawLine({ start: { x: 48, y: 704 }, end: { x: 547, y: 704 }, thickness: 1, color: rgb(0.85, 0.88, 0.9) });
  const rows = [
    ["Contrato", `${evidence.contractId} · version ${evidence.contractVersion}`],
    ["Firmante", `${evidence.signer.name} · ${evidence.signer.email}`],
    ["Verificacion de identidad", "Codigo OTP por email verificado"],
    ["Confirmacion del agente", `${evidence.agent.name} · ${evidence.agent.email}`],
    ["Fecha UTC", evidence.signedAt],
  ];
  let y = 666;
  for (const [label, value] of rows) {
    page.drawText(label, { x: 48, y, size: 9, font: bold, color: muted });
    page.drawText(pdfSafeText(value), { x: 170, y, size: 10, font, color: dark, maxWidth: 365 });
    y -= 28;
  }
  page.drawText("Firma capturada en el dispositivo", { x: 48, y: 500, size: 9, font: bold, color: muted });
  const scale = Math.min(300 / signatureImage.width, 105 / signatureImage.height);
  page.drawRectangle({ x: 48, y: 360, width: 499, height: 125, borderWidth: 1, borderColor: rgb(0.78, 0.82, 0.85) });
  page.drawImage(signatureImage, { x: 68, y: 370, width: signatureImage.width * scale, height: signatureImage.height * scale });
  page.drawText("Huellas criptograficas SHA-256", { x: 48, y: 326, size: 9, font: bold, color: muted });
  page.drawText(`Documento original: ${evidence.documentSha256}`, { x: 48, y: 304, size: 7.5, font, color: dark, maxWidth: 499 });
  page.drawText(`Firma: ${evidence.signatureSha256}`, { x: 48, y: 286, size: 7.5, font, color: dark, maxWidth: 499 });
  page.drawText("El documento original, la firma y el registro de auditoria se conservan por separado y no pueden modificarse mediante la aplicacion.", { x: 48, y: 240, size: 8.5, font, color: muted, maxWidth: 499, lineHeight: 13 });
  page.drawText(`Generado por CRMVLC · ${evidence.contractId}`, { x: 48, y: 48, size: 7.5, font, color: muted });
  pdf.setTitle(`CRMVLC - contrato ${evidence.contractId}`);
  pdf.setSubject("Contrato con certificado de firma OTP y confirmacion del agente");
  pdf.setProducer("CRMVLC");
  return pdf.save({ useObjectStreams: true });
}

function pdfSafeText(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

function requireAuthConfiguration(env: RuntimeEnv): void {
  if (!env.DB || !env.EMAIL || !env.AUTH_SECRET || !env.EMAIL_FROM) {
    throw new ApiError(503, "service_not_configured", "Email e autenticazione non sono ancora configurate per l'uso reale.");
  }
}

function requireSuperAdmin(user: UserRow): void {
  if (user.role !== "super_admin") throw new ApiError(403, "super_admin_required", "Operazione riservata al Super Admin.");
}

function requireDiscountCampaignManager(user: UserRow): void {
  if (!canManageDiscountCampaigns(user)) {
    throw new ApiError(403, "discount_campaign_manager_required", "Solo Super Admin e Admin possono gestire le campagne promozionali.");
  }
}

function requireUserManager(user: UserRow): void {
  if (user.role !== "super_admin" && user.role !== "admin") {
    throw new ApiError(403, "user_manager_required", "Operazione riservata alla gestione utenti.");
  }
}

function requirePodcastManager(user: UserRow): void {
  if (!canManagePodcastCalendar(user)) {
    throw new ApiError(403, "podcast_manager_required", "Solo Super Admin e Admin possono gestire il calendario podcast.");
  }
}

function isGlobalOperator(user: UserRow): boolean {
  return user.role === "super_admin" || user.role === "admin";
}

function verifySameOrigin(request: Request, url: URL): void {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) throw new ApiError(403, "invalid_origin", "Origine della richiesta non valida.");
}

async function readJson<T>(request: Request): Promise<T> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_JSON_BYTES) throw new ApiError(413, "payload_too_large", "Richiesta troppo grande.");
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) throw new ApiError(415, "json_required", "Invia dati JSON.");
  try {
    return await request.json<T>();
  } catch {
    throw new ApiError(400, "invalid_json", "Dati JSON non validi.");
  }
}

async function readFormData(request: Request): Promise<FormData> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_UPLOAD_BYTES + 512_000) throw new ApiError(413, "payload_too_large", "Il file supera il limite di 8 MB.");
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("multipart/form-data")) throw new ApiError(415, "form_required", "Invia un modulo con file.");
  return request.formData();
}

function requiredFile(form: FormData, key: string, allowedTypes: string[], maxBytes = MAX_UPLOAD_BYTES): File {
  const value = form.get(key);
  if (!(value instanceof File) || value.size === 0) throw new ApiError(400, "file_required", "Seleziona un file.");
  if (value.size > maxBytes) throw new ApiError(413, "file_too_large", `Il file supera il limite di ${(maxBytes / 1_000_000).toFixed(1)} MB.`);
  if (!allowedTypes.includes(value.type)) throw new ApiError(415, "invalid_file_type", "Formato file non supportato.");
  return value;
}

function requireSpanishDocumentConfirmation(form: FormData): void {
  if (form.get("documentLanguage") !== "es") {
    throw new ApiError(400, "spanish_document_required", "Confirma que el documento está redactado exclusivamente en español.");
  }
}

function parseSignature(value: unknown): Uint8Array {
  const dataUrl = String(value ?? "");
  const prefix = "data:image/png;base64,";
  if (!dataUrl.startsWith(prefix)) throw new ApiError(400, "invalid_signature", "Firma non valida.");
  try {
    const binary = atob(dataUrl.slice(prefix.length));
    if (!binary.length || binary.length > MAX_SIGNATURE_BYTES) throw new ApiError(413, "signature_too_large", "La firma supera il limite consentito.");
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, "invalid_signature", "Firma non valida.");
  }
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function apiError(error: ApiError): Response {
  return json({ error: { code: error.code, message: error.message } }, error.status);
}

function publicUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    language: user.language ?? "es",
    role: user.role,
    island: user.island,
    sales_manager_id: user.sales_manager_id ?? null,
    sales_manager_name: user.sales_manager_name ?? null,
  };
}

function cookieValue(request: Request, name: string): string | null {
  const cookie = request.headers.get("cookie") ?? "";
  for (const item of cookie.split(";")) {
    const [key, ...parts] = item.trim().split("=");
    if (key === name) return decodeURIComponent(parts.join("="));
  }
  return null;
}

function sessionCookie(token: string, request: Request, maxAge: number): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function clearSessionCookie(request: Request): string {
  return sessionCookie("", request, 0);
}

function impersonationCookie(token: string, request: Request, maxAge: number): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${IMPERSONATION_COOKIE}=${encodeURIComponent(token)}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

function clearImpersonationCookie(request: Request): string {
  return impersonationCookie("", request, 0);
}

function randomToken(bytes: number): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function randomOtp(): string {
  const limit = 0x1_0000_0000 - (0x1_0000_0000 % 1_000_000);
  const sample = new Uint32Array(1);
  do crypto.getRandomValues(sample); while (sample[0] >= limit);
  return String(sample[0] % 1_000_000).padStart(6, "0");
}

async function otpHash(secret: string, challengeId: string, code: string): Promise<string> {
  return sha256(`${secret}\n${challengeId}\n${code}`);
}

async function sha256(value: string | ArrayBuffer | Uint8Array): Promise<string> {
  const source = typeof value === "string" ? textEncoder.encode(value) : value instanceof Uint8Array ? value : new Uint8Array(value);
  const data = new Uint8Array(source.byteLength);
  data.set(source);
  const digest = await crypto.subtle.digest("SHA-256", data.buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
}

async function timingSafeEqualText(a: string, b: string): Promise<boolean> {
  const [aHash, bHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", textEncoder.encode(a)),
    crypto.subtle.digest("SHA-256", textEncoder.encode(b)),
  ]);
  return timingSafeEqual(new Uint8Array(aHash), new Uint8Array(bHash));
}

function isDemoEnabled(env: RuntimeEnv): boolean {
  return env.DEMO_MODE === "true"
    && isEmail(normalizeEmail(env.DEMO_EMAIL))
    && String(env.DEMO_PASSWORD ?? "").length >= 12
    && Boolean(env.DB && env.AUTH_SECRET);
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
}

function cleanText(value: unknown, maxLength: number): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, maxLength);
}

function normalizeUiLanguage(value: unknown): "es" | "it" | "en" {
  const language = cleanText(value, 5).toLowerCase();
  return language === "it" || language === "en" ? language : "es";
}

function localizedUi(language: "es" | "it" | "en", values: Record<"es" | "it" | "en", string>): string {
  return values[language];
}

function profileVerificationEmail(language: "es" | "it" | "en", url: string) {
  const link = escapeHtml(url);
  const values = {
    es: { subject: "Confirma la nueva dirección de email CRMVLC", intro: "Confirma la nueva dirección de email de tu perfil.", action: "Confirmar email", expiry: "El enlace caduca en 30 minutos.", ignore: "Si no has solicitado el cambio, ignora este mensaje." },
    it: { subject: "Conferma il nuovo indirizzo email CRMVLC", intro: "Conferma il nuovo indirizzo email del tuo profilo.", action: "Conferma email", expiry: "Il collegamento scade tra 30 minuti.", ignore: "Se non hai richiesto la modifica, ignora il messaggio." },
    en: { subject: "Confirm your new CRMVLC email address", intro: "Confirm the new email address for your profile.", action: "Confirm email", expiry: "The link expires in 30 minutes.", ignore: "If you did not request this change, ignore this message." },
  }[language];
  return {
    subject: values.subject,
    text: `${values.intro} ${url} ${values.expiry} ${values.ignore}`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto"><h2>CRMVLC</h2><p>${values.intro}</p><p><a href="${link}" style="display:inline-block;padding:12px 18px;border-radius:8px;color:#fff;background:#ef6a54;text-decoration:none;font-weight:700">${values.action}</a></p><p>${values.expiry}</p><p style="color:#667085">${values.ignore}</p></div>`,
  };
}

function profileSecurityNotice(language: "es" | "it" | "en", newEmail: string) {
  if (language === "it") return { subject: "Indirizzo email CRMVLC modificato", text: `L’indirizzo email del tuo account CRMVLC è stato modificato in ${newEmail}. Se non riconosci questa operazione, contatta subito il Super Admin.` };
  if (language === "en") return { subject: "CRMVLC email address changed", text: `Your CRMVLC account email address was changed to ${newEmail}. If you do not recognise this action, contact the Super Admin immediately.` };
  return { subject: "Dirección de email CRMVLC modificada", text: `La dirección de email de tu cuenta CRMVLC se ha cambiado a ${newEmail}. Si no reconoces esta operación, contacta inmediatamente con el Super Admin.` };
}

function cleanOptionalText(value: unknown, maxLength: number): string | null {
  const cleaned = cleanText(value, maxLength);
  return cleaned || null;
}

function normalizePhone(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) throw new ApiError(400, "invalid_phone", "Inserisci un numero di telefono valido.");
  return `${raw.startsWith("+") ? "+" : ""}${digits}`;
}

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function positiveInteger(value: unknown, max: number): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > max) {
    throw new ApiError(400, "invalid_quantity", `La quantità deve essere un numero intero tra 1 e ${max}.`);
  }
  return number;
}

function optionalDate(value: unknown): string | null {
  const date = cleanText(value, 10);
  if (!date) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
    throw new ApiError(400, "invalid_date", "La data programmata non è valida.");
  }
  return date;
}

function strictDateKey(value: unknown): string {
  const date = cleanText(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(400, "invalid_date", "Inserisci una data valida.");
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new ApiError(400, "invalid_date", "Inserisci una data valida.");
  }
  return date;
}

function contractEndDate(startDate: string, months: number): string {
  const start = new Date(`${startDate}T00:00:00Z`);
  const targetMonth = start.getUTCMonth() + months;
  const targetYear = start.getUTCFullYear() + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const targetDay = Math.min(start.getUTCDate(), new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate());
  const end = new Date(Date.UTC(targetYear, normalizedMonth, targetDay));
  end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
}

function isDeliveryStatus(value: string): value is DeliveryRow["status"] {
  return ["assigned", "in_progress", "delivered", "issue"].includes(value);
}

// Nome file: numero del preventivo + sigla del cliente ricavata dal nome (es. VLC-2026-0002-LEMONTREE.pdf).
const LEGAL_FORMS = new Set(["SL", "SLU", "SLL", "SA", "SAU", "SC", "SCP", "CB", "SLNE", "SRL", "SRLS", "SPA", "SAS", "SNC", "LLC", "LTD", "LIMITED", "INC", "CORP", "GMBH", "BV", "SARL", "EURL", "AUTONOMO", "AUTONOMA", "DE", "DEL", "LA", "LAS", "EL", "LOS", "Y", "E", "THE", "AND", "OF", "DI", "DA", "DEI", "IL", "LO"]);
function clientFileCode(company: string | null | undefined): string {
  const words = String(company ?? "")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\b([A-Z])\.(?=[A-Z]\.?)/g, "$1")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((word) => word && !LEGAL_FORMS.has(word));
  return words.slice(0, 2).join("").slice(0, 16) || "CLIENTE";
}

async function contractFilename(env: RuntimeEnv, contract: ContractRow, suffix: string, extension: string): Promise<string> {
  let data: Record<string, unknown> = {};
  try { data = contract.contract_data_json ? JSON.parse(contract.contract_data_json) : {}; } catch { data = {}; }
  const client = await env.DB.prepare("SELECT company_name FROM clients WHERE id = ? LIMIT 1").bind(contract.client_id).first<{ company_name: string }>();
  const code = clientFileCode(String(data.customerCompany ?? client?.company_name ?? ""));
  const reference = typeof data.quoteNumber === "string" && data.quoteNumber ? data.quoteNumber : safeFilename(contract.title);
  const version = Number(contract.version) > 1 ? `-v${contract.version}` : "";
  return `${reference}-${code}-contrato${version}${suffix}.${extension}`;
}

function safeFilename(value: string): string {
  const cleaned = String(value || "file").normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned.slice(0, 120) || "file";
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

