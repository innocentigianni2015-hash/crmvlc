"use client";

import { useEffect, useMemo, useState } from "react";
import type { AdminDeliveryReport, AdminMapReport, AdminReportDates, AdminReportPeriod } from "../worker/admin-delivery-summary";
import { ADMIN_SUMMARY_PAGE_SIZE, buildAdminDeliveryPreview, fetchAdminReport } from "./admin-delivery-preview";
import { type UiLocale, usePlatformLanguage } from "./i18n";
import "./admin-delivery-summary.css";

export const adminSummaryLabels = {
  it: { summary: "Riepilogo", deliveries: "Consegne", menu: "Menu" },
  es: { summary: "Resumen", deliveries: "Entregas", menu: "Menú" },
  en: { summary: "Overview", deliveries: "Deliveries", menu: "Menu" },
};

const COPY = {
  it: {
    title: "Riepilogo distribuzione", intro: "Chi ha consegnato, dove e quanto. Tutto qui, senza scaricare un PDF.",
    deliveryTab: "Consegne fatte", mapTab: "Punti e mappa", refresh: "Aggiorna", tabs: "Riepilogo distribuzione",
    period: "Periodo", today: "Oggi", week: "Ultimi 7 giorni", month: "Ultimi 30 giorni", all: "Tutto lo storico",
    custom: "Scegli una data", from: "Data di consegna", to: "Fino al (facoltativo)", searchDates: "Cerca", chooseDates: "Per un solo giorno, lascia vuota la seconda data.",
    displayDates: "Data selezionata", pointsServed: "Punti serviti", pointsHelp: "Ogni locale collegato conta una volta, anche con più consegne. Le consegne senza un punto collegato non aumentano il conteggio.",
    distributor: "Distributore", everyone: "Tutti i distributori", island: "Isola", everyIsland: "Tutte le isole",
    deliveries: "Consegne fatte", quantity: "Quantità lasciate", noPhoto: "Senza foto", list: "Chi ha consegnato e dove",
    withPhoto: "Foto registrata", missingPhoto: "Foto mancante", noPoint: "Punto non collegato", noAddress: "Indirizzo non indicato",
    mapLink: "Apri la mappa pubblica", pointsLink: "Apri gestione locali", mapIntro: "La mappa mostra i locali pubblicati, non le singole consegne. Una consegna può essere registrata anche se il punto non è ancora sulla mappa.",
    registered: "Punti registrati", published: "Sulla mappa", pending: "Da completare", hidden: "Non pubblicato",
    pendingMessage: "Manca l’indirizzo o la posizione.", hiddenMessage: "La scheda esiste ma non compare nella mappa pubblica.",
    mapList: "Punti che non compaiono sulla mappa", onlyPending: "Solo punti con posizione da completare",
    assigned: "Assegnato a", noAssignee: "Nessun distributore assegnato",
    loading: "Caricamento…", error: "Non siamo riusciti a caricare il riepilogo. Riprova.", offline: "Serve una connessione a Internet per vedere i numeri aggiornati.",
    preview: "Mostro le consegne già caricate mentre controllo il totale completo.", partial: "Il totale completo non è arrivato. I numeri qui sotto sono parziali.",
    previewEmpty: "Nessuna consegna per questi filtri tra i dati già caricati.", retry: "Riprova", openDeliveries: "Apri Consegne",
    noResults: "Nessuna consegna per questi filtri.", noMapResults: "Nessun punto da mostrare con questo filtro.",
    reset: "Azzera filtri", previous: "Indietro", next: "Avanti", of: "di", pagination: "Pagine del riepilogo",
  },
  es: {
    title: "Resumen de distribución", intro: "Quién entregó, dónde y cuánto. Todo aquí, sin descargar un PDF.",
    deliveryTab: "Entregas realizadas", mapTab: "Puntos y mapa", refresh: "Actualizar", tabs: "Resumen de distribución",
    period: "Periodo", today: "Hoy", week: "Últimos 7 días", month: "Últimos 30 días", all: "Todo el historial",
    custom: "Elegir una fecha", from: "Fecha de entrega", to: "Hasta el (opcional)", searchDates: "Buscar", chooseDates: "Para un solo día, deja en blanco la segunda fecha.",
    displayDates: "Fecha seleccionada", pointsServed: "Puntos atendidos", pointsHelp: "Cada local vinculado cuenta una vez, aunque tenga varias entregas. Las entregas sin punto asociado no aumentan el total.",
    distributor: "Distribuidor", everyone: "Todos los distribuidores", island: "Isla", everyIsland: "Todas las islas",
    deliveries: "Entregas realizadas", quantity: "Cantidad entregada", noPhoto: "Sin foto", list: "Quién entregó y dónde",
    withPhoto: "Foto registrada", missingPhoto: "Falta la foto", noPoint: "Punto no vinculado", noAddress: "Sin dirección",
    mapLink: "Abrir el mapa público", pointsLink: "Gestionar locales", mapIntro: "El mapa muestra los locales publicados, no cada entrega. Puede haber una entrega registrada aunque el punto aún no esté en el mapa.",
    registered: "Puntos registrados", published: "En el mapa", pending: "Por completar", hidden: "Sin publicar",
    pendingMessage: "Falta la dirección o la ubicación.", hiddenMessage: "El registro existe, pero no aparece en el mapa público.",
    mapList: "Puntos que no aparecen en el mapa", onlyPending: "Solo puntos con ubicación pendiente",
    assigned: "Asignado a", noAssignee: "Sin distribuidor asignado",
    loading: "Cargando…", error: "No pudimos cargar el resumen. Inténtalo de nuevo.", offline: "Conéctate a Internet para ver los datos actualizados.",
    preview: "Mostramos las entregas ya cargadas mientras comprobamos el total completo.", partial: "No llegó el total completo. Los datos que se muestran son parciales.",
    previewEmpty: "No hay entregas con estos filtros entre los datos ya cargados.", retry: "Reintentar", openDeliveries: "Abrir Entregas",
    noResults: "No hay entregas con estos filtros.", noMapResults: "No hay puntos con este filtro.",
    reset: "Restablecer filtros", previous: "Anterior", next: "Siguiente", of: "de", pagination: "Páginas del resumen",
  },
  en: {
    title: "Distribution overview", intro: "Who delivered, where and how much. No PDF needed.",
    deliveryTab: "Completed deliveries", mapTab: "Locations and map", refresh: "Refresh", tabs: "Distribution overview",
    period: "Period", today: "Today", week: "Last 7 days", month: "Last 30 days", all: "All history",
    custom: "Choose a date", from: "Delivery date", to: "Until (optional)", searchDates: "Search", chooseDates: "For a single day, leave the second date blank.",
    displayDates: "Selected date", pointsServed: "Locations served", pointsHelp: "A linked location counts once, even with multiple deliveries. Unlinked deliveries do not add to this count.",
    distributor: "Distributor", everyone: "All distributors", island: "Island", everyIsland: "All islands",
    deliveries: "Completed deliveries", quantity: "Quantity delivered", noPhoto: "Missing photos", list: "Who delivered and where",
    withPhoto: "Photo recorded", missingPhoto: "Photo missing", noPoint: "No linked location", noAddress: "No address",
    mapLink: "Open public map", pointsLink: "Manage locations", mapIntro: "The map shows published locations, not individual deliveries. A delivery can be recorded before its location is on the map.",
    registered: "Registered locations", published: "On the map", pending: "Needs details", hidden: "Not published",
    pendingMessage: "The address or location is missing.", hiddenMessage: "The record exists but is not on the public map.",
    mapList: "Locations not shown on the map", onlyPending: "Only locations with details missing",
    assigned: "Assigned to", noAssignee: "No distributor assigned",
    loading: "Loading…", error: "Could not load the overview. Try again.", offline: "Connect to the internet to see up-to-date figures.",
    preview: "Showing deliveries already loaded while we check the full total.", partial: "The full total did not load. The figures below are partial.",
    previewEmpty: "No matches among the deliveries already loaded.", retry: "Retry", openDeliveries: "Open Deliveries",
    noResults: "No deliveries match these filters.", noMapResults: "No locations match this filter.",
    reset: "Reset filters", previous: "Previous", next: "Next", of: "of", pagination: "Overview pages",
  },
};

type Copy = typeof COPY.it;
type View = "deliveries" | "map";
type Result = ({ view: "deliveries"; data: AdminDeliveryReport } | { view: "map"; data: AdminMapReport }) & { pageSize: number };
const uiLocales: Record<UiLocale, string> = { it: "it-IT", es: "es-ES", en: "en-GB" };
const copyUnits: Record<UiLocale, [string, string]> = { it: ["copia", "copie"], es: ["ejemplar", "ejemplares"], en: ["copy", "copies"] };

function unitLabel(unit: string, quantity: number, locale: UiLocale) {
  return /^(copia|copie|copias|copy|copies|ejemplar|ejemplares)$/.test(unit)
    ? copyUnits[locale][quantity === 1 ? 0 : 1] : unit;
}

function amount(quantity: number, unit: string, locale: UiLocale) {
  return `${quantity.toLocaleString(uiLocales[locale])} ${unitLabel(unit, quantity, locale)}`;
}

function deliveryDate(date: string, locale: UiLocale) {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? "—"
    : new Intl.DateTimeFormat(uiLocales[locale], { timeZone: "Atlantic/Canary", dateStyle: "medium" }).format(parsed);
}

export function AdminDeliverySummary({ offline, islands, loadedDeliveries, loadedPeople, onManagePoints, onOpenDeliveries }: {
  offline: boolean; islands: readonly string[]; onManagePoints: () => void; onOpenDeliveries: () => void;
  loadedDeliveries: Parameters<typeof buildAdminDeliveryPreview>[0]; loadedPeople: AdminDeliveryReport["people"];
}) {
  const { locale } = usePlatformLanguage();
  const c = COPY[locale];
  const [view, setView] = useState<View>("deliveries");
  const [period, setPeriod] = useState<AdminReportPeriod>("all");
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");
  const [chosenDates, setChosenDates] = useState<AdminReportDates | null>(null);
  const [distributor, setDistributor] = useState("");
  const [island, setIsland] = useState("");
  const [pendingOnly, setPendingOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [people, setPeople] = useState<AdminDeliveryReport["people"]>([]);
  const [snapshot, setSnapshot] = useState<{ key: string; result: Result | null } | null>(null);

  const params = new URLSearchParams({ view, island, page: String(page) });
  const dates = period === "custom" ? chosenDates : null;
  const filterReady = view === "map" || period !== "custom" || dates !== null;
  if (view === "deliveries") { params.set("period", period); params.set("distributor", distributor); }
  else if (pendingOnly) params.set("pending", "1");
  if (view === "deliveries" && dates) { params.set("from", dates.from); params.set("to", dates.to); }
  const url = `/api/admin/delivery-summary?${params}`;
  const key = `${url}:${refresh}`;
  const preview = useMemo(() => buildAdminDeliveryPreview(loadedDeliveries, { period, dates, distributor, island, page }, loadedPeople),
    [loadedDeliveries, period, dates, distributor, island, page, loadedPeople]);
  useEffect(() => {
    if (offline || !filterReady) return;
    const controller = new AbortController();
    void fetchAdminReport<(AdminDeliveryReport | AdminMapReport) & { pageSize: number }>(url, controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      if ("people" in data) {
        if (!Number.isInteger(data.pointsServed)) throw new Error("admin_summary_points_unavailable");
        setPeople(data.people);
        setSnapshot({ key, result: { view: "deliveries", data, pageSize: data.pageSize } });
      } else {
        setSnapshot({ key, result: { view: "map", data, pageSize: data.pageSize } });
      }
    }).catch(() => { if (!controller.signal.aborted) setSnapshot({ key, result: null }); });
    return () => controller.abort();
  }, [key, offline, filterReady, url]);

  const current = filterReady && snapshot?.key === key ? snapshot : null;
  const fullResult = current?.result;
  const isPreview = filterReady && view === "deliveries" && !fullResult;
  const result = fullResult ?? (isPreview ? { view: "deliveries" as const, data: preview, pageSize: ADMIN_SUMMARY_PAGE_SIZE } : null);
  const hasFilters = Boolean(distributor || island || period !== "all");
  const deliveries = result?.view === "deliveries" ? result.data : null;
  const map = result?.view === "map" ? result.data : null;
  const range = result && result.data.total > 0
    ? `${Math.min((page - 1) * result.pageSize + 1, result.data.total)}–${Math.min(page * result.pageSize, result.data.total)} ${c.of} ${result.data.total}` : "";
  const canAdvance = Boolean(result && page * result.pageSize < result.data.total);

  function show(view: View) { setView(view); setPage(1); }
  function reset() { setPeriod("all"); setDraftFrom(""); setDraftTo(""); setChosenDates(null); setDistributor(""); setIsland(""); setPage(1); }
  function getLatest() { setPage(1); setRefresh((value) => value + 1); }

  return <section className="ops-page admin-summary" data-i18n-lock={locale}>
    <header className="admin-summary-heading"><div><h1>{c.title}</h1><p>{c.intro}</p></div>
      <button type="button" className="admin-summary-button" onClick={getLatest} disabled={offline}>{c.refresh}</button>
    </header>
    <div className="admin-summary-tabs" role="group" aria-label={c.tabs}>
      <button type="button" aria-pressed={view === "deliveries"} onClick={() => show("deliveries")}>{c.deliveryTab}</button>
      <button type="button" aria-pressed={view === "map"} onClick={() => show("map")}>{c.mapTab}</button>
    </div>
    {offline ? <p className="admin-summary-message" role="status">{c.offline}</p> : <>
      <div className={`admin-summary-filters ${view === "map" ? "admin-summary-filters-map" : ""}`}>
        {view === "deliveries" && <>
          <label className="admin-summary-period">{c.period}<select value={period} onChange={(event) => { setPeriod(event.target.value as AdminReportPeriod); setPage(1); }}>
            {(["all", "today", "week", "month", "custom"] as const).map((value) => <option value={value} key={value}>{c[value]}</option>)}
          </select></label>
          <label>{c.distributor}<select value={distributor} onChange={(event) => { setDistributor(event.target.value); setPage(1); }}>
            <option value="">{c.everyone}</option>{(people.length ? people : preview.people).map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}
          </select></label>
        </>}
        <label>{c.island}<select value={island} onChange={(event) => { setIsland(event.target.value); setPage(1); }}>
          <option value="">{c.everyIsland}</option>{islands.map((name) => <option value={name} key={name}>{name}</option>)}
        </select></label>
      </div>
      {view === "deliveries" && period === "custom" && <form className="admin-summary-date-filter" onSubmit={(event) => {
        event.preventDefault();
        if (!draftFrom || (draftTo && draftTo < draftFrom)) return;
        setChosenDates({ from: draftFrom, to: draftTo || draftFrom });
        getLatest();
      }}>
        <p>{c.chooseDates}</p>
        <label>{c.from}<input type="date" value={draftFrom} min="1970-01-01" max="9999-12-30" required onChange={(event) => setDraftFrom(event.target.value)} /></label>
        <label>{c.to}<input type="date" value={draftTo} min={draftFrom || "1970-01-01"} max="9999-12-30" onChange={(event) => setDraftTo(event.target.value)} /></label>
        <button type="submit" className="admin-summary-button">{c.searchDates}</button>
      </form>}
      {view === "map" && <div className="admin-summary-map-note"><p>{c.mapIntro}</p><div>
        <a className="admin-summary-button" href="/mappe">{c.mapLink}</a>
        <button type="button" className="admin-summary-button" onClick={onManagePoints}>{c.pointsLink}</button>
      </div></div>}
      {filterReady && !current && <p className="admin-summary-message" role="status">{isPreview ? c.preview : c.loading}</p>}
      {current && !fullResult && <div className="admin-summary-message" role="alert">
        <p>{isPreview ? c.partial : c.error}</p>
        <div className="admin-summary-badges">
          <button type="button" className="admin-summary-button" onClick={getLatest}>{c.retry}</button>
          <button type="button" className="admin-summary-button" onClick={onOpenDeliveries}>{c.openDeliveries}</button>
        </div>
      </div>}
      {deliveries && <>
        {dates && <p className="admin-summary-context">
          {c.displayDates}: {deliveryDate(`${dates.from}T12:00:00Z`, locale)}{dates.from !== dates.to ? ` – ${deliveryDate(`${dates.to}T12:00:00Z`, locale)}` : ""}
        </p>}
        <div className="admin-summary-metrics" aria-live="polite">
          <SummaryMetric label={c.pointsServed} value={deliveries.pointsServed.toLocaleString(uiLocales[locale])} />
          <SummaryMetric label={c.deliveries} value={deliveries.total.toLocaleString(uiLocales[locale])} />
          <SummaryMetric label={c.quantity} value={deliveries.quantities.length ? deliveries.quantities.map((row) => amount(row.quantity, row.unit, locale)).join(" · ") : "0"} />
        </div>
        <p className="admin-summary-context">{c.pointsHelp}{deliveries.withoutPhoto ? ` ${c.noPhoto}: ${deliveries.withoutPhoto.toLocaleString(uiLocales[locale])}.` : ""}</p>
        <div className="admin-summary-list-head"><h2>{c.list}</h2>{hasFilters && <button type="button" className="admin-summary-button" onClick={reset}>{c.reset}</button>}</div>
        {deliveries.items.length ? <ul className="admin-summary-list">
          {deliveries.items.map((row) => <li key={row.id} className="admin-summary-row">
            <div className="admin-summary-row-main">
              <strong>{row.name || c.noPoint}</strong>
              <span>{row.address || c.noAddress} · {row.island}</span>
              <span><b>{row.distributor}</b> · {deliveryDate(row.deliveredAt, locale)}</span>
              <div className="admin-summary-badges">
                <span className={`admin-summary-badge${row.hasPhoto ? "" : " warning"}`}>{row.hasPhoto ? c.withPhoto : c.missingPhoto}</span>
                {!row.linkedPoint && row.name && <span className="admin-summary-badge warning">{c.noPoint}</span>}
              </div>
            </div>
            <span className="admin-summary-amount">{amount(row.quantity, row.unit, locale)}</span>
          </li>)}
        </ul> : <p className="admin-summary-message">{isPreview ? c.previewEmpty : c.noResults}</p>}
      </>}
      {map && <>
        <div className="admin-summary-metrics" aria-live="polite">
          <SummaryMetric label={c.registered} value={String(map.counts.published + map.counts.pending + map.counts.hidden)} />
          <SummaryMetric label={c.published} value={String(map.counts.published)} />
          <SummaryMetric label={c.pending} value={String(map.counts.pending)} />
        </div>
        <div className="admin-summary-list-head"><h2>{c.mapList}</h2></div>
        <label className="admin-summary-check"><input type="checkbox" checked={pendingOnly} onChange={(event) => { setPendingOnly(event.target.checked); setPage(1); }} />{c.onlyPending}</label>
        {map.items.length ? <ul className="admin-summary-list">
          {map.items.map((point) => <li key={point.id} className="admin-summary-row">
            <div className="admin-summary-row-main">
              <strong>{point.name}</strong><span>{point.island}{point.address ? ` · ${point.address}` : ""}</span>
              <span>{point.assignedTo ? `${c.assigned} ${point.assignedTo}` : c.noAssignee}</span>
              <span>{point.status === "pending" ? c.pendingMessage : c.hiddenMessage}</span>
            </div>
            <span className="admin-summary-badge warning">{point.status === "pending" ? c.pending : c.hidden}</span>
          </li>)}
        </ul> : <p className="admin-summary-message">{c.noMapResults}</p>}
      </>}
      {result && (page > 1 || canAdvance) && <nav className="admin-summary-pages" aria-label={c.pagination}>
        <button type="button" className="admin-summary-button" disabled={page === 1} onClick={() => setPage((value) => value - 1)}>{c.previous}</button>
        <span aria-live="polite">{range}</span>
        <button type="button" className="admin-summary-button" disabled={!canAdvance} onClick={() => setPage((value) => value + 1)}>{c.next}</button>
      </nav>}
    </>}
  </section>;
}

function SummaryMetric({ label, value }: { label: Copy[keyof Copy]; value: string }) {
  return <div className="admin-summary-metric"><span>{label}</span><strong>{value}</strong></div>;
}
