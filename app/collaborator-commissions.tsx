"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { usePlatformLanguage } from "./i18n";
import { notifyCollaboratorProgress } from "./collaborator-reminder";

type CommissionDetails = {
  address: { street: string; postcode: string; city: string; country: string };
  holder: string;
  maskedIban: string;
  revision: string;
  updatedAt: string;
  verifiedAt: string | null;
};
type CommissionResponse = { notice: string; details: CommissionDetails | null };

export const commissionCopy = {
  it: {
    title: "Residenza e pagamenti commissioni", intro: "Indica la residenza e il conto su cui ricevere le commissioni.",
    scope: "Dati riservati, visibili solo a te e al Super Admin. Non compaiono nel tesserino.",
    open: "Apri i dati riservati", close: "Chiudi i dati riservati", empty: "Nessun dato per le commissioni registrato.",
    address: "Via e numero civico", postcode: "CAP", city: "Comune / città", country: "Paese di residenza",
    addressLabel: "Indirizzo di residenza", holder: "Intestatario del conto", iban: "IBAN", ibanHelp: "Lascia vuoto per mantenere l’IBAN attuale. Se cambi l’intestatario, reinserisci l’IBAN.",
    notice: "Informativa sui dati per le commissioni", acknowledge: "Ho letto l’informativa.", save: "Salva i dati", saved: "Dati salvati.",
    loading: "Caricamento…", working: "Operazione in corso…", retry: "Ricarica", pending: "Coordinate da verificare", verified: "Controllo interno completato",
    reveal: "Mostra IBAN completo", hide: "Nascondi IBAN", confirm: "Ho controllato intestatario e IBAN tramite un canale indipendente.",
    verify: "Registra il controllo", verifiedMessage: "Controllo registrato.", checkFirst: "Non usare queste coordinate prima del controllo. Verifica anche il beneficiario quando disponi il bonifico.",
    verifyInfo: "Il controllo interno non sostituisce la verifica del beneficiario da parte della banca. Il CRM non effettua bonifici.",
    remove: "Cancella residenza e dati bancari", removeConfirm: "Cancellare residenza e dati bancari dal CRM? Fallo solo quando la collaborazione è finita, l’ultima commissione è saldata e non c’è un obbligo di conservazione.", removed: "Dati per le commissioni cancellati.",
    invalidIban: "Controlla l’IBAN. Reinseriscilo se hai modificato l’intestatario.", invalidAddress: "Compila via e numero, CAP, città e paese.",
    stale: "I dati sono cambiati o la verifica non è più attuale. Ricaricali prima di procedere.", denied: "Accedi con il tuo account personale. Per il Super Admin serve una sessione con autenticatore.",
    failed: "Operazione non riuscita. Riprova.",
  },
  es: {
    title: "Domicilio y pago de comisiones", intro: "Indica tu domicilio y la cuenta donde debes recibir las comisiones.",
    scope: "Datos privados, visibles solo para ti y el Super Admin. No aparecen en la credencial.",
    open: "Abrir datos privados", close: "Cerrar datos privados", empty: "No se han guardado datos para las comisiones.",
    address: "Calle y número", postcode: "Código postal", city: "Municipio / ciudad", country: "País de residencia",
    addressLabel: "Domicilio", holder: "Titular de la cuenta", iban: "IBAN", ibanHelp: "Déjalo vacío para conservar el IBAN actual. Si cambias el titular, vuelve a introducir el IBAN.",
    notice: "Información sobre los datos para las comisiones", acknowledge: "He leído la información.", save: "Guardar datos", saved: "Datos guardados.",
    loading: "Cargando…", working: "Operación en curso…", retry: "Recargar", pending: "Cuenta pendiente de verificación", verified: "Comprobación interna completada",
    reveal: "Mostrar IBAN completo", hide: "Ocultar IBAN", confirm: "He comprobado el titular y el IBAN por un canal independiente.",
    verify: "Registrar la comprobación", verifiedMessage: "Comprobación registrada.", checkFirst: "No uses esta cuenta sin comprobarla. Verifica también al beneficiario cuando ordenes la transferencia.",
    verifyInfo: "La comprobación interna no sustituye la verificación del beneficiario por el banco. El CRM no realiza transferencias.",
    remove: "Eliminar domicilio y datos bancarios", removeConfirm: "¿Eliminar el domicilio y los datos bancarios del CRM? Hazlo solo tras el fin de la colaboración y el pago de la última comisión, salvo obligación de conservación.", removed: "Datos para las comisiones eliminados.",
    invalidIban: "Comprueba el IBAN. Vuelve a introducirlo si has cambiado el titular.", invalidAddress: "Completa calle y número, código postal, ciudad y país.",
    stale: "Los datos cambiaron o la comprobación ya no está actualizada. Recarga antes de continuar.", denied: "Entra con tu cuenta personal. El Super Admin necesita una sesión con autenticador.",
    failed: "No se pudo completar la operación. Vuelve a intentarlo.",
  },
  en: {
    title: "Residence and commission payments", intro: "Enter your home address and the account where you receive commissions.",
    scope: "Private details, visible only to you and the Super Admin. They are never printed on your badge.",
    open: "Open private details", close: "Close private details", empty: "No commission details have been saved.",
    address: "Street and number", postcode: "Postal code", city: "Town / city", country: "Country of residence",
    addressLabel: "Home address", holder: "Account holder", iban: "IBAN", ibanHelp: "Leave blank to keep the current IBAN. If you change the account holder, re-enter the IBAN.",
    notice: "Privacy notice for commission details", acknowledge: "I have read the notice.", save: "Save details", saved: "Details saved.",
    loading: "Loading…", working: "Working…", retry: "Reload", pending: "Bank details not yet checked", verified: "Internal check completed",
    reveal: "Show full IBAN", hide: "Hide IBAN", confirm: "I checked the account holder and IBAN through an independent channel.",
    verify: "Record the check", verifiedMessage: "Check recorded.", checkFirst: "Do not use these details before checking them. Also verify the payee when arranging the transfer.",
    verifyInfo: "An internal check does not replace your bank’s payee verification. This CRM does not send payments.",
    remove: "Delete address and bank details", removeConfirm: "Delete the address and bank details from the CRM? Do this only after the collaboration ends and the last commission is settled, unless retention is required by law.", removed: "Commission details deleted.",
    invalidIban: "Check the IBAN. Enter it again if you changed the account holder.", invalidAddress: "Enter the street, postal code, city and country.",
    stale: "The details changed or the check is stale. Reload before continuing.", denied: "Sign in with your own account. The Super Admin needs a session verified with the authenticator.",
    failed: "The operation failed. Try again.",
  },
};

class CommissionError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

async function commissionApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, credentials: "same-origin", cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { code?: string } } | null;
    throw new CommissionError(response.status, body?.error?.code ?? "");
  }
  return response.json() as Promise<T>;
}

function headersFor(revision: string) { return { "content-type": "application/json", "if-match": `"${revision}"` }; }

function describeError(cause: unknown, copy: (typeof commissionCopy)[keyof typeof commissionCopy]) {
  if (cause instanceof CommissionError) {
    if (cause.status === 401 || cause.status === 403) return copy.denied;
    if (cause.code === "commission_invalid_iban") return copy.invalidIban;
    if (cause.code === "commission_address_required") return copy.invalidAddress;
    if (cause.status === 409 || cause.status === 428) return copy.stale;
  }
  return copy.failed;
}

export function CollaboratorCommissions({ reviewerTarget }: { reviewerTarget?: string }) {
  const { locale } = usePlatformLanguage();
  const copy = commissionCopy[locale];
  const review = reviewerTarget !== undefined;
  const path = review ? `/api/admin/collaborator-profiles/${encodeURIComponent(reviewerTarget)}/commissions` : "/api/collaborator-profile/commissions";
  const [open, setOpen] = useState(!review);
  const [response, setResponse] = useState<CommissionResponse | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [acknowledged, setAcknowledged] = useState(false);
  const [revealed, setRevealed] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const disclosure = useRef(0);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void commissionApi<CommissionResponse>(path, { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) { setResponse(data); setError(""); }
    }).catch((failure) => { if (!controller.signal.aborted) setError(describeError(failure, copy)); });
    return () => controller.abort();
  }, [open, path, revision, copy]);

  useEffect(() => {
    function onVisibilityChange() {
      if (document.hidden) { disclosure.current++; setRevealed(""); setConfirmed(false); }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      request.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!revealed) return;
    const timer = window.setTimeout(() => { setRevealed(""); setConfirmed(false); }, 90_000);
    return () => window.clearTimeout(timer);
  }, [revealed]);

  const details = response?.details;
  const verified = !!details?.verifiedAt;
  async function run<T>(work: (signal: AbortSignal) => Promise<T>, apply: (result: T) => void, message = "") {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError(""); setNotice("");
    try {
      const value = await work(controller.signal);
      if (!controller.signal.aborted) { apply(value); setNotice(message); }
    } catch (failure) { if (!controller.signal.aborted) setError(describeError(failure, copy)); }
    finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!response || !acknowledged) return;
    const form = event.currentTarget;
    const entries = new FormData(form);
    const address = Object.fromEntries(["street", "postcode", "city", "country"].map((name) => [name, entries.get(name)]));
    void run((signal) => commissionApi<CommissionResponse>(path, {
      method: "PATCH", signal, headers: { ...headersFor(details?.revision ?? "new"), "x-profile-notice": response.notice },
      body: JSON.stringify({ address, holder: entries.get("holder"), iban: entries.get("iban") }),
    }), (value) => { setResponse(value); const field = form.elements.namedItem("iban"); if (field instanceof HTMLInputElement) field.value = ""; notifyCollaboratorProgress(); }, copy.saved);
  }

  function reveal() {
    if (!details) return;
    const opening = ++disclosure.current;
    void run((signal) => commissionApi<{ iban: string; revision: string }>(`${path}/reveal`, {
      method: "POST", signal, headers: headersFor(details.revision),
    }), (value) => { if (opening === disclosure.current && !document.hidden && value.revision === details.revision) setRevealed(value.iban); });
  }

  function verify() {
    if (!details || !revealed || !confirmed) return;
    void run((signal) => commissionApi<CommissionResponse>(`${path}/verify`, {
      method: "POST", signal, headers: headersFor(details.revision), body: JSON.stringify({ confirmed: true }),
    }), (value) => { setResponse(value); setRevealed(""); setConfirmed(false); }, copy.verifiedMessage);
  }

  function remove() {
    if (!details || !window.confirm(copy.removeConfirm)) return;
    void run((signal) => commissionApi<CommissionResponse>(path, {
      method: "DELETE", signal, headers: headersFor(details.revision), body: JSON.stringify({ confirmed: true }),
    }), (value) => { setResponse(value); setRevealed(""); setConfirmed(false); }, copy.removed);
  }

  return <article className="data-card commission-card">
    <div className="card-head"><div><h2>{copy.title}</h2><p>{copy.intro}</p></div>
      {review && <button className="secondary" type="button" disabled={busy} onClick={() => {
        setResponse(null); setRevealed(""); setConfirmed(false); setError(""); setNotice(""); setOpen(!open);
      }}>{open ? copy.close : copy.open}</button>}
    </div>
    {open && <div className="collaborator-body collaborator-stack">
      {!response && !error && <p role="status">{copy.loading}</p>}
      {details && <span className={`collaborator-status collaborator-status--${verified ? "approved" : "pending"}`}>{verified ? copy.verified : copy.pending}</span>}
      {response && !review && <form className="collaborator-stack" key={details?.revision ?? "new"} onSubmit={save} autoComplete="off">
        <p>{copy.scope}</p>
        <div className="commission-fields">
          <label className="commission-span">{copy.address}<input name="street" defaultValue={details?.address.street} maxLength={160} required autoComplete="off" /></label>
          <label>{copy.postcode}<input name="postcode" defaultValue={details?.address.postcode} maxLength={15} required autoComplete="off" /></label>
          <label>{copy.city}<input name="city" defaultValue={details?.address.city} maxLength={90} required autoComplete="off" /></label>
          <label>{copy.country}<input name="country" defaultValue={details?.address.country} maxLength={65} required autoComplete="off" /></label>
          <label>{copy.holder}<input name="holder" defaultValue={details?.holder} maxLength={120} required autoComplete="off" /></label>
          <label className="commission-span">{copy.iban}<input name="iban" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={55} placeholder={details?.maskedIban} required={!details} />
            {details && <small>{copy.ibanHelp}</small>}
          </label>
        </div>
        <a href={response.notice} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{copy.notice}</a>
        <label className="collaborator-check"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />{copy.acknowledge}</label>
        <button type="submit" className="primary" disabled={busy || !acknowledged}>{copy.save}</button>
      </form>}
      {response && review && (!details ? <p>{copy.empty}</p> : <>
        <dl className="collaborator-details">
          <div><dt>{copy.addressLabel}</dt><dd>{details.address.street} · {details.address.postcode} {details.address.city} · {details.address.country}</dd></div>
          <div><dt>{copy.holder}</dt><dd>{details.holder}</dd></div>
          <div><dt>{copy.iban}</dt><dd className="commission-iban">{revealed || details.maskedIban}</dd></div>
        </dl>
        <button type="button" className="secondary" disabled={busy} onClick={revealed ? () => { setRevealed(""); setConfirmed(false); } : reveal}>{revealed ? copy.hide : copy.reveal}</button>
        <p>{verified ? copy.verifyInfo : copy.checkFirst}</p>
        {!verified && revealed && <>
          <label className="collaborator-check"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />{copy.confirm}</label>
          <button type="button" className="primary" disabled={!confirmed || busy} onClick={verify}>{copy.verify}</button>
        </>}
        <button type="button" className="danger collaborator-remove" disabled={busy} onClick={remove}>{copy.remove}</button>
      </>)}
      <div aria-live="polite">{busy ? copy.working : notice}</div>
      {error && <><p className="form-error collaborator-feedback" role="alert">{error}</p><button className="secondary" type="button" disabled={busy} onClick={() => {
        setRevealed(""); setConfirmed(false); setResponse(null); setError(""); setRevision((value) => value + 1);
      }}>{copy.retry}</button></>}
    </div>}
  </article>;
}
