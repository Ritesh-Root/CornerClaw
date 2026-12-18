export type Kind = "product" | "service" | "buyback";
export type Candidate = {
  vendor_id: string;
  price_minor: number;
  distance_km: number;
  freshness_hours: number;
  trust_score: number;
  turnaround_hours?: number | null;
  available_qty?: number | null;
  open_hours: string;
  valid_until: string;
  source: "live_agent" | "owner_confirmed" | "listing_fallback";
};
export const defaults = {
  distance: 0.12,
  trust: 0.3,
  turnaround: 0.04,
  turnaroundCap: 72,
  recent: 1.1,
  dayOld: 1.25,
  stale: 1.6,
};
export type Weights = Partial<typeof defaults>;

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
function isOpen(hours: string, time: string) {
  const [from, to] = hours.split("-");
  return (
    from === to ||
    (from < to ? time >= from && time < to : time >= from || time < to)
  );
}

export function rank<T extends Candidate>(
  kind: Kind,
  items: T[],
  now: Date,
  budget?: number,
  weights: Weights = {},
) {
  const w = { ...defaults, ...weights };
  const time = clock.format(now);
  const valid = items.filter(
    (x) =>
      x.price_minor > 0 &&
      (budget === undefined || x.price_minor <= budget) &&
      Date.parse(x.valid_until) > now.getTime() &&
      (x.available_qty ?? 1) > 0,
  );
  const closed = valid
    .filter((x) => !isOpen(x.open_hours, time))
    .map((x) => ({ ...x, label: "opens at " + x.open_hours.slice(0, 5) }));
  const open = valid.filter((x) => isOpen(x.open_hours, time));
  const sell = kind === "buyback";
  const reference = (sell ? Math.max : Math.min)(
    ...open.map((x) => x.price_minor),
  );
  const sorted = open
    .map((x) => {
      const fallback = x.source === "listing_fallback";
      const age = x.freshness_hours;
      const freshness = !fallback
        ? 1
        : age < 24
          ? w.recent
          : age <= 48
            ? w.dayOld
            : w.stale;
      const ratio = sell
        ? reference / x.price_minor
        : x.price_minor / reference;
      const turnaround =
        kind === "service"
          ? 1 +
            w.turnaround * Math.min(x.turnaround_hours ?? 0, w.turnaroundCap)
          : 1;
      const score =
        ratio *
        (1 + w.distance * x.distance_km) *
        freshness *
        (1 + w.trust * (1 - x.trust_score)) *
        turnaround;
      const label = fallback
        ? age > 48
          ? "unconfirmed"
          : "listed price · unconfirmed"
        : x.source === "owner_confirmed"
          ? "owner confirmed"
          : "live quote";
      return { ...x, score, label };
    })
    .sort(
      (a, b) =>
        a.score - b.score ||
        a.distance_km - b.distance_km ||
        a.vendor_id.localeCompare(b.vendor_id),
    );
  return {
    top: sorted.slice(0, 3),
    more: Math.max(0, sorted.length - 3),
    closed,
  };
}
