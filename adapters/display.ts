/** Decimal download sizes match the release byte count. */
export function bytes(n: number) {
  if (n < 1000) return n + " B";
  if (n < 100000) return (n / 1000).toFixed(1) + " KB";
  if (n < 1e9) return (n / 1e6).toFixed(1) + " MB";
  return (n / 1e9).toFixed(2) + " GB";
}
