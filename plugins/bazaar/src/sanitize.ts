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
