"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { loadOfflineSnapshot, prepareDeliveryPhoto, queuePhotoAudit, saveOfflineSnapshot } from "./offline";
import { localeTag } from "./i18n";
import { buildGoogleMapsSegments, optimizeDeliveryRoute } from "./delivery-route";
import { canaryDateKey, deliveredToday } from "./distributor-delivery-visibility.js";

type Role = "super_admin" | "admin" | "sales_manager" | "sales" | "distributor";
type User = { id: string; email?: string; name: string; role: Role; island: string | null; active?: number };
type Client = { id: string; company_name: string; island: string };
type Delivery = {
  id: string; client_company?: string | null; island: string; status: string; distributor_user_id?: string; distributor_name?: string;
  scheduled_for?: string | null; quantity?: number; unit?: string; distribution_point_id?: string | null; distribution_point_name?: string | null;
  distribution_point_address?: string | null; distribution_point_latitude_e6?: number | null; distribution_point_longitude_e6?: number | null;
  created_at?: string; completed_at?: string | null; notes?: string | null;
};
type RecordRow = Record<string, string | number | null>;
type BulkUploadMode = "existing" | "pending";
type BulkUploadItem = { distributionPointId: string; name: string; area: string; quantity: string; unit: string; file: File };

type Snapshot = {
  counts: { sponsors: number; vipMembers: number; couponsIssued: number; couponsRedeemed: number; distributionPoints: number; pendingPhotoAudits: number; openSalesTasks: number; availableWalletCents: number };
  sponsors: RecordRow[];
  vipMembers: RecordRow[];
  coupons: RecordRow[];
  commissionRules: RecordRow[];
  walletEntries: RecordRow[];
  payoutRequests: RecordRow[];
  inventory: RecordRow[];
  distributionPoints: RecordRow[];
  photoAudits: RecordRow[];
  deliveriesAwaitingPhoto?: RecordRow[];
  deliveryChecks: RecordRow[];
  salesCheckins: RecordRow[];
  salesTasks: RecordRow[];
  leaderboard: RecordRow[];
  bundles: RecordRow[];
  integrations: { email: boolean; whatsapp: boolean; payments: boolean; maps: boolean; photoAi: boolean };
};

const ISLANDS = ["Tenerife", "Gran Canaria", "Lanzarote", "Fuerteventura", "La Palma"];
const WHATSAPP_URL = "https://wa.me/34602576044?text=Buongiorno%2C%20contatto%20CRMVLC%20per%20un%27informazione.";
const ARCHIVE_IMPORT_METADATA: Record<string, { name: string; area: string; quantity: string }> = {
  "WhatsApp Image 2026-10-20 at 20.49.16 (1).jpeg": { name: "Royal Kookaburra", area: "El Matorral", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.16 (2).jpeg": { name: "Cafeteria Matoburger", area: "El Matorral", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.16.jpeg": { name: "Restaurante O’Fado", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.17 (1).jpeg": { name: "Restaurante Mar Dorado", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.17 (2).jpeg": { name: "Tourist Experience Fuerteventura", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.17 (3).jpeg": { name: "Bar Claudia", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.17.jpeg": { name: "Loveliness Estetica", area: "Caleta de Fuste", quantity: "10" },
  "WhatsApp Image 2026-10-20 at 20.49.18 (1).jpeg": { name: "Arena Rock", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.18 (2).jpeg": { name: "Barceló Fuerteventura Mar", area: "Caleta de Fuste", quantity: "10" },
  "WhatsApp Image 2026-10-20 at 20.49.18 (3).jpeg": { name: "Fund Grube", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.18.jpeg": { name: "My Tapas 66", area: "Caleta de Fuste", quantity: "10" },
  "WhatsApp Image 2026-10-20 at 20.49.19.jpeg": { name: "La Bodeguita", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.20 (1).jpeg": { name: "Baku Burger", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.20 (2).jpeg": { name: "Café La Gallega", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.20 (3).jpeg": { name: "Café Dulce de Leche", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.20 (4).jpeg": { name: "Restaurante El Patio", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.20.jpeg": { name: "Restaurante S75", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.21 (1).jpeg": { name: "Café Mirante", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.21 (2).jpeg": { name: "Restaurante Venice in the Sun", area: "Caleta de Fuste", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.21.jpeg": { name: "Kobe Steak House", area: "Caleta de Fuste", quantity: "10" },
  "WhatsApp Image 2026-10-20 at 20.49.22 (1).jpeg": { name: "Restaurante Café del Mar", area: "Ajuy", quantity: "5" },
  "WhatsApp Image 2026-10-20 at 20.49.22 (2).jpeg": { name: "Restaurante Fado Rock", area: "Caleta de Fuste", quantity: "10" },
  "WhatsApp Image 2026-10-20 at 20.49.22.jpeg": { name: "Nur Bistrot", area: "Caleta de Fuste", quantity: "5" },
};
const TABS = [
  ["overview", "Regia"],
  ["vip", "VIP & Sponsor"],
  ["finance", "Finanza"],
  ["inventory", "Spazi"],
  ["distribution", "Foto e locali"],
  ["report", "Report Punti"],
  ["sales", "Sales Ops"],
] as const;
const REPORT_TAB_ROLES = ["super_admin", "admin", "sales_manager"] as const;
type OperationsTab = (typeof TABS)[number][0];

class RequestError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const isJson = (response.headers.get("content-type") ?? "").includes("application/json");
  const payload = isJson ? await response.json() as { error?: { message?: string } } & T : null;
  if (!response.ok) throw new RequestError(payload?.error?.message ?? "Operazione non riuscita.", response.status);
  return payload as T;
}

async function post(path: string, value: Record<string, unknown>) {
  return request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
}

function euros(cents: number) {
  return new Intl.NumberFormat(localeTag(), { style: "currency", currency: "EUR" }).format(cents / 100);
}

function when(value: unknown) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(localeTag(), { dateStyle: "short", timeStyle: "short" }).format(new Date(String(value)));
}

export function OperationsHub({ user, clients, users, deliveries, notify, initialTab, onDataChanged }: {
  user: User;
  clients: Client[];
  users: User[];
  deliveries: Delivery[];
  onDataChanged?: () => Promise<void>;
  notify: (text: string, tone?: "ok" | "error") => void;
  initialTab?: OperationsTab;
}) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [tab, setTab] = useState<OperationsTab>(user.role === "distributor" ? "distribution" : initialTab ?? "overview");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const result = await request<Snapshot>("/api/operations");
      setData(result);
      await saveOfflineSnapshot(`operations:${user.id}`, user.id, result);
    } catch (error) {
      if (!(error instanceof RequestError)) {
        const cached = await loadOfflineSnapshot<Snapshot>(`operations:${user.id}`).catch(() => null);
        if (cached?.userId === user.id) {
          setData(cached.value);
          notify("Moduli operativi disponibili in sola lettura offline.");
          return;
        }
      }
      notify(error instanceof Error ? error.message : "Moduli non disponibili.", "error");
    }
  }, [notify, user.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    const online = () => { void refresh(); };
    window.addEventListener("online", online);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", online);
    };
  }, [refresh]);

  useEffect(() => {
    const refreshVisibleData = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      void Promise.all([refresh(), onDataChanged?.().catch(() => undefined)]);
    };
    const interval = window.setInterval(refreshVisibleData, user.role === "distributor" ? 20_000 : 45_000);
    const visibilityChanged = () => {
      if (document.visibilityState === "visible") refreshVisibleData();
    };
    document.addEventListener("visibilitychange", visibilityChanged);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", visibilityChanged);
    };
  }, [onDataChanged, refresh, user.role]);

  // Dopo ogni modifica ricarica anche le consegne del CRM: lo storico dei punti le legge da lì.
  async function refreshAll() {
    await Promise.all([refresh(), onDataChanged?.().catch(() => undefined)]);
  }

  async function run(action: () => Promise<unknown>, success: string, form?: HTMLFormElement) {
    setBusy(true);
    try {
      await action();
      form?.reset();
      notify(success);
      await refreshAll();
    } catch (error) { notify(error instanceof Error ? error.message : "Operazione non riuscita.", "error"); }
    finally { setBusy(false); }
  }

  async function submitPhotoAudit(event: FormEvent<HTMLFormElement>): Promise<boolean> {
    event.preventDefault();
    const form = event.currentTarget;
    // I dati si leggono subito, prima di attendere il GPS: il modulo resta aperto finché il server non conferma.
    const formData = new FormData(form);
    setBusy(true);
    try {
      const location = await currentLocation();
      const deliveryId = String(formData.get("deliveryId") ?? "");
      const distributionPointId = String(formData.get("distributionPointId") ?? "");
      const quantity = String(formData.get("quantity") ?? "");
      const unit = String(formData.get("unit") ?? "copie");
      const reminderDays = String(formData.get("reminderDays") ?? "7");
      const selected = formData.get("photo");
      if (!(selected instanceof File) || selected.size === 0) {
        throw new Error("Scatta la fotografia della consegna.");
      }
      if (!deliveryId && (user.role !== "distributor" || !distributionPointId || Number(quantity) < 1)) {
        throw new Error("Seleziona una consegna oppure un punto e indica la quantità consegnata.");
      }
      const photo = await prepareDeliveryPhoto(selected);
      let queued = !navigator.onLine;
      let alreadyRegistered = false;
      let outsideZone = false;
      let relocated = false;
      if (!queued) {
        const upload = new FormData();
        upload.set("deliveryId", deliveryId);
        if (quantity) upload.set("quantity", quantity);
        if (!deliveryId) {
          upload.set("distributionPointId", distributionPointId);
          upload.set("unit", unit);
          upload.set("reminderDays", reminderDays);
        }
        upload.set("latitude", String(location.latitude));
        upload.set("longitude", String(location.longitude));
        upload.set("photo", photo, photo.name);
        try {
          let result: { alreadyRegistered?: boolean };
          try {
            result = await request<{ alreadyRegistered?: boolean }>("/api/operations/photo-audits", { method: "POST", body: upload });
          } catch (error) {
            // Troppo lontano dal punto registrato: spesso è la posizione del punto a essere sbagliata.
            // Il distributore può registrare comunque: il rifornimento viene salvato e segnalato come fuori zona.
            const distance = error instanceof RequestError && error.status === 422 ? /Sei a (\d+) m/.exec(error.message)?.[1] : null;
            if (!distance || deliveryId) throw error;
            const confirmed = window.confirm(`Risulti a ${Number(distance).toLocaleString(localeTag())} m dalla posizione salvata per questo punto.\n\nSe sei davvero al locale, premi OK: il rifornimento viene registrato e segnalato come fuori zona.\nSe non sei al locale, premi Annulla.`);
            if (!confirmed) throw error;
            upload.set("outsideZone", "1");
            result = await request<{ alreadyRegistered?: boolean }>("/api/operations/photo-audits", { method: "POST", body: upload });
            outsideZone = true;
            const point = data?.distributionPoints.find((row) => String(row.id) === distributionPointId);
            if (point && String(point.created_by ?? "") === user.id && window.confirm("Vuoi correggere la posizione di questo punto con quella dove ti trovi adesso? Fallo solo se sei davanti al locale.")) {
              await post("/api/operations/distribution-points/relocate", { id: distributionPointId, latitude: location.latitude, longitude: location.longitude })
                .then(() => { relocated = true; })
                .catch(() => undefined);
            }
          }
          if (result?.alreadyRegistered) alreadyRegistered = true;
        } catch (error) {
          if (error instanceof RequestError) throw error;
          queued = true;
        }
      }
      if (queued) {
        // Senza rete anche il rifornimento libero resta salvato sul telefono e parte appena torna la connessione.
        await queuePhotoAudit({
          userId: user.id,
          deliveryId,
          photo,
          filename: photo.name,
          latitude: location.latitude,
          longitude: location.longitude,
          ...(!deliveryId ? { distributionPointId, quantity, unit, reminderDays } : quantity ? { quantity } : {}),
        });
      }

      form.reset();
      notify(queued
        ? "Nessuna rete: rifornimento salvato sul telefono. Verrà inviato da solo appena torna la connessione."
        : alreadyRegistered
          ? "Questo rifornimento era già stato registrato: nessun doppione creato."
          : outsideZone
            ? `Rifornimento registrato (fuori zona)${relocated ? ". Posizione del punto corretta" : ""}.`
            : user.role === "distributor"
            ? `Rifornimento registrato${quantity ? `: ${quantity} ${unit}` : ""}.`
            : "Verifica fotografica inviata.");
      if (!queued) await refreshAll();
      return true;
    } catch (error) {
      notify(error instanceof Error ? `Rifornimento NON registrato: ${error.message}` : "Rifornimento NON registrato.", "error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitPhotoAuditReplace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    try {
      const formData = new FormData(form);
      const auditId = String(formData.get("auditId") ?? "");
      const selected = formData.get("photo");
      if (!auditId) throw new Error("Foto non valida.");
      if (!(selected instanceof File) || selected.size === 0) throw new Error("Scatta o scegli la nuova foto.");
      const photo = await prepareDeliveryPhoto(selected);
      const upload = new FormData();
      upload.set("auditId", auditId);
      if (user.role === "distributor") {
        const location = await currentLocation();
        upload.set("latitude", String(location.latitude));
        upload.set("longitude", String(location.longitude));
      }
      upload.set("photo", photo, photo.name);
      await request("/api/operations/photo-audits/replace", { method: "POST", body: upload });
      form.reset();
      notify("Foto sostituita.");
      await refreshAll();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Sostituzione non riuscita.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function submitPointRegistration(event: FormEvent<HTMLFormElement>): Promise<boolean> {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    setBusy(true);
    try {
      if (!navigator.onLine) throw new Error("La registrazione di un nuovo punto richiede la rete.");
      // Il GPS è facoltativo: senza posizione il punto viene salvato e la posizione si completa dopo.
      let location: { latitude: number; longitude: number } | null = null;
      if (formData.get("withoutGps") !== "on") {
        try {
          location = await currentLocation();
        } catch {
          if (!window.confirm("GPS non disponibile. Vuoi registrare il punto senza posizione e completarla in un secondo momento?")) {
            throw new Error("Registrazione annullata: attiva la posizione oppure spunta «Registra senza GPS».");
          }
        }
      }
      const name = String(formData.get("name") ?? "");
      const address = String(formData.get("address") ?? "");
      const quantity = String(formData.get("quantity") ?? "1");
      const unit = String(formData.get("unit") ?? "copie");
      const reminderDays = String(formData.get("reminderDays") ?? "7");
      const selected = formData.get("photo");
      if (!name || !address) throw new Error("Indica nome e indirizzo del punto vendita.");
      if (!(selected instanceof File) || selected.size === 0) throw new Error("Scatta la foto del punto vendita.");

      const photo = await prepareDeliveryPhoto(selected);
      const upload = new FormData();
      upload.set("name", name);
      upload.set("address", address);
      upload.set("quantity", quantity);
      upload.set("unit", unit);
      upload.set("reminderDays", reminderDays);
      if (location) {
        upload.set("latitude", String(location.latitude));
        upload.set("longitude", String(location.longitude));
      }
      upload.set("photo", photo, photo.name);
      const result = await request<{ locationStatus?: string; locationSource?: string }>("/api/operations/distribution-points/self-register", { method: "POST", body: upload });

      form.reset();
      notify(result.locationStatus === "pending"
        ? "Punto salvato senza posizione: completala dalla lista «Posizione da completare» quando puoi."
        : result.locationSource === "address"
          ? "Punto registrato con la posizione ricavata dall'indirizzo e pubblicato nelle mappe."
          : "Punto approvato e pubblicato nella home e nelle mappe.");
      await refreshAll();
      return true;
    } catch (error) {
      notify(error instanceof Error ? `Punto NON registrato: ${error.message}` : "Punto NON registrato.", "error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitDeliveryCheck(event: FormEvent<HTMLFormElement>): Promise<boolean> {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    setBusy(true);
    try {
      if (!navigator.onLine) throw new Error("Il controllo del punto richiede la rete.");
      const location = await currentLocation();
      const distributionPointId = String(formData.get("distributionPointId") ?? "");
      const quantityFound = String(formData.get("quantityFound") ?? "0");
      const notes = String(formData.get("notes") ?? "");
      const reminderDays = String(formData.get("reminderDays") ?? "7");
      const selected = formData.get("photo");
      if (!distributionPointId) throw new Error("Seleziona il punto da controllare.");
      if (!(selected instanceof File) || selected.size === 0) throw new Error("Scatta la foto del punto al ritiro.");

      const photo = await prepareDeliveryPhoto(selected);
      const upload = new FormData();
      upload.set("distributionPointId", distributionPointId);
      upload.set("quantityFound", quantityFound);
      upload.set("notes", notes);
      upload.set("reminderDays", reminderDays);
      upload.set("latitude", String(location.latitude));
      upload.set("longitude", String(location.longitude));
      upload.set("photo", photo, photo.name);
      await request("/api/operations/delivery-checks", { method: "POST", body: upload });

      form.reset();
      notify("Controllo registrato.");
      await refreshAll();
      return true;
    } catch (error) {
      notify(error instanceof Error ? `Controllo NON registrato: ${error.message}` : "Controllo NON registrato.", "error");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitBulkPhotoAudit(
    mode: BulkUploadMode,
    distributorId: string,
    items: BulkUploadItem[],
    onProgress: (index: number, status: "ok" | "error", message?: string) => void,
  ) {
    if (!distributorId) { notify("Seleziona il distributore.", "error"); return; }
    if (!items.length) { notify("Aggiungi almeno una foto.", "error"); return; }
    setBusy(true);
    let okCount = 0;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      try {
        if (mode === "existing" && !item.distributionPointId) throw new Error("Seleziona il punto di distribuzione per questa foto.");
        if (mode === "pending" && (!item.name.trim() || !item.area.trim())) throw new Error("Inserisci nome del locale e zona.");
        if (!(item.file instanceof File) || item.file.size === 0) throw new Error("Foto mancante.");
        const photo = await prepareDeliveryPhoto(item.file);
        const upload = new FormData();
        upload.set("distributorId", distributorId);
        if (mode === "existing") upload.set("distributionPointId", item.distributionPointId);
        else {
          upload.set("name", item.name);
          upload.set("area", item.area);
        }
        upload.set("quantity", item.quantity || "1");
        upload.set("unit", item.unit || "copie");
        upload.set("reminderDays", "7");
        upload.set("photo", photo, photo.name);
        await request(mode === "pending" ? "/api/operations/distribution-points/import-draft" : "/api/operations/photo-audits", { method: "POST", body: upload });
        okCount += 1;
        onProgress(index, "ok");
      } catch (error) {
        onProgress(index, "error", error instanceof Error ? error.message : "Caricamento non riuscito.");
      }
    }
    notify(mode === "pending"
      ? `${okCount}/${items.length} nuovi locali caricati, attribuiti e segnati da completare.`
      : `${okCount}/${items.length} foto caricate e attribuite al distributore.`, okCount === items.length ? "ok" : "error");
    await refreshAll();
    setBusy(false);
  }

  async function submitPointLocation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    try {
      const formData = new FormData(form);
      let latitude = String(formData.get("latitude") ?? "").trim();
      let longitude = String(formData.get("longitude") ?? "").trim();
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const useAddressOnly = submitter?.getAttribute("data-mode") === "address";
      if (formData.get("captureCurrentLocation") === "1" && !useAddressOnly) {
        const location = await currentLocation();
        latitude = String(location.latitude);
        longitude = String(location.longitude);
      }
      await post("/api/operations/distribution-points/complete-location", {
        id: formData.get("id"),
        name: formData.get("name"),
        address: formData.get("address"),
        latitude,
        longitude,
      });
      notify("Indirizzo e posizione del locale completati.");
      await refreshAll();
    } catch (error) {
      notify(error instanceof Error ? error.message : "Posizione non salvata.", "error");
    } finally {
      setBusy(false);
    }
  }

  if (!data) return <section className="ops-page"><div className="module-loading"><span /><p>Caricamento moduli operativi…</p></div></section>;

  return <section className="ops-page operations-hub">
    <div className="hub-heading">
      {user.role === "distributor"
        ? <div><small>CRMVLC</small><h1>Le tue consegne</h1><p>Punti vendita, consegne di oggi e rifornimenti.</p></div>
        : <div><small>CRMVLC · infrastruttura completa</small><h1>Regia operativa</h1><p>Sei moduli con dati reali, audit e separazione per isola.</p></div>}
      <div className="hub-live"><span /> Dati sincronizzati</div>
    </div>
    <div className="hub-tabs" role="tablist" aria-label="Moduli CRMVLC">
      {TABS.filter(([key]) => (user.role !== "distributor" || key === "distribution") && (key !== "report" || REPORT_TAB_ROLES.includes(user.role as typeof REPORT_TAB_ROLES[number]))).map(([key, label]) => <button key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>{label}</button>)}
    </div>

    {tab === "overview" && user.role !== "distributor" && <Overview data={data} user={user} />}
    {tab === "vip" && user.role !== "distributor" && <VipPanel data={data} user={user} clients={clients} busy={busy} run={run} />}
    {tab === "finance" && user.role !== "distributor" && <FinancePanel data={data} user={user} busy={busy} run={run} />}
    {tab === "inventory" && user.role !== "distributor" && <InventoryPanel data={data} user={user} busy={busy} run={run} />}
    {tab === "distribution" && <GeoAuditPanel data={data} user={user} users={users} clients={clients} deliveries={deliveries} busy={busy} run={run} submitPhotoAudit={submitPhotoAudit} submitPointRegistration={submitPointRegistration} submitDeliveryCheck={submitDeliveryCheck} submitBulkPhotoAudit={submitBulkPhotoAudit} submitPointLocation={submitPointLocation} submitPhotoAuditReplace={submitPhotoAuditReplace} />}
    {tab === "report" && REPORT_TAB_ROLES.includes(user.role as typeof REPORT_TAB_ROLES[number]) && <ReportPanel data={data} />}
    {tab === "sales" && user.role !== "distributor" && <SalesPanel data={data} user={user} users={users} clients={clients} busy={busy} run={run} />}
  </section>;
}

function Overview({ data, user }: { data: Snapshot; user: User }) {
  const integrations = [
    ["Email OTP", data.integrations.email, "Identità e ricevute"],
    ["WhatsApp", data.integrations.whatsapp, "Chat diretta · +34 602 576 044"],
    ["Stripe / SEPA", data.integrations.payments, "Incassi ricorrenti"],
    ["Mappe", data.integrations.maps, "Percorsi e mappe pubbliche"],
    ["AI fotografica", data.integrations.photoAi, "Controllo qualità immagini"],
  ] as const;
  return <>
    <div className="hub-metrics">
      <HubMetric label="Sponsor attivi" value={data.counts.sponsors} note="directory VIP" />
      <HubMetric label="Membri VIP" value={data.counts.vipMembers} note="consenso registrato" />
      <HubMetric label="Coupon usati" value={data.counts.couponsRedeemed} note={`${data.counts.couponsIssued} ancora validi`} />
      <HubMetric label="Punti distribuzione" value={data.counts.distributionPoints} note="sulle cinque isole" />
      <HubMetric label="Foto da verificare" value={data.counts.pendingPhotoAudits} note="audit geolocalizzato" />
      <HubMetric label="Task commerciali" value={data.counts.openSalesTasks} note="ancora aperti" />
    </div>
    <div className="hub-two">
      <div className="module-card">
        <header><div><span className="module-index">01</span><h2>Stato piattaforma</h2></div><small>Perimetro: {user.island ?? "tutte le isole"}</small></header>
        <div className="integration-list">{integrations.map(([label, connected, note]) => <div key={label}><span className={`integration-dot ${connected ? "connected" : "pending"}`} /><div><strong>{label}</strong><small>{note}</small></div>{label === "WhatsApp" ? <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">Apri chat</a> : <b>{connected ? "Collegato" : "Da collegare"}</b>}</div>)}</div>
      </div>
      <div className="module-card readiness-card">
        <header><div><span className="module-index">02</span><h2>Copertura moduli</h2></div></header>
        <div className="readiness-list">
          <Progress label="CRM, preventivi e contratti" value={90} />
          <Progress label="VIP Pass e sponsor" value={55} />
          <Progress label="Finanza e commissioni" value={45} />
          <Progress label="Distribuzione e foto" value={55} />
          <Progress label="Sales workflow" value={60} />
        </div>
        <p className="truth-note"><strong>Nota operativa:</strong> “Da collegare” significa che il modulo conserva già i dati, ma non comunica ancora con il servizio esterno.</p>
      </div>
    </div>
  </>;
}

function VipPanel({ data, user, clients, busy, run }: PanelProps & { clients: Client[] }) {
  const canManage = ["super_admin", "admin", "sales_manager"].includes(user.role);
  return <div className="hub-stack">
    <div className="hub-three">
      {canManage && <ActionCard index="01" title="Nuovo sponsor" text="Directory, vantaggio e PIN di redemption.">
        <form onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); void run(() => post("/api/operations/sponsors", { name: fd.get("name"), island: fd.get("island"), category: fd.get("category"), offerTitle: fd.get("offerTitle"), discountText: fd.get("discountText"), merchantPin: fd.get("merchantPin"), clientId: fd.get("clientId") }), "Sponsor creato.", form); }}>
          <input name="name" placeholder="Nome sponsor" required />
          <select name="clientId"><option value="">Nessun cliente collegato</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.company_name}</option>)}</select>
          <IslandSelect user={user} />
          <input name="category" placeholder="Categoria (es. Ristorante)" required />
          <input name="offerTitle" placeholder="Titolo offerta" required />
          <input name="discountText" placeholder="Vantaggio (es. -15%)" required />
          <input name="merchantPin" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="PIN negozio · 4 cifre" required />
          <button className="primary" disabled={busy}>Crea sponsor</button>
        </form>
      </ActionCard>}
      <ActionCard index="02" title="Nuovo membro VIP" text="Registrazione 1-click con consenso.">
        <form onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); void run(() => post("/api/operations/vip-members", { name: fd.get("name"), phone: fd.get("phone"), island: fd.get("island"), consent: fd.get("consent") === "on" }), "Membro VIP registrato.", form); }}>
          <input name="name" placeholder="Nome e cognome" required />
          <input name="phone" placeholder="WhatsApp +34…" required />
          <IslandSelect user={user} />
          <label className="check-line"><input name="consent" type="checkbox" required /> Consenso contatto e regolamento</label>
          <button className="primary" disabled={busy}>Registra</button>
        </form>
      </ActionCard>
      <ActionCard index="03" title="Emetti coupon" text="Codice unico, tracciato e valido 30 giorni.">
        <form onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); void run(() => post("/api/operations/coupons", { sponsorId: fd.get("sponsorId"), memberId: fd.get("memberId") }), "Coupon emesso.", form); }}>
          <select name="sponsorId" required><option value="">Seleziona sponsor</option>{data.sponsors.map((row) => <option key={String(row.id)} value={String(row.id)}>{row.name} · {row.island}</option>)}</select>
          <select name="memberId" required><option value="">Seleziona membro VIP</option>{data.vipMembers.map((row) => <option key={String(row.id)} value={String(row.id)}>{row.name} · {row.phone}</option>)}</select>
          <button className="primary" disabled={busy || !data.sponsors.length || !data.vipMembers.length}>Genera codice</button>
        </form>
      </ActionCard>
    </div>
    <div className="hub-two">
      <DataCard title="Sponsor e offerte" count={data.sponsors.length}>{data.sponsors.length ? data.sponsors.map((row) => <ListRow key={String(row.id)} title={String(row.name)} subtitle={`${row.category} · ${row.island}`} meta={String(row.discount_text)} status={String(row.status)} />) : <MiniEmpty text="Nessuno sponsor registrato." />}</DataCard>
      <DataCard title="Coupon e redemption" count={data.coupons.length}>{data.coupons.length ? data.coupons.map((row) => <ListRow key={String(row.id)} title={String(row.code)} subtitle={`${row.member_name} → ${row.sponsor_name}`} meta={row.redeemed_at ? `Usato ${when(row.redeemed_at)}` : `Scade ${when(row.expires_at)}`} status={String(row.status)} />) : <MiniEmpty text="Nessun coupon emesso." />}</DataCard>
    </div>
  </div>;
}

function FinancePanel({ data, user, busy, run }: PanelProps) {
  return <div className="hub-stack">
    <div className="hub-metrics compact"><HubMetric label="Disponibile" value={euros(data.counts.availableWalletCents)} note="wallet nel tuo perimetro" /><HubMetric label="Richieste" value={data.payoutRequests.filter((row) => row.status === "requested").length} note="da processare" /><HubMetric label="Regole attive" value={data.commissionRules.filter((row) => Number(row.active) === 1).length} note="commissioni" /></div>
    <div className="hub-two">
      <ActionCard index="01" title="Richiedi liquidazione" text="Il sistema blocca richieste oltre il saldo disponibile.">
        <form onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); void run(() => post("/api/operations/payout-requests", { amountEuros: fd.get("amountEuros"), note: fd.get("note") }), "Richiesta inviata.", form); }}>
          <input name="amountEuros" type="number" min="10" step="0.01" placeholder="Importo €" required />
          <input name="note" placeholder="Nota facoltativa" />
          <button className="primary" disabled={busy}>Richiedi pagamento</button>
        </form>
      </ActionCard>
      {user.role === "super_admin" && <ActionCard index="02" title="Regola commissione" text="Percentuale globale o specifica per isola.">
        <form onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); void run(() => post("/api/operations/commission-rules", { name: fd.get("name"), role: fd.get("role"), island: fd.get("island") || null, ratePercent: fd.get("ratePercent") }), "Regola commissione creata.", form); }}>
          <input name="name" placeholder="Nome regola" required />
          <select name="role" required><option value="sales">Sales</option><option value="sales_manager">Sales Manager</option><option value="distributor">Distributore</option></select>
          <select name="island"><option value="">Tutte le isole</option>{ISLANDS.map((island) => <option key={island}>{island}</option>)}</select>
          <input name="ratePercent" type="number" min="0" max="100" step="0.01" placeholder="Percentuale" required />
          <button className="primary" disabled={busy}>Salva regola</button>
        </form>
      </ActionCard>}
    </div>
    <div className="hub-two">
      <DataCard title="Movimenti wallet" count={data.walletEntries.length}>{data.walletEntries.length ? data.walletEntries.map((row) => <ListRow key={String(row.id)} title={String(row.description)} subtitle={`${row.user_name} · ${when(row.created_at)}`} meta={euros(Number(row.amount_cents))} status={String(row.status)} />) : <MiniEmpty text="I movimenti nasceranno da contratti e consegne approvate." />}</DataCard>
      <DataCard title="Richieste pagamento" count={data.payoutRequests.length}>{data.payoutRequests.length ? data.payoutRequests.map((row) => <div className="hub-list-row" key={String(row.id)}><div><strong>{row.user_name}</strong><small>{when(row.created_at)}</small></div><b>{euros(Number(row.amount_cents))}</b><span className={`module-status ${row.status}`}>{row.status}</span>{user.role === "super_admin" && row.status === "requested" && <div className="inline-actions"><button disabled={busy} onClick={() => void run(() => post("/api/operations/payout-requests/review", { id: row.id, status: "approved" }), "Pagamento approvato.")}>Approva</button><button disabled={busy} onClick={() => void run(() => post("/api/operations/payout-requests/review", { id: row.id, status: "rejected" }), "Pagamento rifiutato.")}>Rifiuta</button></div>}</div>) : <MiniEmpty text="Nessuna richiesta di pagamento." />}</DataCard>
    </div>
  </div>;
}

function InventoryPanel({ data, user, busy, run }: PanelProps) {
  const canManage = ["super_admin", "admin", "sales_manager"].includes(user.role);
  return <div className="hub-stack">
    {canManage && <ActionCard index="01" title="Nuovo spazio editoriale" text="Inventario per numero, isola e formato.">
      <form className="wide-form" onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); void run(() => post("/api/operations/inventory", Object.fromEntries(fd)), "Spazio creato.", form); }}>
        <input name="issueLabel" placeholder="Numero (es. Settembre 2026)" required /><IslandSelect user={user} /><input name="slotCode" placeholder="Codice (es. P04-A)" required /><input name="slotName" placeholder="Nome spazio" required /><input name="widthMm" type="number" min="1" placeholder="Larghezza mm" required /><input name="heightMm" type="number" min="1" placeholder="Altezza mm" required /><button className="primary" disabled={busy}>Aggiungi spazio</button>
      </form>
    </ActionCard>}
    <div className="inventory-grid">{data.inventory.length ? data.inventory.map((row) => <article key={String(row.id)} className={`inventory-slot ${row.status}`}><header><span>{row.slot_code}</span><b>{row.status}</b></header><h3>{row.slot_name}</h3><p>{row.issue_label} · {row.island}</p><small>{row.width_mm} × {row.height_mm} mm</small>{canManage && <div className="inline-actions"><button disabled={busy} onClick={() => void run(() => post("/api/operations/inventory/status", { id: row.id, status: "held" }), "Spazio bloccato.")}>Blocca</button><button disabled={busy} onClick={() => void run(() => post("/api/operations/inventory/status", { id: row.id, status: "available" }), "Spazio liberato.")}>Libera</button></div>}</article>) : <MiniEmpty text="Crea il primo menabò commerciale." />}</div>
    <div className="bundle-strip"><div><small>Pacchetti preset</small><h2>Entry · Business · VIP</h2></div>{data.bundles.map((row) => <div key={String(row.id)}><strong>{row.name}</strong><span>{euros(Number(row.monthly_price_cents))}/mese</span><small>{row.description}</small></div>)}</div>
  </div>;
}

function GeoAuditPanel({ data, user, users, clients, deliveries, busy, run, submitPhotoAudit, submitPointRegistration, submitDeliveryCheck, submitBulkPhotoAudit, submitPointLocation, submitPhotoAuditReplace }: PanelProps & {
  users: User[];
  clients: Client[];
  deliveries: Delivery[];
  submitPhotoAudit: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  submitPointRegistration: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  submitDeliveryCheck: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  submitBulkPhotoAudit: (
    mode: BulkUploadMode,
    distributorId: string,
    items: BulkUploadItem[],
    onProgress: (index: number, status: "ok" | "error", message?: string) => void,
  ) => Promise<void>;
  submitPointLocation: (event: FormEvent<HTMLFormElement>) => void;
  submitPhotoAuditReplace: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const canManage = ["super_admin", "admin", "sales_manager"].includes(user.role);
  const freeConfirmationPoints = data.distributionPoints;
  const awaitingPhoto = data.deliveriesAwaitingPhoto ?? [];
  const nowMs = Date.now();
  const isOverdue = (row: RecordRow) => Boolean(row.next_check_due_at) && new Date(String(row.next_check_due_at)).getTime() <= nowMs;
  const [pointDetail, setPointDetail] = useState<RecordRow | null>(null);
  return <div className="hub-stack">
    <DailyRouteCard deliveries={deliveries} user={user} />
    {user.role === "distributor" && awaitingPhoto.length > 0 && <ActionCard index="✓" title="Foto da aggiungere" text="Allega una foto a una consegna già registrata. La giacenza non cambia.">
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        void run(async () => {
          const file = fields.get("photo");
          if (!(file instanceof File) || !file.size) throw new Error("Scegli la foto della consegna.");
          const photo = await prepareDeliveryPhoto(file);
          const upload = new FormData();
          upload.set("deliveryId", String(fields.get("deliveryId") ?? ""));
          upload.set("photo", photo, photo.name);
          await request("/api/operations/photo-audits/attach", { method: "POST", body: upload });
        }, "Foto allegata. Giacenza invariata.", form);
      }}>
        <label>Consegna già effettuata
          <select name="deliveryId" required>
            <option value="">Seleziona consegna</option>
            {awaitingPhoto.map((row) => <option value={String(row.id)} key={String(row.id)}>{row.point_name ?? "Punto"} · {row.delivery_date} · {row.quantity} {row.unit}</option>)}
          </select>
        </label>
        <PhotoPickerField capture={false} />
        <button className="primary" disabled={busy}>Allega foto alla consegna</button>
      </form>
    </ActionCard>}
    {user.role === "distributor" && <DistributorPointsBoard userId={user.id} points={freeConfirmationPoints} deliveries={deliveries} deliveryChecks={data.deliveryChecks} photoAudits={data.photoAudits} busy={busy} run={run} submitPointRegistration={submitPointRegistration} submitRefill={submitPhotoAudit} submitDeliveryCheck={submitDeliveryCheck} submitAssignedDelivery={submitPhotoAudit} submitPointLocation={submitPointLocation} submitPhotoAuditReplace={submitPhotoAuditReplace} />}
    <div className="hub-two">
      {canManage && <ActionCard index="01" title="Punto distribuzione" text="Coordinate, capacità, stock e visibilità pubblica.">
        <form onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); void run(() => post("/api/operations/distribution-points", { ...Object.fromEntries(fd), publicVisible: fd.get("publicVisible") === "on" }), "Punto salvato. Se la posizione non è ricavabile dall'indirizzo, lo trovi tra i punti con posizione da completare.", form); }}>
          <input name="name" placeholder="Nome punto" required /><select name="clientId"><option value="">Nessun cliente collegato</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.company_name}</option>)}</select><IslandSelect user={user} /><input name="address" placeholder="Indirizzo" required /><div className="field-pair"><input name="latitude" type="number" step="0.000001" placeholder="Latitudine (facoltativa)" /><input name="longitude" type="number" step="0.000001" placeholder="Longitudine (facoltativa)" /></div><p className="form-microcopy">Senza coordinate il CRM le ricava dall’indirizzo; se non ci riesce, il punto resta «posizione da completare» e non compare sulla mappa pubblica finché non viene completato.</p><div className="field-pair"><input name="capacity" type="number" min="0" placeholder="Capacità" required /><input name="stock" type="number" min="0" placeholder="Stock" required /></div><label className="check-line"><input type="checkbox" name="publicVisible" defaultChecked /> Visibile nella mappa pubblica</label><button className="primary" disabled={busy}>Salva punto</button>
        </form>
      </ActionCard>}
      {user.role !== "distributor" && <ActionCard index="02" title="Foto di consegna" text="Conferma una consegna già assegnata con foto, posizione e controllo geofence.">
        <form onSubmit={submitPhotoAudit}>
          <select name="deliveryId" required><option value="">Seleziona consegna</option>{deliveries.filter((delivery) => delivery.status !== "delivered").map((delivery) => <option key={delivery.id} value={delivery.id}>{delivery.client_company ?? delivery.distribution_point_name ?? delivery.id} · {delivery.island}</option>)}</select>
          <PhotoPickerField />
          <p className="form-microcopy">Foto, coordinate e orario vengono acquisiti insieme.</p>
          <button className="primary" disabled={busy || !deliveries.length}>Scatta foto e registra consegna</button>
        </form>
      </ActionCard>}
      {canManage && <BulkPhotoUploadCard users={users} distributionPoints={data.distributionPoints} busy={busy} onSubmit={submitBulkPhotoAudit} />}
      {(user.role === "super_admin" || user.role === "admin") && <AdminDeclaredRefillCard points={data.distributionPoints} users={users} busy={busy} run={run} />}
    </div>
    <div className="hub-two">
      <DataCard title="Punti e stock" count={data.distributionPoints.length}>
        <a className="public-map-link" href="/mappe" target="_blank" rel="noopener noreferrer">Apri mappa pubblica ↗</a>
        {data.distributionPoints.length ? data.distributionPoints.map((row) => {
          const pending = row.location_status === "pending";
          return <div className="hub-list-row" key={String(row.id)} style={{ flexWrap: "wrap" }}>
            {pending && <PointPhotoThumb pointId={String(row.id)} size={72} />}
            <button type="button" className="point-row-trigger" onClick={() => setPointDetail(row)} style={{ flex: "1 1 220px", textAlign: "left", background: "none", border: "none", padding: 0, cursor: "pointer" }}>
              <strong>{row.name}</strong>
              <small>{pending ? `${row.area ?? "Zona non indicata"} · ${row.island}` : `${row.address} · ${row.island}`}{Number(row.self_registered) === 1 ? " · registrato da distributore" : ""}</small>
              {pending
                ? <small className="ai-review">POSIZIONE DA COMPLETARE · assegnato a {row.assigned_distributor_name ?? row.assigned_distributor_email ?? "distributore"}</small>
                : row.next_check_due_at && <small className={isOverdue(row) ? "ai-review" : ""}>{isOverdue(row) ? "Da controllare" : `Controllo entro ${when(row.next_check_due_at)}`}</small>}
            </button>
            <b className={!pending && Number(row.stock) <= Math.max(5, Number(row.capacity) * .15) ? "low-stock" : ""}>{row.stock}/{row.capacity}</b>
            <button type="button" className="mini-link" onClick={() => setPointDetail(row)}>Scheda →</button>
            {pending && <form style={{ flexBasis: "100%" }} onSubmit={submitPointLocation}>
              <input type="hidden" name="id" value={String(row.id)} />
              <input name="name" defaultValue={String(row.name ?? "")} placeholder="Nome del locale" required maxLength={120} />
              <input name="address" placeholder="Indirizzo completo" required maxLength={260} />
              <div className="field-pair"><input name="latitude" type="number" step="0.000001" placeholder="Latitudine (oppure lascia vuoto)" /><input name="longitude" type="number" step="0.000001" placeholder="Longitudine (oppure lascia vuoto)" /></div>
              <p className="form-microcopy">Se lasci vuote le coordinate, il CRM prova a ricavarle dall’indirizzo.</p>
              <button className="primary" disabled={busy}>Completa indirizzo e posizione</button>
            </form>}
          </div>;
        }) : <MiniEmpty text="Nessun punto geolocalizzato." />}
      </DataCard>
      <DataCard title="Audit fotografici" count={data.photoAudits.length}>{data.photoAudits.length ? data.photoAudits.map((row) => { const ai = photoAiSummary(row); const auditId = String(row.id); return <div className="hub-list-row audit-row" key={auditId} style={{ flexWrap: "wrap", alignItems: "flex-start" }}><PhotoAuditThumb auditId={auditId} size={64} /><div><strong>{row.distributor_name}</strong><small>{row.island} · {when(row.created_at)} · distanza {row.geofence_distance_m ?? "—"} m</small>{ai && <small className={ai.verdict === "compliant_candidate" ? "ai-pass" : "ai-review"}>AI: {ai.magazinesDetected || ai.displayDetected ? "riviste/espositore rilevati" : "contenuto da verificare"} · {ai.possibleDuplicate ? "possibile duplicato" : "nessun duplicato rilevato"} · confidenza {ai.confidence}%</small>}{row.duplicate_of_audit_id && <small className="ai-review">Hash identico a una foto già registrata.</small>}</div><b>Qualità {row.quality_score}%</b><span className={`module-status ${row.status}`}>{row.status}</span>{canManage && row.status === "pending" && <div className="inline-actions"><button disabled={busy} onClick={() => void run(() => post("/api/operations/photo-audits/review", { id: row.id, status: "approved" }), "Foto approvata.")}>Approva</button><button disabled={busy} onClick={() => void run(() => post("/api/operations/photo-audits/review", { id: row.id, status: "rejected" }), "Foto rifiutata.")}>Rifiuta</button></div>}{canManage && <PhotoAuditEditActions auditId={auditId} busy={busy} run={run} onReplace={submitPhotoAuditReplace} />}</div>; }) : <MiniEmpty text="Nessuna foto da verificare." />}</DataCard>
    </div>
    <DataCard title="Controlli ritiro" count={data.deliveryChecks.length}>{data.deliveryChecks.length ? data.deliveryChecks.map((row) => <div className="hub-list-row" key={String(row.id)}><div><strong>{row.point_name}</strong><small>{row.distributor_name ? `${row.distributor_name} · ` : ""}{when(row.created_at)} · distanza {row.geofence_distance_m ?? "—"} m</small></div><b>{row.quantity_found}/{row.quantity_left}</b><span className="module-status">prese {row.quantity_taken}</span></div>) : <MiniEmpty text="Nessun controllo di ritiro registrato." />}</DataCard>
    {pointDetail && <DistributionPointDetailModal point={pointDetail} canManage={canManage} busy={busy} run={run} onClose={() => setPointDetail(null)} />}
  </div>;
}

function AdminDeclaredRefillCard({ points, users, busy, run }: {
  points: RecordRow[];
  users: User[];
  busy: boolean;
  run: PanelProps["run"];
}) {
  const distributors = users.filter((user) => user.role === "distributor" && user.active !== 0 && user.island);
  const sortedPoints = [...points].sort((a, b) => String(a.name).localeCompare(String(b.name), localeTag()));
  const today = canaryDateKey();
  return <ActionCard index="✓" title="Consegna già effettuata" text="Registrala senza foto per un distributore. Potrà allegarla in seguito alla stessa consegna.">
    <form onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = Object.fromEntries(new FormData(form));
      void run(() => post("/api/operations/distribution-points/past-refill", values), "Consegna registrata · foto da aggiungere.", form);
    }}>
      <label>Punto di distribuzione
        <select name="distributionPointId" required>
          <option value="">Seleziona punto</option>
          {sortedPoints.map((point) => <option key={String(point.id)} value={String(point.id)}>{point.name} · {point.island} · {point.location_status === "pending" ? point.area : point.address}</option>)}
        </select>
      </label>
      <label>Distributore
        <select name="distributorId" required>
          <option value="">Seleziona Distributore</option>
          {distributors.map((distributor) => <option key={distributor.id} value={distributor.id}>{distributor.name} · {distributor.island}</option>)}
        </select>
      </label>
      <label>Data della consegna<input name="date" type="date" required max={today} defaultValue={today} /></label>
      <div className="field-pair">
        <label>Quantità<input name="quantity" type="number" min="1" max="1000000" required /></label>
        <label>Unità<input name="unit" maxLength={30} defaultValue="copie" required /></label>
      </div>
      <label>Nota facoltativa<input name="notes" maxLength={300} /></label>
      <p className="form-microcopy">L’isola del punto e il profilo del distributore non vengono modificati.</p>
      <button className="primary" disabled={busy || !sortedPoints.length || !distributors.length}>Registra consegna senza foto</button>
    </form>
  </ActionCard>;
}

type PointDetail = {
  point: RecordRow;
  deliveries: RecordRow[];
  checks: RecordRow[];
  totals: {
    refills: number; openDeliveries: number; copiesDelivered: number; copiesTaken: number; averagePerRefill: number;
    refillsWithoutPhoto: number; declaredRefills: number; checks: number; firstRefillAt: string | null; lastRefillAt: string | null; lastCheckAt: string | null; distributors: string[];
  };
  scope: "all" | "own";
};

function DistributionPointDetailModal({ point, canManage, busy, run, onClose }: {
  point: RecordRow;
  canManage: boolean;
  busy: boolean;
  run: (action: () => Promise<unknown>, success: string, form?: HTMLFormElement) => Promise<void>;
  onClose: () => void;
}) {
  const pointId = String(point.id);
  const [detail, setDetail] = useState<PointDetail | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setDetail(await request<PointDetail>(`/api/operations/distribution-points/${encodeURIComponent(pointId)}/detail`));
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Scheda non disponibile."); }
  }, [pointId]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const info = detail?.point ?? point;
  const pending = info.location_status === "pending";
  const hasPointPhoto = Number(info.has_photo) === 1;
  const totals = detail?.totals;
  const statusLabels: Record<string, string> = { assigned: "Assegnata", in_progress: "In corso", delivered: "Consegnata", issue: "Problema" };
  const latitude = Number(info.latitude_e6) / 1_000_000;
  const longitude = Number(info.longitude_e6) / 1_000_000;
  const mapsUrl = !pending && Number.isFinite(latitude) && Number.isFinite(longitude) ? `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}` : null;
  const day = (value: unknown) => value ? new Intl.DateTimeFormat(localeTag(), { dateStyle: "medium" }).format(new Date(String(value))) : "—";
  const infoRows: Array<[string, React.ReactNode]> = [
    ["Indirizzo", pending ? `${info.area ?? "Zona non indicata"} · posizione da completare` : String(info.address ?? "—")],
    ["Isola", String(info.island ?? "—")],
    ["Cliente collegato", String(info.client_company ?? "Nessuno")],
    ["Posizione", pending ? "Da completare" : mapsUrl ? <a href={mapsUrl} target="_blank" rel="noopener noreferrer">Apri in Google Maps ↗</a> : "—"],
    ["Mappa pubblica", Number(info.public_visible) === 1 ? "Visibile" : "Non visibile"],
    ["Registrato", `${day(info.created_at)}${info.created_by_name ? ` · da ${info.created_by_name}` : ""}${Number(info.self_registered) === 1 ? " (distributore)" : ""}`],
    ["Capacità espositore", info.capacity ? `${info.capacity} copie` : "Non indicata"],
    ["Prossimo controllo", info.next_check_due_at ? when(info.next_check_due_at) : "Non programmato"],
    ["Distributori", totals?.distributors.length ? totals.distributors.join(", ") : String(info.assigned_distributor_name ?? "—")],
  ];
  const reloadAfter = (action: () => Promise<unknown>) => async () => { await action(); await load(); };

  return <PointDetailModal title={String(info.name ?? "Punto di distribuzione")} subtitle={`Scheda punto vendita · ${info.island ?? ""}`} onClose={onClose}>
    {error && <div className="form-error" style={{ margin: "16px 24px 0" }}>{error}</div>}
    <div className="metric-grid" style={{ padding: "18px 24px 0", marginBottom: 6, gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))" }}>
      <HubMetric label="Rifornimenti" value={totals ? totals.refills : "…"} note={totals?.lastRefillAt ? `ultimo il ${day(totals.lastRefillAt)}` : "nessuno ancora"} />
      <HubMetric label="Copie consegnate" value={totals ? totals.copiesDelivered : "…"} note={totals ? `media ${totals.averagePerRefill} per rifornimento` : ""} />
      <HubMetric label="Copie prese dai lettori" value={totals ? totals.copiesTaken : "…"} note={totals ? `${totals.checks} controlli di ritiro` : ""} />
      <HubMetric label="Giacenza attuale" value={`${info.stock ?? 0}`} note={info.capacity ? `su ${info.capacity} di capacità` : "copie presenti ora"} />
    </div>
    {totals && totals.declaredRefills > 0 && <p className="form-microcopy" style={{ margin: "8px 24px 0" }}>{totals.declaredRefills} rifornimenti dichiarati dal distributore senza foto (registrati in un secondo momento).</p>}
    {totals && totals.refillsWithoutPhoto > 0 && <p className="form-microcopy" style={{ margin: "8px 24px 0" }}>{totals.refillsWithoutPhoto} rifornimenti senza foto di consegna: controllali nello storico qui sotto.</p>}
    {detail?.scope === "own" && <p className="form-microcopy" style={{ margin: "8px 24px 0" }}>Vedi i tuoi rifornimenti e controlli su questo punto.</p>}

    <h3 className="point-detail-heading">Informazioni</h3>
    <div className="simple-list">
      {infoRows.map(([label, value]) => <div key={label} style={{ minHeight: 40, gridTemplateColumns: "150px minmax(0, 1fr)" }}><small style={{ marginTop: 0 }}>{label}</small><strong style={{ fontWeight: 600 }}>{value}</strong></div>)}
    </div>

    <h3 className="point-detail-heading">Storico rifornimenti{totals ? ` (${totals.refills + totals.openDeliveries})` : ""}</h3>
    <div className="simple-list">
      {!detail ? <MiniEmpty text="Caricamento storico…" /> : detail.deliveries.length ? detail.deliveries.map((delivery) => {
        const auditId = delivery.audit_id ? String(delivery.audit_id) : "";
        return <div key={String(delivery.id)} style={{ gridTemplateColumns: "auto minmax(0, 1fr) auto" }}>
          {auditId ? <PhotoAuditThumb auditId={auditId} size={52} /> : String(delivery.notes ?? "").startsWith("Rifornimento passato dichiarato") ? <span className="module-status" style={{ fontSize: 9, width: 52, textAlign: "center" }}>dichiarato</span> : <span className="ai-review" style={{ fontSize: 9, width: 52, textAlign: "center" }}>senza foto</span>}
          <div><strong>{day(delivery.completed_at ?? delivery.created_at)} · {delivery.quantity ?? 0} {delivery.unit ?? "copie"}</strong><small>{delivery.distributor_name ?? "Distributore"}{delivery.notes ? ` · ${String(delivery.notes).slice(0, 80)}` : ""}</small></div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
            <span className={`delivery-status ${delivery.status}`}>{delivery.status === "delivered" && !auditId ? "Consegnata · foto da aggiungere" : statusLabels[String(delivery.status)] ?? String(delivery.status)}</span>
            {auditId && <button type="button" className="table-action" disabled={busy} onClick={() => {
              if (window.confirm("Eliminare la foto di questo rifornimento? L'operazione non si può annullare.")) {
                void run(reloadAfter(() => post("/api/operations/photo-audits/delete", { id: auditId })), "Foto eliminata.");
              }
            }}>Elimina foto</button>}
          </div>
        </div>;
      }) : <MiniEmpty text="Nessun rifornimento registrato per questo punto." />}
    </div>

    <h3 className="point-detail-heading">Controlli di ritiro{totals ? ` (${totals.checks})` : ""}</h3>
    <div className="simple-list">
      {!detail ? <MiniEmpty text="Caricamento controlli…" /> : detail.checks.length ? detail.checks.map((check) => <div key={String(check.id)}><strong>{when(check.created_at)}</strong><small>{check.distributor_name ?? "Distributore"} · lasciate {check.quantity_left} · trovate {check.quantity_found}{check.notes ? ` · ${check.notes}` : ""}</small><span className="module-status">prese {check.quantity_taken}</span></div>) : <MiniEmpty text="Nessun controllo di ritiro registrato per questo punto." />}
    </div>

    <h3 className="point-detail-heading">Foto del locale</h3>
    <div className="simple-list">
      {hasPointPhoto ? <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <PointPhotoThumb pointId={pointId} size={96} />
        <div style={{ flex: "1 1 160px" }}><strong>Foto del locale</strong><small style={{ display: "block" }}>Usata per riconoscere il punto.</small></div>
        {canManage && <button type="button" disabled={busy} onClick={() => {
          if (window.confirm("Eliminare la foto del locale? L'operazione non si può annullare.")) {
            void run(reloadAfter(() => post("/api/operations/distribution-points/delete-photo", { id: pointId })), "Foto del locale eliminata.");
          }
        }}>Elimina foto</button>}
      </div> : <MiniEmpty text="Nessuna foto del locale." />}
    </div>

    <div className="modal-actions" style={{ padding: "0 24px 20px" }}>
      {canManage && <button type="button" disabled={busy} onClick={() => {
        if (window.confirm(`Eliminare definitivamente la scheda «${String(info.name ?? "")}»? Vengono cancellati anche la foto del locale e i controlli di ritiro; lo storico rifornimenti resta senza punto collegato. L'operazione non si può annullare.`)) {
          void run(async () => { await post("/api/operations/distribution-points/delete", { id: pointId }); onClose(); }, "Scheda eliminata.");
        }
      }}>Elimina scheda</button>}
      <button type="button" onClick={onClose}>Chiudi</button>
    </div>
  </PointDetailModal>;
}

function PointDetailModal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="ops-modal" role="dialog" aria-modal="true" aria-label={title}><header><div><h2>{title}</h2><p>{subtitle}</p></div><button onClick={onClose} aria-label="Chiudi">×</button></header>{children}</section></div>;
}

function DistributorPointsBoard({ userId, points, deliveries, deliveryChecks, photoAudits, busy, run, submitPointRegistration, submitRefill, submitDeliveryCheck, submitAssignedDelivery, submitPointLocation, submitPhotoAuditReplace }: {
  userId: string;
  points: RecordRow[];
  deliveries: Delivery[];
  deliveryChecks: RecordRow[];
  photoAudits: RecordRow[];
  busy: boolean;
  run: (action: () => Promise<unknown>, success: string, form?: HTMLFormElement) => Promise<void>;
  submitPointRegistration: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  submitRefill: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  submitDeliveryCheck: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  submitAssignedDelivery: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  submitPointLocation: (event: FormEvent<HTMLFormElement>) => void;
  submitPhotoAuditReplace: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const nowMs = Date.now();
  const isOverdue = (row: RecordRow) => Boolean(row.next_check_due_at) && new Date(String(row.next_check_due_at)).getTime() <= nowMs;
  const [showNewPoint, setShowNewPoint] = useState(points.length === 0);
  const [expanded, setExpanded] = useState<{ id: string; mode: "refill" | "check" | "stock" | "past" } | null>(null);
  const [pointDetail, setPointDetail] = useState<RecordRow | null>(null);
  const overdueCount = points.filter((row) => row.location_status !== "pending" && isOverdue(row)).length;
  const sorted = [...points].sort((a, b) => {
    const aPending = a.location_status === "pending" ? 0 : 1;
    const bPending = b.location_status === "pending" ? 0 : 1;
    if (aPending !== bPending) return aPending - bPending;
    const aOverdue = isOverdue(a) ? 0 : 1;
    const bOverdue = isOverdue(b) ? 0 : 1;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;
    const aDue = a.next_check_due_at ? new Date(String(a.next_check_due_at)).getTime() : Number.POSITIVE_INFINITY;
    const bDue = b.next_check_due_at ? new Date(String(b.next_check_due_at)).getTime() : Number.POSITIVE_INFINITY;
    if (aDue !== bDue) return aDue - bDue;
    return String(a.name).localeCompare(String(b.name));
  });

  function toggle(id: string, mode: "refill" | "check" | "stock" | "past") {
    setExpanded((current) => (current && current.id === id && current.mode === mode ? null : { id, mode }));
  }

  return <div className="hub-stack">
    {deliveries.some((delivery) => delivery.status !== "delivered") && <ActionCard index="00" title="Consegne assegnate da oggi" text="Hai consegne già pianificate dall'amministrazione: fotografa e confermale qui.">
      <form onSubmit={submitAssignedDelivery}>
        <select name="deliveryId" required><option value="">Seleziona consegna assegnata</option>{deliveries.filter((delivery) => delivery.status !== "delivered").map((delivery) => <option key={delivery.id} value={delivery.id}>{delivery.client_company ?? delivery.distribution_point_name ?? delivery.id}{delivery.quantity ? ` · previste ${delivery.quantity} ${delivery.unit ?? "copie"}` : ""}</option>)}</select>
        <input name="quantity" type="number" min="1" max="1000000" required placeholder="Quante copie hai lasciato" />
        <PhotoPickerField />
        <button className="primary" disabled={busy}>Scatta foto e registra consegna</button>
      </form>
    </ActionCard>}
    <ActionCard index="✓" title="Rifornimenti registrati oggi" text="L’elenco si aggiorna automaticamente. Se una consegna di oggi non compare dopo l’aggiornamento, non è ancora arrivata al server.">
      {(() => {
        const withPhoto = new Set(photoAudits.map((audit) => String(audit.delivery_id ?? "")));
        const todayRefills = deliveredToday(deliveries);
        return <>
          <div className="inline-actions" style={{ marginBottom: 8 }}><button type="button" disabled={busy} onClick={() => void run(() => Promise.resolve(), "Elenco consegne aggiornato.")}>Aggiorna elenco</button></div>
          {todayRefills.length
            ? <div className="simple-list" style={{ padding: 0 }}>{todayRefills.map((delivery) => <div key={delivery.id} style={{ minHeight: 44, gridTemplateColumns: "minmax(0, 1fr) auto" }}><div><strong>{delivery.distribution_point_name ?? "Punto"} · {delivery.quantity ?? 0} {delivery.unit ?? "copie"}</strong><small>{when(delivery.completed_at ?? delivery.created_at)}</small></div><span className={withPhoto.has(delivery.id) || String(delivery.notes ?? "").startsWith("Rifornimento passato dichiarato") ? "module-status approved" : "ai-review"}>{withPhoto.has(delivery.id) ? "con foto" : String(delivery.notes ?? "").startsWith("Rifornimento passato dichiarato") ? "dichiarato" : "senza foto"}</span></div>)}</div>
            : <MiniEmpty text="Nessun rifornimento registrato oggi." />}
        </>;
      })()}
    </ActionCard>
    <ActionCard index="01" title={points.length ? "Nuovo punto vendita" : "Comincia da qui"} text="Negozio mai visitato prima: nome, indirizzo, foto, quante copie lasci e quando torni a controllare.">
      {!showNewPoint
        ? <button type="button" className="primary" onClick={() => setShowNewPoint(true)}>+ Registra un nuovo punto vendita</button>
        : <form onSubmit={(event) => { void submitPointRegistration(event).then((ok) => { if (ok) setShowNewPoint(false); }); }}>
          <input name="name" placeholder="Nome punto (es. Bar/Negozio)" required maxLength={120} />
          <input name="address" placeholder="Indirizzo o riferimento" required maxLength={260} />
          <div className="field-pair"><input name="quantity" type="number" min="1" max="1000000" required placeholder="Quante copie lasci" /><input name="unit" defaultValue="copie" maxLength={30} placeholder="Unità" /></div>
          <input name="reminderDays" type="number" min="1" max="60" defaultValue="7" placeholder="Torna a controllare dopo (giorni)" />
          <PhotoPickerField />
          <label className="check-line"><input type="checkbox" name="withoutGps" /> Registra senza GPS (non sono sul posto o il GPS non funziona)</label>
          <p className="form-microcopy">Foto del negozio/espositore al momento della consegna. Il GPS viene acquisito automaticamente; senza GPS il CRM prova a ricavare la posizione dall’indirizzo, altrimenti il punto resta da completare.</p>
          <div className="inline-actions">
            <button className="primary" disabled={busy}>Registra punto e prima consegna</button>
            {points.length > 0 && <button type="button" disabled={busy} onClick={() => setShowNewPoint(false)}>Annulla</button>}
          </div>
        </form>}
    </ActionCard>
    <ActionCard index="02" title="I tuoi punti vendita" text={points.length ? `${overdueCount} da controllare su ${points.length} punti totali.` : "Appariranno qui dopo la prima registrazione."}>
      {!points.length
        ? <MiniEmpty text="Nessun punto ancora: registra il primo qui sopra." />
        : sorted.map((row) => {
          const pending = row.location_status === "pending";
          const overdue = isOverdue(row);
          const rowId = String(row.id);
          return <div className="hub-list-row distributor-point-row" key={rowId} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start", padding: "8px 0", borderTop: "1px solid rgba(0,0,0,.08)" }}>
            {pending && <PointPhotoThumb pointId={rowId} size={88} />}
            {pending
              ? <div style={{ flex: "1 1 200px" }}>
                <strong>{row.name}</strong>
                <small style={{ display: "block" }}>{row.area ?? "Zona da completare"}</small>
                <small className="ai-review">POSIZIONE DA COMPLETARE · foto e consegna già assegnate a te</small>
              </div>
              : <button type="button" className="point-row-trigger" onClick={() => setPointDetail(row)} style={{ flex: "1 1 200px", textAlign: "left", background: "none", border: "none", padding: 0, cursor: "pointer" }}>
                <strong>{row.name}</strong>
                <small style={{ display: "block" }}>{row.address}</small>
                <small className={overdue ? "ai-review" : ""}>{overdue ? "DA CONTROLLARE" : row.next_check_due_at ? `Controllo entro ${when(row.next_check_due_at)}` : "Nessun controllo programmato"}</small>
              </button>}
            <b>{row.stock}/{row.capacity}</b>
            {!pending && <button type="button" className="mini-link" onClick={() => setPointDetail(row)}>Scheda →</button>}
            {!pending && <div className="inline-actions">
              <button type="button" disabled={busy} onClick={() => toggle(rowId, "refill")}>Rifornisci</button>
              <button type="button" disabled={busy} onClick={() => toggle(rowId, "check")}>{overdue ? "Fai il controllo" : "Controlla ora"}</button>
              <button type="button" disabled={busy} onClick={() => toggle(rowId, "stock")}>Correggi giacenza</button>
              <button type="button" disabled={busy} onClick={() => toggle(rowId, "past")}>Rifornimento già fatto</button>
              {String(row.created_by ?? "") === userId && <button type="button" disabled={busy} onClick={() => {
                if (!window.confirm(`Correggere la posizione di «${String(row.name ?? "")}» con quella dove ti trovi adesso? Fallo solo se sei davanti al locale.`)) return;
                void run(async () => {
                  const location = await currentLocation();
                  await post("/api/operations/distribution-points/relocate", { id: rowId, latitude: location.latitude, longitude: location.longitude });
                }, "Posizione del punto corretta.");
              }}>Correggi posizione (sono qui)</button>}
            </div>}
            {pending && <form style={{ flexBasis: "100%" }} onSubmit={submitPointLocation}>
              <input type="hidden" name="id" value={rowId} />
              <input type="hidden" name="captureCurrentLocation" value="1" />
              <input name="name" defaultValue={String(row.name ?? "")} placeholder="Nome del locale" required maxLength={120} />
              <input name="address" placeholder="Indirizzo o riferimento del locale" required maxLength={260} defaultValue={String(row.area ?? "").startsWith("Indirizzo da completare") ? "" : String(row.area ?? "")} />
              <p className="form-microcopy">Guarda la foto qui sopra per riconoscere il locale. Correggi il nome se non è quello giusto. Se sei davanti al locale usa il GPS; altrimenti scrivi l’indirizzo esatto (via, numero, città) e il CRM ricava la posizione.</p>
              <div className="inline-actions">
                <button className="primary" disabled={busy}>Sono sul posto · usa il GPS</button>
                <button type="submit" data-mode="address" disabled={busy}>Usa solo l’indirizzo</button>
              </div>
            </form>}
            {!pending && expanded?.id === rowId && expanded.mode === "refill" && <form style={{ flexBasis: "100%" }} onSubmit={(event) => { void submitRefill(event).then((ok) => { if (ok) setExpanded(null); }); }}>
              <input type="hidden" name="distributionPointId" value={rowId} />
              <div className="field-pair"><input name="quantity" type="number" min="1" max="1000000" required placeholder="Quante copie lasci" /><input name="unit" defaultValue="copie" maxLength={30} placeholder="Unità" /></div>
              <input name="reminderDays" type="number" min="1" max="60" defaultValue="7" placeholder="Torna a controllare dopo (giorni)" />
              <PhotoPickerField />
              <button className="primary" disabled={busy}>Scatta foto e registra rifornimento</button>
            </form>}
            {!pending && expanded?.id === rowId && expanded.mode === "check" && <form style={{ flexBasis: "100%" }} onSubmit={(event) => { void submitDeliveryCheck(event).then((ok) => { if (ok) setExpanded(null); }); }}>
              <input type="hidden" name="distributionPointId" value={rowId} />
              <input name="quantityFound" type="number" min="0" max="1000000" placeholder="Quante copie trovi ancora" required />
              <input name="reminderDays" type="number" min="1" max="60" defaultValue="7" placeholder="Torna a controllare dopo (giorni)" />
              <input name="notes" placeholder="Nota facoltativa" maxLength={500} />
              <PhotoPickerField />
              <p className="form-microcopy">Il CRM calcola quante copie sono state prese e fissa da solo il prossimo controllo.</p>
              <button className="primary" disabled={busy}>Registra controllo</button>
            </form>}
            {!pending && expanded?.id === rowId && expanded.mode === "past" && <form style={{ flexBasis: "100%" }} onSubmit={(event) => {
              event.preventDefault();
              const fd = new FormData(event.currentTarget);
              void run(async () => {
                await post("/api/operations/distribution-points/past-refill", { distributionPointId: rowId, date: fd.get("date"), quantity: fd.get("quantity"), unit: fd.get("unit"), notes: fd.get("notes") });
                setExpanded(null);
              }, "Rifornimento passato registrato (senza foto).");
            }}>
              <label className="form-microcopy" style={{ display: "block" }}>Data della consegna<input name="date" type="date" required max={new Date().toISOString().slice(0, 10)} /></label>
              <div className="field-pair"><input name="quantity" type="number" min="1" max="1000000" required placeholder="Quante copie avevi lasciato" /><input name="unit" defaultValue="copie" maxLength={30} placeholder="Unità" /></div>
              <input name="notes" maxLength={300} placeholder="Nota facoltativa (es. foto non salvata)" />
              <p className="form-microcopy">Solo per consegne già fatte che non risultano nel CRM. Una registrazione per ogni consegna. Senza foto: resta segnata come «dichiarata».</p>
              <button className="primary" disabled={busy}>Registra rifornimento già fatto</button>
            </form>}
            {!pending && expanded?.id === rowId && expanded.mode === "stock" && <form style={{ flexBasis: "100%" }} onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); void run(() => post("/api/operations/distribution-points/stock", { id: fd.get("id"), stock: fd.get("stock") }), "Giacenza corretta.", form).then(() => setExpanded(null)); }}>
              <input type="hidden" name="id" value={rowId} />
              <input name="stock" type="number" min="0" max="1000000" defaultValue={String(row.stock ?? 0)} required />
              <p className="form-microcopy">Usa questo campo solo per correggere la giacenza senza foto, ad esempio dopo un conteggio manuale. Per registrare un rifornimento o un ritiro con foto usa i pulsanti sopra.</p>
              <button className="primary" disabled={busy}>Salva giacenza corretta</button>
            </form>}
          </div>;
        })}
    </ActionCard>
    <ActionCard index="03" title="Le mie foto" text="Le foto che hai caricato: cancellale o sostituiscile in qualsiasi momento, anche se già approvate.">
      {!photoAudits.length
        ? <MiniEmpty text="Nessuna foto caricata." />
        : photoAudits.map((row) => {
          const auditId = String(row.id);
          const status = String(row.status);
          const statusLabel = status === "approved" ? "Approvata" : status === "rejected" ? "Rifiutata" : "In verifica";
          return <div className="hub-list-row" key={auditId} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-start", padding: "8px 0", borderTop: "1px solid rgba(0,0,0,.08)" }}>
            <PhotoAuditThumb auditId={auditId} size={72} />
            <div style={{ flex: "1 1 200px" }}>
              <strong>{row.island}</strong>
              <small style={{ display: "block" }}>{when(row.created_at)} · qualità {row.quality_score}%</small>
            </div>
            <span className={`module-status ${status}`}>{statusLabel}</span>
            <PhotoAuditEditActions auditId={auditId} busy={busy} run={run} onReplace={submitPhotoAuditReplace} />
          </div>;
        })}
    </ActionCard>
    <PointsRouteBuilder points={points} />
    {pointDetail && <DistributionPointDetailModal point={pointDetail} canManage={false} busy={busy} run={run} onClose={() => setPointDetail(null)} />}
  </div>;
}

type BulkPhotoRow = { key: string; distributionPointId: string; name: string; area: string; quantity: string; unit: string; file: File | null; previewUrl: string; status: "idle" | "ok" | "error"; error?: string };

function BulkPhotoUploadCard({ users, distributionPoints, busy, onSubmit }: {
  users: User[];
  distributionPoints: RecordRow[];
  busy: boolean;
  onSubmit: (
    mode: BulkUploadMode,
    distributorId: string,
    items: BulkUploadItem[],
    onProgress: (index: number, status: "ok" | "error", message?: string) => void,
  ) => Promise<void>;
}) {
  const distributors = users.filter((item) => item.role === "distributor");
  const preferredDistributor = distributors.find((item) => item.email?.toLowerCase() === "clercomo@gmail.com" || item.name.toLowerCase() === "carlo clerici");
  const [mode, setMode] = useState<BulkUploadMode>("pending");
  const [distributorId, setDistributorId] = useState(preferredDistributor?.id ?? "");
  const [rows, setRows] = useState<BulkPhotoRow[]>([]);
  const selectedDistributor = distributors.find((item) => item.id === distributorId) ?? null;
  const points = (selectedDistributor ? distributionPoints.filter((row) => row.island === selectedDistributor.island) : distributionPoints)
    .filter((row) => row.location_status !== "pending");

  function addFiles(files: FileList | null) {
    if (!files || !files.length) return;
    setRows((current) => [
      ...current,
      ...Array.from(files).map((file) => {
        const metadata = ARCHIVE_IMPORT_METADATA[file.name];
        return {
          key: crypto.randomUUID(),
          distributionPointId: "",
          name: metadata?.name ?? file.name.replace(/\.[^.]+$/, ""),
          area: metadata?.area ?? "",
          quantity: metadata?.quantity ?? "1",
          unit: "copie",
          file,
          previewUrl: URL.createObjectURL(file),
          status: "idle" as const,
        };
      }),
    ]);
  }

  function updateRow(key: string, patch: Partial<BulkPhotoRow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function removeRow(key: string) {
    setRows((current) => {
      const target = current.find((row) => row.key === key);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return current.filter((row) => row.key !== key);
    });
  }

  function clearRows() {
    setRows((current) => {
      for (const row of current) if (row.previewUrl) URL.revokeObjectURL(row.previewUrl);
      return [];
    });
  }

  const rowsRef = useRef(rows);
  useEffect(() => { rowsRef.current = rows; }, [rows]);
  useEffect(() => () => { for (const row of rowsRef.current) if (row.previewUrl) URL.revokeObjectURL(row.previewUrl); }, []);

  async function handleSubmit() {
    setRows((current) => current.map((row) => ({ ...row, status: "idle", error: undefined })));
    await onSubmit(
      mode,
      distributorId,
      rows.map((row) => ({ distributionPointId: row.distributionPointId, name: row.name, area: row.area, quantity: row.quantity, unit: row.unit, file: row.file as File })),
      (index, status, message) => {
        setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, status, error: message } : row)));
      },
    );
  }

  const ready = rows.length > 0 && rows.every((row) => row.file instanceof File && (mode === "existing" ? row.distributionPointId : row.name.trim() && row.area.trim()));

  return <ActionCard index="05" title="Carico multiplo" text="Carica foto per punti esistenti oppure crea nuovi locali da completare e assegnali subito al distributore.">
    <div className="bulk-upload-form">
      <select value={mode} onChange={(event) => { setMode(event.target.value as BulkUploadMode); clearRows(); }}>
        <option value="pending">Nuovi locali · indirizzo e posizione dopo</option>
        <option value="existing">Punti già presenti nel CRM</option>
      </select>
      <select value={distributorId} onChange={(event) => { setDistributorId(event.target.value); clearRows(); }}>
        <option value="">Seleziona distributore</option>
        {distributors.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.email ?? item.island} · {item.island}</option>)}
      </select>
      {distributorId && <>
        <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
          <span className="primary" style={{ display: "inline-block" }}>+ Aggiungi foto</span>
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple style={{ display: "none" }} onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
        </label>
        {rows.map((row, index) => <div key={row.key} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, padding: "6px 0", borderTop: "1px solid rgba(0,0,0,.08)" }}>
          <span style={{ minWidth: 18 }}>{index + 1}</span>
          {row.previewUrl && <img src={row.previewUrl} alt="Anteprima foto" style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 6, border: "1px solid rgba(0,0,0,.15)" }} />}
          <small style={{ maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis" }}>{row.file?.name ?? "—"}</small>
          {mode === "existing"
            ? <select value={row.distributionPointId} onChange={(event) => updateRow(row.key, { distributionPointId: event.target.value })}>
              <option value="">Punto di distribuzione</option>
              {points.map((point) => <option key={String(point.id)} value={String(point.id)}>{point.name} · {point.address}</option>)}
            </select>
            : <><input value={row.name} maxLength={120} style={{ minWidth: 190 }} onChange={(event) => updateRow(row.key, { name: event.target.value })} placeholder="Nome locale" /><input value={row.area} maxLength={160} style={{ minWidth: 150 }} onChange={(event) => updateRow(row.key, { area: event.target.value })} placeholder="Zona" /></>}
          <input type="number" min="1" max="1000000" value={row.quantity} style={{ width: 70 }} onChange={(event) => updateRow(row.key, { quantity: event.target.value })} placeholder="Quantità" />
          <input value={row.unit} maxLength={30} style={{ width: 80 }} onChange={(event) => updateRow(row.key, { unit: event.target.value })} placeholder="Unità" />
          <button type="button" onClick={() => removeRow(row.key)} disabled={busy}>✕</button>
          {row.status === "ok" && <span style={{ color: "seagreen" }}>✓ salvato</span>}
          {row.status === "error" && <span style={{ color: "crimson" }} title={row.error}>⚠ {row.error ?? "errore"}</span>}
        </div>)}
        <p className="form-microcopy">{mode === "pending" ? "Nome, zona e quantità delle 23 foto ricevute vengono riconosciuti automaticamente dal nome del file. Le foto restano segnate senza GPS finché indirizzo e posizione non vengono completati." : "Ogni foto crea una conferma attribuita al distributore con le coordinate del punto già scelto."}</p>
        <button type="button" className="primary" disabled={busy || !ready} onClick={() => void handleSubmit()}>{mode === "pending" ? "Crea e assegna" : "Carica e attribuisci"} {rows.length || ""} {rows.length === 1 ? "locale" : "locali"}</button>
      </>}
    </div>
  </ActionCard>;
}

type RouteStop = Delivery & { latitude: number; longitude: number };
type PointStop = RecordRow & { latitude: number; longitude: number };

function DailyRouteCard({ deliveries, user }: { deliveries: Delivery[]; user: User }) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Atlantic/Canary", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const distributors = Array.from(new Map(deliveries.filter((item) => item.distributor_user_id).map((item) => [item.distributor_user_id!, item.distributor_name ?? "Distributore"])).entries());
  const [distributorId, setDistributorId] = useState(user.role === "distributor" ? user.id : distributors[0]?.[0] ?? "");
  const [route, setRoute] = useState<RouteStop[]>([]);
  const [origin, setOrigin] = useState<{ latitude: number; longitude: number } | null>(null);
  const candidates = deliveries.filter((item) => item.distributor_user_id === distributorId && item.scheduled_for === today && item.status !== "delivered" && item.distribution_point_latitude_e6 != null && item.distribution_point_longitude_e6 != null);

  async function calculate() {
    const current = await currentLocation();
    const stops = candidates.map((item) => ({ ...item, latitude: Number(item.distribution_point_latitude_e6) / 1_000_000, longitude: Number(item.distribution_point_longitude_e6) / 1_000_000 }));
    setOrigin(current);
    setRoute(optimizeDeliveryRoute(current, stops));
  }

  const segments = origin ? buildGoogleMapsSegments(origin, route) : [];
  return <article className="module-card daily-route-card"><header><div><span className="module-index">00</span><div><h2>Percorso consegne di oggi</h2><p>{today} · ordinamento dalla posizione attuale</p></div></div><span className="route-count">{candidates.length} tappe</span></header>{user.role !== "distributor" && <select value={distributorId} onChange={(event) => { setDistributorId(event.target.value); setRoute([]); setOrigin(null); }}><option value="">Seleziona Distributore</option>{distributors.map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select>}<button className="primary location-button" disabled={!candidates.length} onClick={() => void calculate()}>Ordina dalla mia posizione</button>{!candidates.length && <p className="form-microcopy">Nessuna consegna di oggi collegata a un punto autorizzato.</p>}{route.length > 0 && <><ol className="route-stop-list">{route.map((stop, index) => <li key={stop.id}><span>{index + 1}</span><div><strong>{stop.distribution_point_name ?? stop.client_company}</strong><small>{stop.distribution_point_address} · {stop.quantity} {stop.unit}</small></div><a href={pointNavigationUrl(stop)} target="_blank" rel="noopener noreferrer">Apri ↗</a></li>)}</ol><div className="route-segments">{segments.map((url, index) => <a href={url} target="_blank" rel="noopener noreferrer" key={url}>Avvia tratta {index + 1} ↗</a>)}</div><p className="form-microcopy">Le tratte sono divise in gruppi compatibili con la navigazione mobile; insieme coprono tutte le consegne ordinate.</p></>}</article>;
}

function pointNavigationUrl(stop: { latitude: number; longitude: number }) { return `https://www.google.com/maps/search/?api=1&query=${stop.latitude},${stop.longitude}`; }

function PointsRouteBuilder({ points }: { points: RecordRow[] }) {
  const nowMs = Date.now();
  const isOverdue = (row: RecordRow) => Boolean(row.next_check_due_at) && new Date(String(row.next_check_due_at)).getTime() <= nowMs;
  const routable = points.filter((row) => row.location_status !== "pending" && row.latitude_e6 != null && row.longitude_e6 != null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(routable.filter(isOverdue).map((row) => String(row.id))));
  const [route, setRoute] = useState<PointStop[]>([]);
  const [origin, setOrigin] = useState<{ latitude: number; longitude: number } | null>(null);
  const [calculating, setCalculating] = useState(false);

  function toggleSelected(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setRoute([]);
  }

  function selectOverdueOnly() { setSelected(new Set(routable.filter(isOverdue).map((row) => String(row.id)))); setRoute([]); }
  function selectAll() { setSelected(new Set(routable.map((row) => String(row.id)))); setRoute([]); }
  function clearSelection() { setSelected(new Set()); setRoute([]); }

  async function calculate() {
    setCalculating(true);
    try {
      const current = await currentLocation();
      const stops: PointStop[] = routable
        .filter((row) => selected.has(String(row.id)))
        .map((row) => ({ ...row, latitude: Number(row.latitude_e6) / 1_000_000, longitude: Number(row.longitude_e6) / 1_000_000 }));
      setOrigin(current);
      setRoute(optimizeDeliveryRoute(current, stops));
    } finally {
      setCalculating(false);
    }
  }

  const segments = origin ? buildGoogleMapsSegments(origin, route) : [];

  return <ActionCard index="03" title="Crea il tuo giro" text="Scegli i punti da visitare oggi: il CRM li ordina dalla tua posizione attuale, dal più vicino al più lontano.">
    {!routable.length
      ? <MiniEmpty text="Nessun punto con posizione completata: completa prima l'indirizzo dei tuoi punti qui sopra." />
      : <>
        <div className="inline-actions" style={{ marginBottom: 8 }}>
          <button type="button" onClick={selectOverdueOnly}>Solo da controllare</button>
          <button type="button" onClick={selectAll}>Seleziona tutti</button>
          <button type="button" onClick={clearSelection}>Svuota</button>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 260, overflowY: "auto", marginBottom: 10 }}>
          {routable.map((row) => {
            const id = String(row.id);
            const overdue = isOverdue(row);
            return <label key={id} className="check-line" style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <input type="checkbox" checked={selected.has(id)} onChange={() => toggleSelected(id)} />
              <span style={{ flex: 1 }}>{row.name}{overdue && <small className="ai-review"> · da controllare</small>}</span>
            </label>;
          })}
        </div>
        <button className="primary location-button" disabled={!selected.size || calculating} onClick={() => void calculate()}>Ordina {selected.size || ""} tappe dalla mia posizione</button>
        {route.length > 0 && <>
          <ol className="route-stop-list">{route.map((stop, index) => <li key={String(stop.id)}><span>{index + 1}</span><div><strong>{String(stop.name)}</strong><small>{String(stop.address ?? "")} · {String(stop.stock)}/{String(stop.capacity)}</small></div><a href={pointNavigationUrl(stop)} target="_blank" rel="noopener noreferrer">Apri ↗</a></li>)}</ol>
          <div className="route-segments">{segments.map((url, index) => <a href={url} target="_blank" rel="noopener noreferrer" key={url}>Avvia tratta {index + 1} ↗</a>)}</div>
          <p className="form-microcopy">Le tratte sono divise in gruppi compatibili con la navigazione mobile; insieme coprono tutte le tappe scelte.</p>
        </>}
      </>}
  </ActionCard>;
}

function photoAiSummary(row: RecordRow): { verdict: string; magazinesDetected: boolean; displayDetected: boolean; possibleDuplicate: boolean; confidence: number } | null {
  if (!row.ai_result_json) return null;
  try { return JSON.parse(String(row.ai_result_json)); } catch { return null; }
}

function SalesPanel({ data, user, users, clients, busy, run }: PanelProps & { users: User[]; clients: Client[] }) {
  const canManage = ["super_admin", "admin", "sales_manager"].includes(user.role);
  const salesUsers = users.filter((item) => ["sales", "sales_manager"].includes(item.role));
  return <div className="hub-stack">
    <div className="hub-two">
      {["sales", "sales_manager"].includes(user.role) && <ActionCard index="01" title="Check-in commerciale" text="Obiettivo ore 09:00, tolleranza fino alle 09:15.">
        <button className="primary location-button" disabled={busy} onClick={() => void run(async () => { const location = await currentLocation(); await post("/api/operations/sales-checkins", location); }, "Check-in registrato.")}>Registra posizione adesso</button>
        <p className="form-microcopy">Fuori dall’area dell’isola il check-in viene marcato per verifica.</p>
      </ActionCard>}
      {canManage && <ActionCard index="02" title="Assegna doppio task" text="Visita commerciale o controllo display.">
        <form onSubmit={(event) => { event.preventDefault(); const form = event.currentTarget; const fd = new FormData(form); void run(() => post("/api/operations/sales-tasks", Object.fromEntries(fd)), "Attività assegnata.", form); }}>
          <select name="userId" required><option value="">Commerciale</option>{salesUsers.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.island}</option>)}</select><select name="clientId"><option value="">Nessun cliente collegato</option>{clients.map((client) => <option key={client.id} value={client.id}>{client.company_name}</option>)}</select><select name="kind"><option value="visit">Visita</option><option value="display_check">Controllo display</option></select><input name="title" placeholder="Obiettivo attività" required /><input name="scheduledFor" type="datetime-local" required /><button className="primary" disabled={busy}>Assegna</button>
        </form>
      </ActionCard>}
    </div>
    <div className="hub-two">
      <DataCard title="Attività aperte" count={data.salesTasks.filter((row) => row.status === "open").length}>{data.salesTasks.length ? data.salesTasks.map((row) => <div className="hub-list-row" key={String(row.id)}><div><strong>{row.title}</strong><small>{row.user_name} · {row.kind === "visit" ? "Visita" : "Display"} · {when(row.scheduled_for)}</small></div><span className={`module-status ${row.status}`}>{row.status}</span>{row.status === "open" && (row.user_id === user.id || canManage) && <button className="mini-complete" disabled={busy} onClick={() => void run(() => post("/api/operations/sales-tasks/complete", { id: row.id }), "Attività completata.")}>Completa</button>}</div>) : <MiniEmpty text="Nessuna attività commerciale." />}</DataCard>
      <DataCard title="Leaderboard" count={data.leaderboard.length}>{data.leaderboard.length ? data.leaderboard.map((row, index) => <div className="leader-row" key={String(row.user_id)}><span>{index + 1}</span><div><strong>{row.user_name}</strong><small>{row.island} · {row.won_count} chiusi</small></div><b>{euros(Number(row.won_value_cents))}</b></div>) : <MiniEmpty text="La classifica si alimenta con le opportunità chiuse." />}</DataCard>
    </div>
    <div className="bundle-strip"><div><small>Bundle live</small><h2>Offerta commerciale pronta</h2></div>{data.bundles.map((row) => <div key={String(row.id)}><strong>{row.name}</strong><span>{euros(Number(row.monthly_price_cents))}/mese</span><small>{row.description}</small></div>)}</div>
  </div>;
}

const BAD_NAME_PATTERN = /^(photo|img|dsc|vid)[-_ ]|whatsapp image/i;
const KNOWN_ADDRESS_ISSUES: Record<string, string> = {
  "05d5ca34-ec8e-43b2-92c6-d26d88fe9db4": "Indirizzo non valido (“📍 Freire 580 · Barrio Samoré” non esiste alle Canarie). Posizione impostata al centro approssimativo di El Matorral: Carlo deve inserire l'indirizzo vero del locale.",
};

function csvCell(value: unknown): string {
  return `"${String(value ?? "").replace(/"/g, "\"\"")}"`;
}

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function ReportPanel({ data }: { data: Snapshot }) {
  const points = data.distributionPoints;
  const isVisible = (row: RecordRow) => Number(row.public_visible) === 1;
  const visible = points.filter(isVisible);
  const pendingPoints = points.filter((row) => row.location_status === "pending");
  const isBadName = (row: RecordRow) => BAD_NAME_PATTERN.test(String(row.name ?? ""));
  const addressIssue = (row: RecordRow) => KNOWN_ADDRESS_ISSUES[String(row.id)] ?? null;
  const issueFor = (row: RecordRow) => (isBadName(row) ? "Nome del file invece del nome del locale" : addressIssue(row));
  const flaggedPoints = visible.filter((row) => issueFor(row) !== null);

  const clusterMap = new Map<string, RecordRow[]>();
  visible.forEach((row) => {
    if (row.latitude_e6 == null || row.longitude_e6 == null) return;
    const key = `${row.latitude_e6}:${row.longitude_e6}`;
    clusterMap.set(key, [...(clusterMap.get(key) ?? []), row]);
  });
  const clusters = Array.from(clusterMap.values()).filter((rows) => rows.length > 1);

  function exportCsv() {
    const header = ["Isola", "Nome", "Indirizzo/Zona", "Stato", "Problema da correggere", "Distributore assegnato"];
    const rows = points.map((row) => {
      const visibleRow = isVisible(row);
      return [
        row.island,
        row.name,
        visibleRow ? row.address : row.area,
        visibleRow ? "Visibile" : "In attesa",
        issueFor(row) ?? "",
        row.assigned_distributor_name ?? row.assigned_distributor_email ?? "",
      ];
    });
    const csv = [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    downloadTextFile(`report-punti-distribuzione-${new Date().toISOString().slice(0, 10)}.csv`, `﻿${csv}`, "text/csv;charset=utf-8;");
  }

  return <div className="hub-stack report-print-area">
    <div className="report-actions no-print">
      <button className="primary" onClick={exportCsv}>Scarica CSV</button>
      <button onClick={() => window.print()}>Scarica PDF</button>
    </div>
    <div className="hub-metrics compact">
      <HubMetric label="Punti totali" value={points.length} note="sulle cinque isole" />
      <HubMetric label="Visibili sulla mappa" value={visible.length} note="pubblicati su crmvlc.com/mappe" />
      <HubMetric label="In attesa di indirizzo" value={pendingPoints.length} note="da completare" />
      <HubMetric label="Da correggere" value={flaggedPoints.length} note="nome file o indirizzo non valido" />
    </div>

    <DataCard title="Punti da correggere (nome o indirizzo)" count={flaggedPoints.length}>
      {flaggedPoints.length
        ? flaggedPoints.map((row) => <div className="hub-list-row" key={String(row.id)} style={{ flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 220px" }}><strong>{String(row.name)}</strong><small>{row.island} · {row.address}</small></div>
          <span className="module-status pending">{row.assigned_distributor_name ?? row.assigned_distributor_email ?? "nessun distributore assegnato"}</span>
          <small className="ai-review" style={{ flexBasis: "100%" }}>{issueFor(row)}</small>
        </div>)
        : <MiniEmpty text="Nessun punto pubblicato ha problemi noti di nome o indirizzo." />}
    </DataCard>

    <DataCard title="Coordinate sovrapposte" count={clusters.length}>
      {clusters.length
        ? clusters.map((rows) => <div className="hub-list-row" key={String(rows[0].id)} style={{ flexWrap: "wrap" }}>
          <div><strong>{rows[0].island}</strong><small>{(Number(rows[0].latitude_e6) / 1e6).toFixed(6)}, {(Number(rows[0].longitude_e6) / 1e6).toFixed(6)}</small></div>
          <span className="module-status">{rows.length} negozi sullo stesso punto</span>
          <small style={{ flexBasis: "100%" }}>{rows.map((r) => String(r.name)).join(" · ")}</small>
        </div>)
        : <MiniEmpty text="Nessuna coppia di coordinate sovrapposte tra i punti visibili." />}
    </DataCard>

    <DataCard title="Elenco completo dei punti" count={points.length}>
      {points.length
        ? points.map((row) => {
          const visibleRow = isVisible(row);
          const bad = issueFor(row) !== null;
          return <div className="hub-list-row" key={String(row.id)} style={{ flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 220px" }}>
              <strong className={bad ? "ai-review" : ""}>{String(row.name)}</strong>
              <small>{row.island} · {visibleRow ? row.address : (row.area ?? "zona non indicata")}</small>
            </div>
            <span className={`module-status ${visibleRow ? "approved" : "pending"}`}>{visibleRow ? "Visibile" : "In attesa"}</span>
          </div>;
        })
        : <MiniEmpty text="Nessun punto registrato." />}
    </DataCard>

    <p className="form-microcopy">Report calcolato in tempo reale dai dati del CRM. “Punti da correggere” segnala sia i punti pubblici il cui nome sembra ancora quello del file foto originale, sia i punti con un indirizzo noto come non valido: i nomi si correggono riaprendo “Completa indirizzo e posizione” nel modulo Foto e locali, gli indirizzi segnalati vanno verificati e aggiornati dal distributore assegnato.</p>
  </div>;
}

type PanelProps = { data: Snapshot; user: User; busy: boolean; run: (action: () => Promise<unknown>, success: string, form?: HTMLFormElement) => Promise<void> };

function PhotoPickerField({ name = "photo", required = true, capture = true }: { name?: string; required?: boolean; capture?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    const form = inputRef.current?.form;
    if (!form) return;
    const handleReset = () => setPreviewUrl((current) => { if (current) URL.revokeObjectURL(current); return null; });
    form.addEventListener("reset", handleReset);
    return () => form.removeEventListener("reset", handleReset);
  }, []);

  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setPreviewUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return file ? URL.createObjectURL(file) : null;
    });
  }

  return <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
    <input ref={inputRef} name={name} type="file" accept="image/jpeg,image/png,image/webp" capture={capture ? "environment" : undefined} required={required} onChange={handleChange} />
    {previewUrl && <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <img src={previewUrl} alt="Anteprima foto scattata" style={{ width: 96, height: 96, objectFit: "cover", borderRadius: 8, border: "1px solid rgba(0,0,0,.15)" }} />
      <small style={{ color: "seagreen" }}>✓ Foto pronta per l'invio — controlla che sia quella giusta prima di inviare.</small>
    </div>}
  </div>;
}

function PointPhotoThumb({ pointId, size = 88 }: { pointId: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (failed || !pointId) return null;
  return <img
    src={`/api/operations/distribution-points/${pointId}/photo`}
    alt="Foto del locale"
    style={{ width: size, height: size, objectFit: "cover", borderRadius: 8, border: "1px solid rgba(0,0,0,.15)", flexShrink: 0 }}
    onError={() => setFailed(true)}
  />;
}

function PhotoAuditThumb({ auditId, size = 88 }: { auditId: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (failed || !auditId) return null;
  return <img
    src={`/api/operations/photo-audits/${auditId}/photo`}
    alt="Foto caricata"
    style={{ width: size, height: size, objectFit: "cover", borderRadius: 8, border: "1px solid rgba(0,0,0,.15)", flexShrink: 0 }}
    onError={() => setFailed(true)}
  />;
}

function PhotoAuditEditActions({ auditId, busy, run, onReplace }: {
  auditId: string;
  busy: boolean;
  run: (action: () => Promise<unknown>, success: string, form?: HTMLFormElement) => Promise<void>;
  onReplace: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [editing, setEditing] = useState(false);
  return <div style={{ flexBasis: "100%", display: "flex", flexDirection: "column", gap: 6 }}>
    <div className="inline-actions">
      <button type="button" disabled={busy} onClick={() => setEditing((value) => !value)}>{editing ? "Annulla modifica" : "Modifica foto"}</button>
      <button type="button" disabled={busy} onClick={() => {
        if (window.confirm("Eliminare questa foto? L'operazione non si può annullare.")) {
          void run(() => post("/api/operations/photo-audits/delete", { id: auditId }), "Foto eliminata.");
        }
      }}>Elimina</button>
    </div>
    {editing && <form onSubmit={(event) => { onReplace(event); setEditing(false); }}>
      <input type="hidden" name="auditId" value={auditId} />
      <PhotoPickerField />
      <button className="primary" disabled={busy}>Invia foto sostitutiva</button>
    </form>}
  </div>;
}

function ActionCard({ index, title, text, children }: { index: string; title: string; text: string; children: React.ReactNode }) {
  return <article className="module-card action-card"><header><div><span className="module-index">{index}</span><div><h2>{title}</h2><p>{text}</p></div></div></header><div className="action-body">{children}</div></article>;
}

function DataCard({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  return <article className="module-card data-module"><header><div><h2>{title}</h2></div><small>{count} record</small></header><div className="hub-list">{children}</div></article>;
}

function ListRow({ title, subtitle, meta, status }: { title: string; subtitle: string; meta: string; status: string }) {
  return <div className="hub-list-row"><div><strong>{title}</strong><small>{subtitle}</small></div><b>{meta}</b><span className={`module-status ${status}`}>{status}</span></div>;
}

function HubMetric({ label, value, note }: { label: string; value: string | number; note: string }) {
  return <div className="hub-metric"><small>{label}</small><strong>{value}</strong><span>{note}</span></div>;
}

function Progress({ label, value }: { label: string; value: number }) {
  return <div><header><strong>{label}</strong><span>{value}%</span></header><div className="progress-track"><i style={{ width: `${value}%` }} /></div></div>;
}

function IslandSelect({ user }: { user: User }) {
  if (!["super_admin", "admin"].includes(user.role)) return <input type="hidden" name="island" value={user.island ?? ""} />;
  return <select name="island" required><option value="">Seleziona isola</option>{ISLANDS.map((island) => <option key={island}>{island}</option>)}</select>;
}

function MiniEmpty({ text }: { text: string }) { return <div className="mini-empty"><span>◇</span><p>{text}</p></div>; }

async function currentLocation(): Promise<{ latitude: number; longitude: number }> {
  if (!("geolocation" in navigator)) throw new RequestError("Geolocalizzazione non disponibile sul dispositivo.");
  const attempt = (options: PositionOptions) => new Promise<{ latitude: number; longitude: number }>((resolve, reject) => navigator.geolocation.getCurrentPosition(
    (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
    (error) => reject(error),
    options,
  ));
  try {
    return await attempt({ enableHighAccuracy: true, timeout: 20_000, maximumAge: 30_000 });
  } catch (first) {
    if ((first as GeolocationPositionError)?.code === 1) {
      throw new RequestError("Posizione bloccata: consenti l’accesso alla posizione per crmvlc.com nelle impostazioni del telefono.");
    }
    // Al chiuso il GPS preciso spesso non risponde: si riprova con la posizione approssimata (rete/Wi-Fi).
    try {
      return await attempt({ enableHighAccuracy: false, timeout: 15_000, maximumAge: 120_000 });
    } catch {
      throw new RequestError("GPS senza segnale: esci all’aperto o vicino a una finestra e riprova.");
    }
  }
}


