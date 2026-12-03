/**
 * Today's date (YYYY-MM-DD) on this device's clock. `new Date().toISOString().slice(0, 10)` is the UTC date, which in
 * India is still yesterday until 05:30, so early-morning attendance and duty screens opened on the wrong day.
 */
export function localToday(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
