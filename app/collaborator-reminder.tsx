"use client";

import { useEffect, useState } from "react";
import { type UiLocale, usePlatformLanguage } from "./i18n";

type Step = "missing" | "submit" | "changes_requested" | "pending" | "complete" | "unavailable";
type VisibleStep = Step | "checking" | "unknown" | "offline";
type Item = "name" | "portrait" | "document";
type Progress = { identity: Step; commissions: Step; missingIdentity: Item[] };

const UPDATED = "crmvlc:collaborator-profile-updated";

export function notifyCollaboratorProgress() { window.dispatchEvent(new Event(UPDATED)); }

export const collaboratorReminderCopy = {
  it: {
    nav: "Il mio profilo", navDetail: "Dati e documenti", eyebrow: "Dati e documenti del collaboratore",
    action: "Completa il profilo", review: "Il profilo è in verifica", neutral: "Cosa inserire nel profilo", complete: "Hai completato il profilo",
    intro: "Apri Il mio profilo per inserire i dati per le commissioni e caricare i documenti per il tesserino.",
    actionButton: "Completa il profilo", open: "Apri Il mio profilo",
    money: "1. Residenza e IBAN", moneyHelp: "Indirizzo di residenza, intestatario e IBAN per il pagamento delle commissioni.",
    identity: "2. Foto e documento d’identità", identityHelp: "Nome e cognome, foto del viso e documento leggibile per ottenere il tesserino.",
    remaining: "Mancano:", unavailableHelp: "Se una sezione non è ancora attiva, attendi l’attivazione. Non inviare IBAN o documenti fuori dal CRM.",
    privateHelp: "Inserisci dati e documenti solo in questa area riservata.", availableIntro: "Apri Il mio profilo per aggiornare i dati personali e vedere quali sezioni puoi già compilare.",
    item: { name: "nome e cognome", portrait: "foto del viso", document: "documento d’identità" },
    state: { missing: "Da completare", submit: "Da inviare per la verifica", changes_requested: "Da correggere", pending: "In verifica", complete: "Completato", unavailable: "Non ancora attivo", checking: "Verifica in corso…", unknown: "Stato non disponibile", offline: "Connettiti per aggiornare" },
  },
  es: {
    nav: "Mi perfil", navDetail: "Datos y documentos", eyebrow: "Datos y documentos del colaborador",
    action: "Completa tu perfil", review: "Tu perfil está en verificación", neutral: "Qué añadir a tu perfil", complete: "Tu perfil está completo",
    intro: "Abre Mi perfil para introducir los datos de las comisiones y subir los documentos de la credencial.",
    actionButton: "Completar mi perfil", open: "Abrir Mi perfil",
    money: "1. Domicilio e IBAN", moneyHelp: "Domicilio, titular de la cuenta e IBAN para el pago de comisiones.",
    identity: "2. Foto y documento de identidad", identityHelp: "Nombre y apellidos, foto de tu cara y documento legible para obtener la credencial.",
    remaining: "Faltan:", unavailableHelp: "Si una sección aún no está activa, espera a que se habilite. No envíes el IBAN ni documentos fuera del CRM.",
    privateHelp: "Introduce los datos y documentos solo en esta área privada.", availableIntro: "Abre Mi perfil para actualizar tus datos personales y ver qué secciones ya puedes completar.",
    item: { name: "nombre y apellidos", portrait: "foto de tu cara", document: "documento de identidad" },
    state: { missing: "Sin completar", submit: "Pendiente de enviar a verificación", changes_requested: "Requiere corrección", pending: "En verificación", complete: "Completado", unavailable: "Aún no disponible", checking: "Comprobando…", unknown: "Estado no disponible", offline: "Conéctate para actualizar" },
  },
  en: {
    nav: "My profile", navDetail: "Details and documents", eyebrow: "Collaborator details and documents",
    action: "Complete your profile", review: "Your profile is under review", neutral: "What to add to your profile", complete: "Your profile is complete",
    intro: "Open My profile to enter your commission details and upload the documents for your badge.",
    actionButton: "Complete my profile", open: "Open My profile",
    money: "1. Home address and IBAN", moneyHelp: "Home address, account holder and IBAN for commission payments.",
    identity: "2. Photo and identity document", identityHelp: "Full name, a photo of your face and a readable ID document for your badge.",
    remaining: "Still needed:", unavailableHelp: "If a section isn't active yet, wait until it is enabled. Do not send your IBAN or documents outside the CRM.",
    privateHelp: "Enter your details and documents only in this private area.", availableIntro: "Open My profile to update your personal details and see which sections are ready to fill in.",
    item: { name: "full name", portrait: "photo of your face", document: "identity document" },
    state: { missing: "Incomplete", submit: "Ready to submit for review", changes_requested: "Correction needed", pending: "Under review", complete: "Complete", unavailable: "Not active yet", checking: "Checking…", unknown: "Status unavailable", offline: "Connect to update" },
  },
};

type ReminderProps = { inProfile: boolean; offline: boolean; identityEnabled: boolean; commissionsEnabled: boolean; onOpen: () => void };

export function CollaboratorReminder(props: ReminderProps) {
  const { locale } = usePlatformLanguage();
  const { offline, identityEnabled, commissionsEnabled } = props;
  const [progress, setProgress] = useState<Progress | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (offline || (!identityEnabled && !commissionsEnabled)) return;
    let request: AbortController | null = null;
    function refresh() {
      request?.abort();
      const current = new AbortController();
      request = current;
      void fetch("/api/collaborator-profile/progress", { credentials: "same-origin", cache: "no-store", signal: current.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error("profile_progress_unavailable");
          return await response.json() as Progress;
        })
        .then((value) => { if (!current.signal.aborted) { setProgress(value); setFailed(false); } })
        .catch(() => { if (!current.signal.aborted) { setProgress(null); setFailed(true); } });
    }
    refresh();
    window.addEventListener(UPDATED, refresh);
    window.addEventListener("focus", refresh);
    return () => { request?.abort(); window.removeEventListener(UPDATED, refresh); window.removeEventListener("focus", refresh); };
  }, [offline, identityEnabled, commissionsEnabled]);

  return <CollaboratorReminderCard {...props} locale={locale} progress={progress} failed={failed} />;
}

export function CollaboratorReminderCard({ inProfile, offline, identityEnabled, commissionsEnabled, onOpen, locale, progress, failed }: ReminderProps & { locale: UiLocale; progress: Progress | null; failed: boolean }) {
  const copy = collaboratorReminderCopy[locale];
  const unresolved: VisibleStep = offline ? "offline" : failed ? "unknown" : "checking";
  const commissions: VisibleStep = !commissionsEnabled ? "unavailable" : offline ? unresolved : progress?.commissions ?? unresolved;
  const identity: VisibleStep = !identityEnabled ? "unavailable" : offline ? unresolved : progress?.identity ?? unresolved;
  const statuses = [commissions, identity];
  const done = statuses.every((state) => state === "complete");
  if (done && !inProfile) return null;
  const needed = statuses.some((state) => state === "missing" || state === "submit" || state === "changes_requested");
  const title = done ? copy.complete : needed ? copy.action : statuses.includes("pending") ? copy.review : copy.neutral;
  const help = statuses.includes("unavailable") ? copy.unavailableHelp : copy.privateHelp;
  const missing = (identity === "missing" || identity === "changes_requested") && progress?.missingIdentity.length
    ? `${copy.remaining} ${progress.missingIdentity.map((item) => copy.item[item]).join(", ")}.` : "";

  return <aside className={`collaborator-reminder${needed ? " collaborator-reminder--action" : ""}`} aria-labelledby="collaborator-reminder-heading" data-i18n-lock={locale}>
    <div className="collaborator-reminder-head">
      <div><p className="collaborator-reminder-eyebrow">{copy.eyebrow}</p><h2 id="collaborator-reminder-heading">{title}</h2>
        {!inProfile && <p>{statuses.includes("unavailable") ? copy.availableIntro : copy.intro}</p>}
      </div>
      {!inProfile && <button className="primary" type="button" onClick={onOpen}>{needed ? copy.actionButton : copy.open}</button>}
    </div>
    <ul className="collaborator-reminder-steps" aria-live="polite">
      <li><div><strong>{copy.money}</strong><p>{copy.moneyHelp}</p></div><span className={`collaborator-reminder-state collaborator-reminder-state--${commissions}`}>{copy.state[commissions]}</span></li>
      <li><div><strong>{copy.identity}</strong><p>{copy.identityHelp}</p>{missing && <p className="collaborator-reminder-missing">{missing}</p>}</div><span className={`collaborator-reminder-state collaborator-reminder-state--${identity}`}>{copy.state[identity]}</span></li>
    </ul>
    <p className="collaborator-reminder-note">{help}</p>
  </aside>;
}
