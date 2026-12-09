"use client";

import { type FormEvent, type ReactNode, useState } from "react";
import type { UiLocale } from "./i18n";

export type AccountProfileFields = { name: string; email: string; phone: string };
type Account = { name: string; email: string; phone: string | null };

export const accountProfileCopy = {
  it: {
    title: "Dati personali", help: "Qui puoi aggiornare nome e telefono. Se cambi email, conferma il nuovo indirizzo dal collegamento che riceverai.",
    name: "Nome e cognome", email: "Email di accesso", phone: "Telefono", save: "Salva i dati personali", saving: "Salvataggio…",
    cancel: "Annulla", error: "Non è stato possibile aggiornare i dati. Riprova.",
  },
  es: {
    title: "Datos personales", help: "Aquí puedes actualizar tu nombre y teléfono. Si cambias de correo, confirma la nueva dirección con el enlace que recibirás.",
    name: "Nombre y apellidos", email: "Correo de acceso", phone: "Teléfono", save: "Guardar datos personales", saving: "Guardando…",
    cancel: "Cancelar", error: "No se pudieron actualizar los datos. Inténtalo otra vez.",
  },
  en: {
    title: "Personal details", help: "Update your name and phone number here. If you change your email address, confirm it using the link you receive.",
    name: "Full name", email: "Sign-in email", phone: "Phone", save: "Save personal details", saving: "Saving…",
    cancel: "Cancel", error: "Your details could not be updated. Try again.",
  },
};

export function AccountProfileForm({ account, locale, onSave, onCancel, children }: {
  account: Account; locale: UiLocale; onSave: (fields: AccountProfileFields) => Promise<void>; onCancel?: () => void; children?: ReactNode;
}) {
  const copy = accountProfileCopy[locale];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await onSave({
        name: String(form.get("name") ?? ""),
        email: String(form.get("email") ?? ""),
        phone: String(form.get("phone") ?? ""),
      });
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : copy.error);
    } finally {
      setBusy(false);
    }
  }

  const wide = onCancel ? "span-2" : "commission-span";
  return <form className={onCancel ? "form-grid" : "commission-fields"} onSubmit={submit} data-i18n-lock={locale} aria-busy={busy}>
    <label className={wide}>{copy.name}<input name="name" autoComplete="name" required maxLength={120} defaultValue={account.name} disabled={busy} /></label>
    <label>{copy.email}<input name="email" type="email" autoComplete="email" required defaultValue={account.email} disabled={busy} /></label>
    <label>{copy.phone}<input name="phone" type="tel" autoComplete="tel" maxLength={24} defaultValue={account.phone ?? ""} placeholder="+34…" disabled={busy} /></label>
    {children && <div className={wide}>{children}</div>}
    {error && <p className={`form-error ${wide}`} role="alert">{error}</p>}
    <div className={onCancel ? `modal-actions ${wide}` : wide}>
      {onCancel && <button type="button" onClick={onCancel}>{copy.cancel}</button>}
      <button type="submit" className="primary" disabled={busy}>{busy ? copy.saving : copy.save}</button>
    </div>
  </form>;
}
