import { describe, it, expect } from "vitest";
import {
  dropCutOffJobs,
  formatColomboTime,
  groupCreditHistory,
  type CreditTransaction,
} from "../credit-history";

let seq = 0;
/** Rows are given oldest first here for readability; the page passes newest first. */
function ledger(...rows: [type: string, amount: number, description: string | null][]): CreditTransaction[] {
  return rows
    .map(([type, amount, description]) => {
      seq += 1;
      return {
        id: `t${seq}`,
        type,
        amount,
        description,
        balance_after: 100 - seq,
        created_at: new Date(Date.UTC(2026, 11, 5, 2, seq)).toISOString(),
      };
    })
    .reverse();
}

describe("groupCreditHistory", () => {
  it("joins the chunks of one job into one entry", () => {
    const rows = ledger(
      ["subtitles", -4, "Subtitles chunk 1/2"],
      ["subtitles", -2, "Subtitles chunk 2/2"]
    );
    const [entry, ...rest] = groupCreditHistory(rows);
    expect(rest).toHaveLength(0);
    expect(entry).toMatchObject({ amount: -6, parts: 2, id: rows[1].id, created_at: rows[1].created_at });
    expect(entry.balance_after).toBe(rows[0].balance_after);
  });

  it("keeps two runs of the same job apart (the double charge)", () => {
    const entries = groupCreditHistory(
      ledger(
        ["subtitles", -4, "Subtitles chunk 1/2"],
        ["subtitles", -2, "Subtitles chunk 2/2"],
        ["subtitles", -4, "Subtitles chunk 1/2"],
        ["subtitles", -2, "Subtitles chunk 2/2"]
      )
    );
    expect(entries.map((e) => [e.amount, e.parts])).toEqual([[-6, 2], [-6, 2]]);
  });

  it("keeps one job whole when other rows land between its chunks", () => {
    const entries = groupCreditHistory(
      ledger(
        ["subtitles", -4, "Subtitles chunk 1/3"],
        ["purchase", 100, "Stripe purchase"],
        ["subtitles", -4, "Subtitles chunk 2/3"],
        ["usage", -2, "Transcription chunk 1/2"],
        ["subtitles", -2, "Subtitles chunk 3/3"],
        ["usage", -1, "Transcription chunk 2/2"]
      )
    );
    expect(entries.map((e) => [e.type, e.amount, e.parts])).toEqual([
      ["usage", -3, 2],
      ["purchase", 100, 1],
      ["subtitles", -10, 3],
    ]);
  });

  it("does not merge a repeated chunk", () => {
    const entries = groupCreditHistory(
      ledger(
        ["subtitles", -4, "Subtitles chunk 1/2"],
        ["subtitles", -2, "Subtitles chunk 2/2"],
        ["subtitles", -2, "Subtitles chunk 2/2"]
      )
    );
    expect(entries.map((e) => e.amount)).toEqual([-2, -6]);
  });

  it("does not merge chunks of different types or totals", () => {
    const entries = groupCreditHistory(
      ledger(
        ["transcription", -1, "Transcription chunk 1/3"],
        ["subtitles", -2, "Subtitles chunk 2/3"],
        ["transcription", -1, "Transcription chunk 1/2"],
        ["transcription", -1, "Transcription chunk 2/3"]
      )
    );
    // The last row is the 1/3 job's next chunk, so only it joins (across the others).
    expect(entries.map((e) => [e.description, e.parts])).toEqual([
      ["Transcription chunk 1/2", 1],
      ["Subtitles chunk 2/3", 1],
      ["Transcription chunk 1/3", 2],
    ]);
  });

  it("keeps an unfinished job and plain rows as their own entries", () => {
    const entries = groupCreditHistory(
      ledger(
        ["signup_bonus", 10, "Welcome bonus credits"],
        ["transcription", -1, "Transcription chunk 1/3"],
        ["purchase", 60, "Purchased 60 credits"],
        ["text_to_speech", -2, null]
      )
    );
    expect(entries.map((e) => [e.type, e.parts])).toEqual([
      ["text_to_speech", 1],
      ["purchase", 1],
      ["transcription", 1],
      ["signup_bonus", 1],
    ]);
  });

  it("returns nothing for an empty ledger", () => {
    expect(groupCreditHistory([])).toEqual([]);
  });
});

describe("dropCutOffJobs", () => {
  it("drops every job that started before the cut, keeps repeats and whole jobs", () => {
    const entries = dropCutOffJobs(
      groupCreditHistory(
        ledger(
          ["subtitles", -4, "Subtitles chunk 3/5"],
          ["transcription", -1, "Transcription chunk 2/3"],
          ["subtitles", -2, "Subtitles chunk 4/5"],
          ["purchase", 60, "Purchased 60 credits"],
          ["subtitles", -2, "Subtitles chunk 4/5"],
          ["transcription", -1, "Transcription chunk 1/2"]
        )
      )
    );
    expect(entries.map((e) => [e.description, e.parts])).toEqual([
      ["Transcription chunk 1/2", 1],
      ["Subtitles chunk 4/5", 1],
      ["Purchased 60 credits", 1],
    ]);
  });
});

describe("formatColomboTime", () => {
  it("prints Sri Lanka time (UTC+5:30)", () => {
    expect(formatColomboTime("2026-12-05T02:46:00Z")).toBe("2026-12-05 08:16");
  });

  it("reads Postgres microsecond timestamps", () => {
    expect(formatColomboTime("2026-12-05T02:46:59.123456+00:00")).toBe("2026-12-05 08:16");
  });

  it("rolls over midnight", () => {
    expect(formatColomboTime("2026-12-31T19:00:00.000+00:00")).toBe("2027-01-01 00:30");
  });
});
