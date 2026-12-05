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
 * per chunk ("Subtitles chunk 1/2", "… 2/2"); a row joins the open job of the same
 * type and total when it is that job's next chunk (index + 1), even with other
 * rows in between. Anything else, such as a repeated chunk or a second run, starts
 * a new entry, so a double charge always shows as two lines.
 */
export function groupCreditHistory(rows: CreditTransaction[]): CreditEntry[] {
  const entries: CreditEntry[] = [];
  // Latest entry per "type|total" and the chunk index it ended on.
  // shortcut: two same-type, same-length jobs run at once (two tabs) mix their chunks
  // between lines (the sum stays right); key on a run id once chunk rows carry one.
  const open = new Map<string, { entry: CreditEntry; n: number }>();
  for (const row of [...rows].reverse()) {
    const match = row.description?.match(CHUNK_RE);
    const n = match ? Number(match[1]) : 0;
    const key = match ? `${row.type}|${match[2]}` : null;
    const job = key ? open.get(key) : undefined;
    if (key && job && n === job.n + 1) {
      job.entry.amount += row.amount;
      job.entry.parts += 1;
      job.entry.balance_after = row.balance_after;
      job.n = n;
      continue;
    }
    const entry: CreditEntry = {
      id: row.id,
      type: row.type,
      amount: row.amount,
      parts: 1,
      description: row.description,
      created_at: row.created_at,
      balance_after: row.balance_after,
    };
    entries.push(entry);
    if (key) open.set(key, { entry, n });
  }
  return entries.reverse();
}

/**
 * For a history cut off at a row limit: drops jobs that started before the oldest
 * loaded row, i.e. the oldest entry of each type and total that begins past chunk 1.
 * A later entry of the same job type that begins past chunk 1 is a repeated chunk
 * and stays.
 */
export function dropCutOffJobs(entries: CreditEntry[]): CreditEntry[] {
  const seen = new Set<string>();
  return [...entries]
    .reverse()
    .filter((e) => {
      const match = e.description?.match(CHUNK_RE);
      if (!match) return true;
      const key = `${e.type}|${match[2]}`;
      const first = !seen.has(key);
      seen.add(key);
      return !(first && Number(match[1]) > 1);
    })
    .reverse();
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
