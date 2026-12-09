const CANARY_TIME_ZONE = "Atlantic/Canary";

/** @param {Date | string | number} [value] */
export function canaryDateKey(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CANARY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * @template {{ status: string, completed_at?: string | null, created_at?: string | null }} T
 * @param {T[]} deliveries
 * @param {Date} [now]
 * @returns {T[]}
 */
export function deliveredToday(deliveries, now = new Date()) {
  const today = canaryDateKey(now);
  return deliveries
    .filter((delivery) => {
      if (delivery.status !== "delivered") return false;
      const completedAt = delivery.completed_at ?? delivery.created_at;
      return Boolean(completedAt) && canaryDateKey(completedAt) === today;
    })
    .sort((a, b) => String(b.completed_at ?? b.created_at ?? "").localeCompare(String(a.completed_at ?? a.created_at ?? "")));
}
