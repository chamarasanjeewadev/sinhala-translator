/** One credit_transactions row as the credits page reads it. */
export interface CreditTransaction {
  id: string;
  amount: number;
  type: string;
  description: string | null;
  balance_after: number | null;
  created_at: string;
}

/** One line of history: a single row, or every chunk row of one chunked job. */
export interface CreditEntry {
  /** First row's id; a claim about this entry points at it. */
  id: string;
  type: string;
  amount: number;
  parts: number;
  description: string | null;
  /** When the job started. */
  created_at: string;
  /** Balance after the job's last row. */
  balance_after: number | null;
}

const CHUNK_RE = /chunk (\d+)\/(\d+)$/;

/**
 * Groups rows newest first into entries newest first. Chunked jobs write one row
 * per chunk ("Subtitles chunk 1/2", "… 2/2"); a row joins the previous entry only
 * when it is the next chunk of the same job (same type and total, index + 1).
 * Anything else, such as a repeated chunk or a second run, starts a new entry,
 * so a double charge always shows as two lines.
 */
export function groupCreditHistory(rows: CreditTransaction[]): CreditEntry[] {
  const entries: CreditEntry[] = [];
  let prev: { n: number; m: number } | null = null;
  for (const row of [...rows].reverse()) {
    const match = row.description?.match(CHUNK_RE);
    const chunk = match ? { n: Number(match[1]), m: Number(match[2]) } : null;
    const last = entries[entries.length - 1];
    if (chunk && prev && last && last.type === row.type && chunk.m === prev.m && chunk.n === prev.n + 1) {
      last.amount += row.amount;
      last.parts += 1;
      last.balance_after = row.balance_after;
    } else {
      entries.push({
        id: row.id,
        type: row.type,
        amount: row.amount,
        parts: 1,
        description: row.description,
        created_at: row.created_at,
        balance_after: row.balance_after,
      });
    }
    prev = chunk;
  }
  return entries.reverse();
}

/**
 * "2026-12-05 08:16" in Sri Lanka time. Built by hand so the server render (UTC
 * Worker) and the browser print the same text. Sri Lanka has no daylight saving.
 */
export function formatColomboTime(iso: string): string {
  // Postgres sends microseconds; keep milliseconds so every browser's Date.parse reads it.
  const d = new Date(Date.parse(iso.replace(/(\.\d{3})\d+/, "$1")) + 330 * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
