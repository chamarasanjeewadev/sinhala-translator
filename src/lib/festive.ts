/** Christmas look on the pricing page: 1 Dec through 6 Jan, in the visitor's local time. */
export function isChristmasSeason(now: Date): boolean {
  const m = now.getMonth();
  return m === 11 || (m === 0 && now.getDate() <= 6);
}
