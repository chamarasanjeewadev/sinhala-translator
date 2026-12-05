import { describe, expect, it } from "vitest";
import { isChristmasSeason } from "../festive";

// Local-time dates (month is 0-based): the season runs 1 Dec through 6 Jan inclusive.
describe("isChristmasSeason", () => {
  it.each([
    [new Date(2026, 11, 1, 0, 0), true],
    [new Date(2026, 11, 25, 12, 0), true],
    [new Date(2027, 0, 6, 23, 59), true],
    [new Date(2026, 10, 30, 23, 59), false],
    [new Date(2027, 0, 7, 0, 0), false],
    [new Date(2026, 6, 15), false],
  ])("%s → %s", (now, expected) => {
    expect(isChristmasSeason(now)).toBe(expected);
  });
});
