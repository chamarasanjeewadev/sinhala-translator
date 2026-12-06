import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasSnapshotSource, registerSnapshotSource, saveSnapshot, sweepSnapshots, takeSnapshot } from "../tool-snapshot";

// The IndexedDB half is covered by the scan and translator e2e specs; these cover the localStorage logic.
function stubBrowser(path = "/sinhala-text-to-speech", overrides: Partial<Storage> = {}) {
  const map = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
    ...overrides,
  });
  vi.stubGlobal("location", { pathname: path });
  return map;
}

describe("tool snapshot", () => {
  let unregister: (() => void) | undefined;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-06T10:00:00Z"));
  });
  afterEach(() => {
    unregister?.();
    unregister = undefined;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("restores what was saved, once", async () => {
    const store = stubBrowser();
    unregister = registerSnapshotSource("tts", () => ({ data: { text: "ආයුබෝවන්", voice: "Kore" } }));
    await saveSnapshot();
    expect(store.size).toBe(1);

    const first = await takeSnapshot<{ text: string }>("tts");
    expect(first?.data).toEqual({ text: "ආයුබෝවන්", voice: "Kore" });
    expect(first?.filesLost).toBe(false);
    expect(store.size).toBe(0);
    expect(await takeSnapshot("tts")).toBeNull(); // StrictMode's second read gets nothing
  });

  it("saves nothing when the tool has nothing worth keeping or nothing is registered", async () => {
    const store = stubBrowser();
    await saveSnapshot();
    unregister = registerSnapshotSource("tts", () => null);
    await saveSnapshot();
    expect(store.size).toBe(0);
  });

  it("drops a snapshot older than 24 hours", async () => {
    const store = stubBrowser();
    unregister = registerSnapshotSource("tts", () => ({ data: { text: "x" } }));
    await saveSnapshot();
    vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1000);
    expect(await takeSnapshot("tts")).toBeNull();
    expect(store.size).toBe(0);
  });

  it("keeps work for the page it came from when read on another page", async () => {
    const store = stubBrowser("/sinhala-text-to-speech");
    unregister = registerSnapshotSource("tts", () => ({ data: { text: "x" } }));
    await saveSnapshot();
    vi.stubGlobal("location", { pathname: "/si/sinhala-text-to-speech" });
    expect(await takeSnapshot("tts")).toBeNull();
    expect(store.size).toBe(1);
    vi.stubGlobal("location", { pathname: "/sinhala-text-to-speech" });
    expect((await takeSnapshot<{ text: string }>("tts"))?.data.text).toBe("x");
  });

  it("keeps the text but reports lost files when they are over the 25 MB cap", async () => {
    stubBrowser("/sinhala-scan-to-text");
    unregister = registerSnapshotSource("scan", () => ({ data: { pages: 3 }, files: ["big"], filesBytes: 26 * 1024 * 1024 }));
    await saveSnapshot();
    const snap = await takeSnapshot<{ pages: number }>("scan");
    expect(snap?.data).toEqual({ pages: 3 });
    expect(snap?.files).toBeUndefined();
    expect(snap?.filesLost).toBe(true);
  });

  it("never throws when storage is blocked or corrupt", async () => {
    stubBrowser("/x", {
      setItem: () => {
        throw new Error("full");
      },
      getItem: () => "{not json",
    });
    unregister = registerSnapshotSource("tts", () => ({ data: { text: "x" } }));
    await expect(saveSnapshot()).resolves.toBeUndefined();
    await expect(takeSnapshot("tts")).resolves.toBeNull();
  });

  it("keeps the text even when the files can't be stored (no IndexedDB here)", async () => {
    const store = stubBrowser("/sinhala-scan-to-text");
    unregister = registerSnapshotSource("scan", () => ({ data: { pages: 1 }, files: [{ base64: "abc" }], filesBytes: 3 }));
    await saveSnapshot();
    expect(store.size).toBe(1); // written before the file attempt
    const snap = await takeSnapshot<{ pages: number }>("scan");
    expect(snap?.data).toEqual({ pages: 1 });
    expect(snap?.filesLost).toBe(true);
  });

  it("ignores and removes a snapshot whose shape was tampered with", async () => {
    const store = stubBrowser("/x");
    store.set("hv-return:tts", JSON.stringify({ path: "/x", savedAt: Date.now(), data: null, files: "none" }));
    await expect(takeSnapshot("tts")).resolves.toBeNull();
    expect(store.size).toBe(0);
    store.set("hv-return:tts", "null");
    await expect(takeSnapshot("tts")).resolves.toBeNull();
    expect(store.size).toBe(0);
  });

  it("sweeps abandoned snapshots and leaves live and unrelated keys alone", () => {
    const store = stubBrowser("/x");
    const now = Date.now();
    const snap = (savedAt: number) => JSON.stringify({ path: "/x", savedAt, data: {}, files: "none" });
    store.set("hv-return:old", snap(now - 25 * 60 * 60 * 1000));
    store.set("hv-return:future", snap(now + 10 * 60 * 1000));
    store.set("hv-return:junk", "{nope");
    store.set("hv-return:fresh", snap(now - 60 * 1000));
    store.set("hv-singlish-tool-text", "keep me");
    sweepSnapshots();
    expect([...store.keys()].sort()).toEqual(["hv-return:fresh", "hv-singlish-tool-text"]);
  });

  it("a stale unregister does not remove a newer registration", () => {
    const stale = registerSnapshotSource("tts", () => null);
    unregister = registerSnapshotSource("tts", () => null);
    stale();
    expect(hasSnapshotSource()).toBe(true);
  });
});
