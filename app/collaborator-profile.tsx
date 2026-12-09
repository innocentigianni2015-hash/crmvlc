"use client";

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type UiLocale, usePlatformLanguage } from "./i18n";
import { accountProfileCopy } from "./account-profile-form";
import { CollaboratorCommissions, commissionCopy } from "./collaborator-commissions";
import { collaboratorReminderCopy, notifyCollaboratorProgress } from "./collaborator-reminder";
import "./collaborator-profile.css";

type Asset = "portrait" | "document" | "document_back";
type Status = "draft" | "pending" | "approved" | "changes_requested";
type Correction = "data" | "portrait" | "document";
type ProfileData = {
  account: { id: string; name: string; email: string; phone: string | null; role: string; island: string | null; active: boolean };
  profile: { name: string; status: Status; version: number; correction: Correction | null; badgeCode: string | null; issuedAt: string | null };
  files: Partial<Record<Asset, string>>;
  notice: string;
};
type ReviewList = { users: Array<{ id: string; name: string; email: string; role: string; island: string | null; active: number; status: Status; has_document: number }>; hasMore: boolean };
type Copy = typeof COPY.it;

const SELF = "/api/collaborator-profile";
const REVIEW = "/api/admin/collaborator-profiles";
const BYTES = 1_200_000;

const COPY = {
  it: {
    staff: "Collaboratori", myProfile: "Il mio profilo", review: "Profili collaboratori", sub: "Completa il profilo e scarica il tuo tesserino dopo la verifica.",
    reviewSub: "Verifica i profili Sales e Distributori e gestisci i documenti riservati.", offline: "Per aprire questa sezione serve una connessione a Internet.",
    reviewSetup: "Sales e Distributori inseriscono i loro dati in «Il mio profilo» accedendo con il proprio account. La Vista Sales e la Vista Distributore non danno accesso ai dati riservati.",
    personal: "Dati personali", account: "Account", name: "Nome e cognome per il tesserino", nameHelp: "Scrivili come sul documento, usando la grafia in caratteri latini.",
    email: "Email", phone: "Telefono", role: "Ruolo", island: "Isola", editAccount: "Modifica email o telefono", save: "Salva i dati", saved: "Dati salvati.",
    files: "Foto e documento", fileIntro: "Carica una foto del viso per il tesserino e un documento d’identità leggibile. Il retro è facoltativo: caricalo solo se serve.",
    portrait: "Foto per il tesserino", document: "Documento d’identità", document_back: "Retro del documento (se necessario)",
    notice: "Leggi l’informativa sui dati dei collaboratori", noticeRead: "Ho letto l’informativa.", saveFirst: "Salva prima nome e cognome.",
    restricted: "Le copie sono riservate. Restano nel CRM dopo la verifica; solo il Super Admin può cancellarle.",
    replaceDoc: "Per sostituire un documento già caricato, chiedi al Super Admin di cancellare la copia.",
    fileType: "JPG, PNG o WebP, massimo 12 MB. I file vengono ridimensionati prima dell’invio.", upload: "Carica", choose: "Scegli un file",
    sent: "File caricato.", view: "Visualizza", close: "Chiudi", badge: "Tesserino", badgeContents: "Riporta nome, foto, ruolo, isola e codice del tesserino. Non contiene il documento d’identità.",
    submit: "Invia per la verifica", submitted: "Profilo inviato al Super Admin.", pendingHelp: "Il Super Admin sta verificando i dati. Per ora il profilo non è modificabile.",
    checkFirst: "Per inviare il profilo, salva il nome e carica la foto e il documento.", download: "Scarica il tesserino PDF",
    loading: "Caricamento…", working: "Operazione in corso…", retry: "Ricarica", search: "Cerca nome o email", find: "Cerca", empty: "Nessun collaboratore trovato.", previous: "Indietro", next: "Avanti",
    inactive: "Account non attivo", noDoc: "Documento non presente", backToList: "Torna all’elenco", verify: "Ho confrontato i dati e la foto con il documento.",
    openFirst: "Apri la foto e le immagini del documento prima di approvare.", approve: "Approva e rilascia tesserino", changes: "Chiedi una correzione", revoke: "Revoca e chiedi una correzione",
    correction: "Cosa va corretto?", dataCorrection: "Nome e cognome", portraitCorrection: "Foto per il tesserino", docCorrection: "Documento d’identità",
    updated: "Verifica aggiornata.", remove: "Cancella il documento", confirmRemove: "Cancellare le copie del documento d’identità nel CRM? La foto del tesserino e lo storico della verifica non saranno cancellati.", removed: "Copie del documento cancellate dal CRM.",
    invalidName: "Scrivi il nome e il cognome in caratteri latini, come sul documento.", invalidImage: "Scegli un’immagine JPG, PNG o WebP leggibile entro 12 MB.",
    genericError: "Operazione non riuscita. Riprova.", conflict: "Il profilo è cambiato o l’operazione non è più disponibile. Ricarica e controlla lo stato.",
    needMfa: "Esci dal CRM e accedi di nuovo con il codice dell’autenticatore per aprire i profili.", unauthorized: "Non hai accesso a questa sezione. Controlla di usare il tuo account personale.", missing: "Il file o il profilo non è più disponibile.",
    status: { draft: "Da completare", pending: "In verifica", approved: "Verificato", changes_requested: "Da correggere" },
  },
  es: {
    staff: "Colaboradores", myProfile: "Mi perfil", review: "Perfiles de colaboradores", sub: "Completa tu perfil y descarga la credencial después de la verificación.",
    reviewSub: "Verifica los perfiles de comerciales y distribuidores y gestiona los documentos privados.", offline: "Debes tener conexión a Internet para abrir esta sección.",
    reviewSetup: "Los comerciales y distribuidores introducen sus datos en «Mi perfil» con su propia cuenta. La vista operativa de otro usuario no da acceso a sus datos privados.",
    personal: "Datos personales", account: "Cuenta", name: "Nombre y apellidos de la credencial", nameHelp: "Escríbelos como figuran en el documento, con caracteres latinos.",
    email: "Correo electrónico", phone: "Teléfono", role: "Rol", island: "Isla", editAccount: "Cambiar correo o teléfono", save: "Guardar datos", saved: "Datos guardados.",
    files: "Foto y documento", fileIntro: "Sube una foto de tu cara para la credencial y un documento de identidad legible. Sube el reverso solo si hace falta.",
    portrait: "Foto para la credencial", document: "Documento de identidad", document_back: "Reverso del documento (si hace falta)",
    notice: "Lee la información sobre los datos de colaboradores", noticeRead: "He leído la información.", saveFirst: "Guarda primero tu nombre y apellidos.",
    restricted: "Las copias son privadas. Se conservan en el CRM tras la verificación y solo el Super Admin puede eliminarlas.",
    replaceDoc: "Para sustituir un documento ya subido, pide al Super Admin que elimine la copia.",
    fileType: "JPG, PNG o WebP, máximo 12 MB. Las imágenes se redimensionan antes de enviarlas.", upload: "Subir", choose: "Elegir un archivo",
    sent: "Archivo subido.", view: "Ver", close: "Cerrar", badge: "Credencial", badgeContents: "Incluye nombre, foto, rol, isla y código de credencial. No contiene el documento de identidad.",
    submit: "Enviar a verificación", submitted: "Perfil enviado al Super Admin.", pendingHelp: "El Super Admin está verificando los datos. De momento no puedes editar el perfil.",
    checkFirst: "Antes de enviar el perfil, guarda tu nombre y sube la foto y el documento.", download: "Descargar credencial en PDF",
    loading: "Cargando…", working: "Operación en curso…", retry: "Recargar", search: "Busca por nombre o correo", find: "Buscar", empty: "No se encontraron colaboradores.", previous: "Anterior", next: "Siguiente",
    inactive: "Cuenta inactiva", noDoc: "No hay documento", backToList: "Volver a la lista", verify: "He contrastado los datos y la foto con el documento.",
    openFirst: "Abre la foto y las imágenes del documento antes de aprobar.", approve: "Aprobar y emitir credencial", changes: "Pedir una corrección", revoke: "Revocar y pedir una corrección",
    correction: "¿Qué hay que corregir?", dataCorrection: "Nombre y apellidos", portraitCorrection: "Foto para la credencial", docCorrection: "Documento de identidad",
    updated: "Verificación actualizada.", remove: "Eliminar documento", confirmRemove: "¿Eliminar las copias del documento de identidad del CRM? La foto de la credencial y el historial de la verificación se conservarán.", removed: "Copias del documento eliminadas del CRM.",
    invalidName: "Escribe el nombre y los apellidos en caracteres latinos, como figuran en el documento.", invalidImage: "Elige una imagen JPG, PNG o WebP legible de hasta 12 MB.",
    genericError: "No se pudo completar la operación. Inténtalo de nuevo.", conflict: "El perfil cambió o la operación ya no está disponible. Recarga y comprueba su estado.",
    needMfa: "Cierra sesión y vuelve a entrar con el código de tu autenticador para abrir los perfiles.", unauthorized: "No tienes acceso a esta sección. Comprueba que usas tu cuenta personal.", missing: "El archivo o perfil ya no está disponible.",
    status: { draft: "Sin completar", pending: "En verificación", approved: "Verificado", changes_requested: "Requiere corrección" },
  },
  en: {
    staff: "Collaborators", myProfile: "My profile", review: "Collaborator profiles", sub: "Complete your profile and download the badge after verification.",
    reviewSub: "Review sales and distributor profiles and manage their private documents.", offline: "An internet connection is required to open this section.",
    reviewSetup: "Sales staff and distributors enter their details in “My profile” using their own account. The operating view of another user does not grant access to private data.",
    personal: "Personal details", account: "Account", name: "Full name for the badge", nameHelp: "Use the spelling in Latin characters shown on your document.",
    email: "Email", phone: "Phone", role: "Role", island: "Island", editAccount: "Change email or phone", save: "Save details", saved: "Details saved.",
    files: "Photo and document", fileIntro: "Upload a clear photo of your face for the badge and a readable ID document. Upload the back only if needed.",
    portrait: "Badge photo", document: "Identity document", document_back: "Back of the document (if needed)",
    notice: "Read the collaborator privacy notice", noticeRead: "I have read the notice.", saveFirst: "Save your full name first.",
    restricted: "Copies are private. They stay in the CRM after verification; only the Super Admin can delete them.",
    replaceDoc: "To replace an uploaded document, ask the Super Admin to delete the copy.",
    fileType: "JPG, PNG or WebP, up to 12 MB. Photos are resized before upload.", upload: "Upload", choose: "Choose a file",
    sent: "File uploaded.", view: "View", close: "Close", badge: "Badge", badgeContents: "Shows your name, photo, role, island and badge code. It does not contain your identity document.",
    submit: "Submit for verification", submitted: "Profile sent to the Super Admin.", pendingHelp: "The Super Admin is checking your details. You cannot edit the profile just yet.",
    checkFirst: "Before submitting, save your name and upload your photo and document.", download: "Download badge PDF",
    loading: "Loading…", working: "Working…", retry: "Reload", search: "Search by name or email", find: "Search", empty: "No collaborators found.", previous: "Previous", next: "Next",
    inactive: "Inactive account", noDoc: "No document", backToList: "Back to list", verify: "I compared the details and photo with the document.",
    openFirst: "Open the photo and document images before approving.", approve: "Approve and issue badge", changes: "Request a correction", revoke: "Revoke and request a correction",
    correction: "What needs correcting?", dataCorrection: "Full name", portraitCorrection: "Badge photo", docCorrection: "Identity document",
    updated: "Review updated.", remove: "Delete document", confirmRemove: "Delete the copies of the identity document from the CRM? The badge photo and review history will be kept.", removed: "Document copies deleted from the CRM.",
    invalidName: "Enter your full name in Latin characters, as shown on the document.", invalidImage: "Choose a readable JPG, PNG or WebP image up to 12 MB.",
    genericError: "The operation failed. Try again.", conflict: "The profile changed or this action is no longer available. Reload and check its status.",
    needMfa: "Sign out and sign back in with your authenticator code to open collaborator profiles.", unauthorized: "You don’t have access to this section. Check that you’re using your own account.", missing: "The file or profile is no longer available.",
    status: { draft: "Incomplete", pending: "In review", approved: "Verified", changes_requested: "Correction needed" },
  },
};

class ProfileRequestError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

async function profileFetch(path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { code?: string } } | null;
    throw new ProfileRequestError(response.status, body?.error?.code ?? "");
  }
  return response;
}

async function profileJson<T>(path: string, init?: RequestInit): Promise<T> {
  return (await profileFetch(path, init)).json() as Promise<T>;
}

function versionHeaders(version: number, type = "application/json") {
  return { "if-match": `"${version}"`, "content-type": type };
}

function describeError(error: unknown, copy: Copy) {
  if (error instanceof ProfileRequestError) {
    if (error.code === "totp_session_required") return copy.needMfa;
    if (error.code === "invalid_badge_name") return copy.invalidName;
    if (error.status === 401 || error.status === 403) return copy.unauthorized;
    if (error.status === 409 || error.status === 428) return copy.conflict;
    if (error.status === 404) return copy.missing;
    if (error.status === 415 || error.status === 413) return copy.invalidImage;
  }
  return copy.genericError;
}

function roleTitle(role: string, locale: UiLocale) {
  if (role === "sales") return locale === "es" ? "Comercial" : "Sales";
  if (role === "distributor") return { it: "Distributore", es: "Distribuidor", en: "Distributor" }[locale];
  if (role === "sales_manager") return "Sales Manager";
  return "Admin";
}

function correctionTitle(value: Correction, copy: Copy) {
  return value === "data" ? copy.dataCorrection : value === "portrait" ? copy.portraitCorrection : copy.docCorrection;
}

function SectionHeading({ title, subtitle, copy }: { title: string; subtitle: string; copy: Copy }) {
  return <div className="page-heading"><div><span>{copy.staff}</span><h1>{title}</h1><p>{subtitle}</p></div></div>;
}

function StatusPill({ status, copy }: { status: Status; copy: Copy }) {
  return <span className={`collaborator-status collaborator-status--${status}`}>{copy.status[status]}</span>;
}

function ErrorMessage({ text }: { text: string }) {
  return text && <p className="form-error collaborator-feedback" role="alert">{text}</p>;
}

function useProfileDetail(path: string, copy: Copy) {
  const [detail, setDetail] = useState<ProfileData | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void profileJson<ProfileData>(path, { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) { setDetail(value); setError(""); }
    }).catch((cause) => { if (!controller.signal.aborted) setError(describeError(cause, copy)); });
    return () => controller.abort();
  }, [path, copy, reload]);
  return { detail, setDetail, error, reload: () => setReload((value) => value + 1) };
}

function useProfileActions(copy: Copy, setDetail: (value: ProfileData) => void) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function run(action: (signal: AbortSignal) => Promise<ProfileData | void>, message = "") {
    if (request.current) return false;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setNotice(""); setFailure("");
    try {
      const value = await action(controller.signal);
      if (controller.signal.aborted) return false;
      if (value) { setDetail(value); notifyCollaboratorProgress(); }
      setNotice(message);
      return true;
    } catch (error) {
      if (!controller.signal.aborted) setFailure(describeError(error, copy));
      return false;
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return { busy, notice, failure, run };
}

export function CollaboratorProfile({ offline, onEditAccount, accountForm, profileProgress, showIdentity = true, showCommissions = false }: {
  offline: boolean; onEditAccount: () => void; accountForm: ReactNode; profileProgress: ReactNode; showIdentity?: boolean; showCommissions?: boolean;
}) {
  const { locale } = usePlatformLanguage();
  const copy = COPY[locale];
  const accountCopy = accountProfileCopy[locale];
  return <section className="ops-page collaborator-page" data-i18n-lock={locale}>
    <SectionHeading title={copy.myProfile} subtitle={showIdentity ? copy.sub : showCommissions ? commissionCopy[locale].intro : accountCopy.help} copy={copy} />
    {offline ? <div className="data-card collaborator-body">{copy.offline}</div> : <div className="collaborator-stack">
      {!showIdentity && <article className="data-card">
        <div className="card-head"><div><h2>{accountCopy.title}</h2>{showCommissions && <p>{accountCopy.help}</p>}</div></div>
        <div className="collaborator-body">{accountForm}</div>
      </article>}
      {showIdentity && <SelfProfile copy={copy} locale={locale} onEditAccount={onEditAccount} />}
      {showCommissions && <CollaboratorCommissions />}
    </div>}
    {profileProgress}
  </section>;
}

function SelfProfile({ copy, locale, onEditAccount }: { copy: Copy; locale: UiLocale; onEditAccount: () => void }) {
  const state = useProfileDetail(SELF, copy);
  const action = useProfileActions(copy, state.setDetail);
  const [hasRead, setHasRead] = useState(false);
  const { detail } = state;
  if (!detail) return <div className="data-card collaborator-body">{state.error ? <><ErrorMessage text={state.error} /><button type="button" className="secondary" onClick={state.reload}>{copy.retry}</button></> : <p role="status">{copy.loading}</p>}</div>;
  const { account, profile, files, notice } = detail;
  const pending = profile.status === "pending";
  const approved = profile.status === "approved";
  const canUpload = profile.version > 0 && !pending && hasRead && !action.busy;

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get("name");
    await action.run((signal) => profileJson<ProfileData>(SELF, { method: "PATCH", signal, headers: versionHeaders(profile.version), body: JSON.stringify({ name }) }), copy.saved);
  }

  async function upload(kind: Asset, file: File) {
    return action.run(async (signal) => {
      const image = await encodePhoto(file, kind);
      return profileJson<ProfileData>(`${SELF}/assets/${kind}`, { method: "PUT", signal, headers: { ...versionHeaders(profile.version, "image/jpeg"), "x-profile-notice": notice }, body: image });
    }, copy.sent);
  }

  return <div className="collaborator-grid">
    <article className="data-card">
      <div className="card-head"><div><h2>1. {copy.personal}</h2></div><StatusPill status={profile.status} copy={copy} /></div>
      <div className="collaborator-body">
        <form className="collaborator-stack" key={profile.name} onSubmit={saveName}>
          <label>{copy.name}<input name="name" autoComplete="name" defaultValue={profile.name || account.name} required minLength={2} maxLength={100} disabled={pending || action.busy} /></label>
          <small>{copy.nameHelp}</small>
          {!pending && <button className="primary" disabled={action.busy}>{copy.save}</button>}
        </form>
        <dl className="collaborator-details">
          <div><dt>{copy.email}</dt><dd>{account.email}</dd></div><div><dt>{copy.phone}</dt><dd>{account.phone || "—"}</dd></div>
          <div><dt>{copy.role}</dt><dd>{roleTitle(account.role, locale)}</dd></div><div><dt>{copy.island}</dt><dd>{account.island || "—"}</dd></div>
        </dl>
        <button type="button" className="mini-link" onClick={onEditAccount}>{copy.editAccount}</button>
      </div>
    </article>
    <article className="data-card">
      <div className="card-head"><div><h2>2. {copy.files}</h2><p>{copy.fileIntro}</p></div></div>
      <div className="collaborator-body">
        <p>{copy.restricted}</p>
        <a href={notice} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{copy.notice}</a>
        {!pending && <label className="collaborator-check"><input type="checkbox" checked={hasRead} onChange={(event) => setHasRead(event.target.checked)} />{copy.noticeRead}</label>}
        {!profile.version && <p>{copy.saveFirst}</p>}
        <div className="collaborator-stack">
          {(["portrait", "document", "document_back"] as const).map((kind) => {
            const uploaded = files[kind];
            const eligible = !pending && (kind === "portrait" || !uploaded && !approved && (kind === "document" || Boolean(files.document)));
            return (kind !== "document_back" || Boolean(files.document)) && <div className="collaborator-file" key={kind}>
              <strong>{copy[kind]}</strong>
              {uploaded && <AssetPreview key={uploaded} path={`${SELF}/assets/${kind}`} label={copy[kind]} copy={copy} />}
              {eligible && <UploadControl kind={kind} enabled={canUpload} upload={upload} copy={copy} />}
            </div>;
          })}
        </div>
        {files.document && !pending && <small>{copy.replaceDoc}</small>}
      </div>
    </article>
    <article className="data-card collaborator-wide">
      <div className="card-head"><div><h2>3. {copy.badge}</h2><p>{copy.badgeContents}</p></div></div>
      <div className="collaborator-body collaborator-stack">
        {profile.correction && <p><strong>{copy.correction}</strong> {correctionTitle(profile.correction, copy)}</p>}
        {pending ? <><p>{copy.pendingHelp}</p><button type="button" className="secondary" onClick={state.reload}>{copy.retry}</button></> : approved ? <button className="primary" disabled={action.busy} onClick={() => void action.run(async (signal) => {
          const response = await profileFetch(`${SELF}/badge`, { signal });
          const blob = await response.blob();
          if (!signal.aborted) saveBlob(blob, `Tesserino-${profile.badgeCode}.pdf`);
        })}>{copy.download}</button> : <>
          {(!profile.version || !files.portrait || !files.document) && <p>{copy.checkFirst}</p>}
          <button className="primary" disabled={action.busy || !profile.version || !files.portrait || !files.document} onClick={() => void action.run((signal) => profileJson<ProfileData>(`${SELF}/submit`, { method: "POST", signal, headers: versionHeaders(profile.version) }), copy.submitted)}>{copy.submit}</button>
        </>}
        <div aria-live="polite">{action.busy ? copy.working : action.notice}</div>
        <ErrorMessage text={action.failure || state.error} />
        {(action.failure || state.error) && <button type="button" className="secondary" onClick={state.reload}>{copy.retry}</button>}
      </div>
    </article>
  </div>;
}

function UploadControl({ kind, enabled, upload, copy }: { kind: Asset; enabled: boolean; upload: (kind: Asset, file: File) => Promise<boolean>; copy: Copy }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = form.elements.namedItem("image") as HTMLInputElement;
    if (input.files?.[0] && await upload(kind, input.files[0])) form.reset();
  }
  return <form className="collaborator-upload" onSubmit={submit}>
    <input name="image" type="file" aria-label={`${copy.choose}: ${copy[kind]}`} accept="image/jpeg,image/png,image/webp" required disabled={!enabled} />
    <button className="secondary" disabled={!enabled}>{copy.upload}</button>
    <small>{copy.fileType}</small>
  </form>;
}

function AssetPreview({ path, label, copy, onOpened }: { path: string; label: string; copy: Copy; onOpened?: () => void }) {
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const recordedUrl = useRef("");
  useEffect(() => {
    function clearImage() {
      controller.current?.abort();
      if (recordedUrl.current) URL.revokeObjectURL(recordedUrl.current);
      recordedUrl.current = "";
    }
    function hideWhenLeaving() {
      if (!document.hidden) return;
      clearImage(); setPreview(""); setBusy(false);
    }
    document.addEventListener("visibilitychange", hideWhenLeaving);
    return () => { document.removeEventListener("visibilitychange", hideWhenLeaving); clearImage(); };
  }, []);

  async function show() {
    if (controller.current || recordedUrl.current) return;
    const thisRequest = new AbortController();
    controller.current = thisRequest;
    setBusy(true); setError("");
    try {
      const file = await (await profileFetch(path, { signal: thisRequest.signal })).blob();
      if (thisRequest.signal.aborted) return;
      recordedUrl.current = URL.createObjectURL(file);
      setPreview(recordedUrl.current);
    } catch (cause) {
      if (!thisRequest.signal.aborted) setError(describeError(cause, copy));
    } finally {
      controller.current = null;
      if (!thisRequest.signal.aborted) setBusy(false);
    }
  }
  function hide() {
    URL.revokeObjectURL(recordedUrl.current);
    recordedUrl.current = "";
    setPreview("");
  }
  return <div className="collaborator-preview">
    <button type="button" className="secondary" disabled={busy} onClick={preview ? hide : () => void show()}>{busy ? copy.loading : preview ? copy.close : `${copy.view} · ${label}`}</button>
    {/* A private, temporary object URL must not go through the public image optimizer. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {preview && <img src={preview} alt={label} onLoad={onOpened} onError={() => { hide(); setError(copy.invalidImage); }} draggable={false} />}
    <ErrorMessage text={error} />
  </div>;
}

export function CollaboratorReviews({ offline, showIdentity = true, showCommissions = false }: { offline: boolean; showIdentity?: boolean; showCommissions?: boolean }) {
  const { locale } = usePlatformLanguage();
  const copy = COPY[locale];
  const steps = collaboratorReminderCopy[locale];
  const configured = showIdentity || showCommissions;
  return <section className="ops-page collaborator-page" data-i18n-lock={locale}>
    <SectionHeading title={copy.review} subtitle={showIdentity ? copy.reviewSub : showCommissions ? commissionCopy[locale].title : copy.reviewSetup} copy={copy} />
    {offline ? <div className="data-card collaborator-body">{copy.offline}</div> : configured
      ? <ReviewDirectory copy={copy} locale={locale} showIdentity={showIdentity} showCommissions={showCommissions} />
      : <article className="data-card collaborator-body">
        <ul className="collaborator-reminder-steps">
          {[steps.money, steps.identity].map((step) => <li key={step}><strong>{step}</strong><span className="collaborator-reminder-state">{steps.state.unavailable}</span></li>)}
        </ul>
        <p>{steps.unavailableHelp}</p>
      </article>}
  </section>;
}

function ReviewDirectory({ copy, locale, showIdentity, showCommissions }: { copy: Copy; locale: UiLocale; showIdentity: boolean; showCommissions: boolean }) {
  const [list, setList] = useState<ReviewList | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (selected) return;
    const controller = new AbortController();
    void profileJson<ReviewList>(REVIEW, { method: "POST", signal: controller.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ query: search, page }) }).then((next) => {
      if (!controller.signal.aborted) { setList(next); setError(""); }
    }).catch((cause) => { if (!controller.signal.aborted) setError(describeError(cause, copy)); });
    return () => controller.abort();
  }, [copy, page, search, selected, revision]);

  if (selected) {
    const user = list?.users.find((member) => member.id === selected);
    const close = () => { setSelected(null); setList(null); };
    return <div key={selected} className="collaborator-stack">
      {showIdentity ? <ReviewDetail id={selected} locale={locale} copy={copy} close={close} /> : <article className="data-card">
        <div className="card-head"><div><h2>{user?.name || copy.review}</h2><p>{user?.email}</p></div><button type="button" className="secondary" onClick={close}>{copy.backToList}</button></div>
      </article>}
      {showCommissions && <CollaboratorCommissions reviewerTarget={selected} />}
    </div>;
  }
  return <article className="data-card">
    <div className="collaborator-body">
      <form className="collaborator-search" onSubmit={(event) => {
        event.preventDefault(); const q = String(new FormData(event.currentTarget).get("q") ?? "").trim();
        setList(null); setError(""); setSearch(q); setPage(1); setRevision((value) => value + 1);
      }}>
        <input type="search" name="q" maxLength={100} aria-label={copy.search} placeholder={copy.search} defaultValue={search} /><button className="secondary">{copy.find}</button>
      </form>
      <ErrorMessage text={error} />
      {!list && !error && <p role="status">{copy.loading}</p>}
      {list && !list.users.length && <p>{copy.empty}</p>}
      {list?.users.map((user) => <div className="collaborator-list-row" key={user.id}>
        <div><strong>{user.name}</strong><small>{user.email} · {roleTitle(user.role, locale)}{user.island ? ` · ${user.island}` : ""}</small>
          {(!user.active || showIdentity) && <small>{!user.active ? copy.inactive : !user.has_document ? copy.noDoc : copy.document}</small>}</div>
        {showIdentity ? <StatusPill status={user.status} copy={copy} /> : <span aria-hidden="true" />}
        <button type="button" className="secondary" onClick={() => setSelected(user.id)} aria-label={`${copy.view} · ${user.name}`}>{copy.view}</button>
      </div>)}
      {(page > 1 || list?.hasMore) && <div className="collaborator-search"><button type="button" className="secondary" disabled={page === 1} onClick={() => { setList(null); setPage(page - 1); }}>{copy.previous}</button>
        <button type="button" className="secondary" disabled={!list?.hasMore} onClick={() => { setList(null); setPage(page + 1); }}>{copy.next}</button></div>}
    </div>
  </article>;
}

function ReviewDetail({ id, copy, locale, close }: { id: string; copy: Copy; locale: UiLocale; close: () => void }) {
  const base = `${REVIEW}/${encodeURIComponent(id)}`;
  const state = useProfileDetail(base, copy);
  const action = useProfileActions(copy, state.setDetail);
  const [viewed, setViewed] = useState<Partial<Record<Asset, string>>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [correction, setCorrection] = useState<Correction>("data");
  const { detail } = state;
  const allOpened = detail && (["portrait", "document", "document_back"] as const).every((kind) => !detail.files[kind] || detail.files[kind] === viewed[kind]);

  async function review(approve: boolean) {
    if (!detail) return;
    await action.run((signal) => profileJson<ProfileData>(base, {
      method: "PATCH", signal, headers: versionHeaders(detail.profile.version),
      body: JSON.stringify(approve ? { action: "approve", confirmed: true } : { action: "request_changes", correction }),
    }), copy.updated);
    setConfirmed(false);
  }
  async function remove() {
    if (!detail || !window.confirm(copy.confirmRemove)) return;
    await action.run((signal) => profileJson<ProfileData>(`${base}/documents`, {
      method: "DELETE", signal, headers: versionHeaders(detail.profile.version), body: JSON.stringify({ confirmed: true }),
    }), copy.removed);
    setConfirmed(false);
  }

  return <article className="data-card">
    <div className="card-head"><div><h2>{detail?.profile.name || detail?.account.name || copy.review}</h2><p>{detail?.account.email}</p></div><button type="button" className="secondary" onClick={close}>{copy.backToList}</button></div>
    <div className="collaborator-body collaborator-stack">
      {!detail && !state.error && <p role="status">{copy.loading}</p>}
      {detail && <>
        <p>{roleTitle(detail.account.role, locale)} · {detail.account.island || "—"}{!detail.account.active && ` · ${copy.inactive}`}</p>
        <StatusPill status={detail.profile.status} copy={copy} />
        {(["portrait", "document", "document_back"] as const).map((kind) => {
          const fileId = detail.files[kind];
          return fileId && <div className="collaborator-file" key={`${kind}:${fileId}`}><strong>{copy[kind]}</strong><small>{new Date(fileId).toLocaleDateString(locale, { timeZone: "Atlantic/Canary" })}</small>
            <AssetPreview path={`${base}/assets/${kind}`} label={copy[kind]} copy={copy} onOpened={() => setViewed((current) => ({ ...current, [kind]: fileId }))} />
          </div>;
        })}
        {!detail.files.document && <p>{copy.noDoc}</p>}
        {detail.account.active && detail.profile.status === "pending" && <div className="profile-security collaborator-stack">
          {!allOpened && <p>{copy.openFirst}</p>}
          <label className="collaborator-check"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} disabled={!allOpened || action.busy} />{copy.verify}</label>
          <button type="button" className="primary" disabled={!confirmed || !allOpened || !detail.files.document || !detail.files.portrait || action.busy} onClick={() => void review(true)}>{copy.approve}</button>
        </div>}
        {detail.account.active && (detail.profile.status === "pending" || detail.profile.status === "approved") && <div className="collaborator-stack">
          <label>{copy.correction}<select value={correction} onChange={(event) => setCorrection(event.target.value as Correction)}>
            {(["data", "portrait", "document"] as const).map((kind) => <option key={kind} value={kind}>{correctionTitle(kind, copy)}</option>)}
          </select></label>
          <button type="button" className="secondary" disabled={action.busy} onClick={() => void review(false)}>{detail.profile.status === "approved" ? copy.revoke : copy.changes}</button>
        </div>}
        {detail.files.document && <button type="button" className="danger collaborator-remove" disabled={action.busy} onClick={() => void remove()}>{copy.remove}</button>}
      </>}
      <div aria-live="polite">{action.busy ? copy.working : action.notice}</div>
      <ErrorMessage text={action.failure || state.error} />
      {(action.failure || state.error) && <button type="button" className="secondary" onClick={state.reload}>{copy.retry}</button>}
    </div>
  </article>;
}

async function encodePhoto(file: File, kind: Asset) {
  if (!/^(image\/jpeg|image\/png|image\/webp)$/.test(file.type) || !file.size || file.size > 12_000_000) throw new ProfileRequestError(415, "invalid_image");
  const source = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("invalid photo");
    const max = kind === "portrait" ? 950 : 2050;
    const ratio = Math.min(1, max / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = window.document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("canvas unavailable");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.92, 0.84, 0.75, 0.65]) {
      const jpg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
      if (jpg && jpg.size <= BYTES) return jpg;
    }
    throw new Error("large JPEG");
  } catch { throw new ProfileRequestError(415, "invalid_image"); }
  finally { URL.revokeObjectURL(source); }
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
