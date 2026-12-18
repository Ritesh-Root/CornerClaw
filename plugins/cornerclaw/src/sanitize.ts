export class InputError extends Error {}
export function clean(value: string, limit = 200) {
  return Array.from(
    value
      .normalize("NFKC")
      .replace(/[\p{Cc}\p{Cf}<>]/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, limit)
    .join("");
}
export function keywords(value: string) {
  return clean(value, 450)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
// Parse decimal digits before scaling. Never multiply a floating-point price by 100.
export function minor(value: string | number): number {
  const match = String(value)
    .trim()
    .match(
      /^(?:₹\s*)?(\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.(\d{1,2}))?([kK])?$/,
    );
  if (!match)
    throw new InputError("Use a positive price such as 8999 or 8.9k.");
  const digits = match[1].replaceAll(",", "") + (match[2] ?? "").padEnd(2, "0");
  const amount = Number(digits) * (match[3] ? 1000 : 1);
  if (!Number.isSafeInteger(amount) || amount <= 0)
    throw new InputError("Price is outside the supported range.");
  return amount;
}

export function publicText(value: string, limit = 200) {
  return clean(value, limit * 2)
    .replace(
      /(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w.-]+|@[\w.]+/giu,
      "[redacted]",
    )
    .replace(/[-+]?\d{1,3}\.\d{3,}/g, "[location]")
    .replace(/\+?\d(?:[\s()-]*\d){7,}/g, "[contact]")
    .slice(0, limit);
}

// Keep names and titles in direct chat replies on one line, excluding
// markup, media directives and reply tags.
export function displayLabel(name: string, fallback = "Local shop") {
  return (
    publicText(name, 120)
      .replace(/[^\p{L}\p{M}\p{N} &'’().+\-]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim() || fallback
  );
}

export function requireInput<T>(
  value: T | null | undefined | false,
  error: string,
): asserts value is T {
  if (!value) throw new InputError(error);
}
