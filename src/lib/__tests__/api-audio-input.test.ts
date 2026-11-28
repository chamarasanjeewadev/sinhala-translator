import { describe, expect, it, vi } from "vitest";
import { fetchAudioUrl, MAX_AUDIO_BYTES, readUpload, toBase64 } from "@/lib/api/audio-input";

function mockFetch(res: Response) {
  return vi.fn(async () => res) as unknown as typeof fetch;
}

describe("fetchAudioUrl", () => {
  it("rejects non-https URLs", async () => {
    const f = mockFetch(new Response("x"));
    expect(await fetchAudioUrl("http://example.com/a.ogg", f)).toMatchObject({ status: 400, code: "invalid_url" });
    expect(await fetchAudioUrl("not a url", f)).toMatchObject({ status: 400, code: "invalid_url" });
    expect(f).not.toHaveBeenCalled();
  });

  it("maps non-2xx to url_fetch_failed", async () => {
    const r = await fetchAudioUrl("https://x.test/a.ogg", mockFetch(new Response("no", { status: 404 })));
    expect(r).toMatchObject({ status: 400, code: "url_fetch_failed" });
  });

  it("maps network errors to url_fetch_failed", async () => {
    const f = vi.fn(async () => { throw new TypeError("network"); }) as unknown as typeof fetch;
    expect(await fetchAudioUrl("https://x.test/a.ogg", f)).toMatchObject({ status: 400, code: "url_fetch_failed" });
  });

  it("rejects text/html", async () => {
    const r = await fetchAudioUrl("https://x.test/page", mockFetch(new Response("<html>", { headers: { "content-type": "text/html" } })));
    expect(r).toMatchObject({ status: 400, code: "unsupported_format" });
  });

  it("rejects content-length over the cap", async () => {
    const res = new Response("x", { headers: { "content-type": "audio/ogg", "content-length": String(MAX_AUDIO_BYTES + 1) } });
    expect(await fetchAudioUrl("https://x.test/a.ogg", mockFetch(res))).toMatchObject({ status: 413, code: "file_too_large" });
  });

  it("cancels a streamed body that exceeds the cap without content-length", async () => {
    const cancel = vi.fn();
    const chunk = new Uint8Array(1024 * 1024);
    const body = new ReadableStream<Uint8Array>({
      pull(c) { c.enqueue(chunk); },
      cancel,
    });
    const res = new Response(body, { headers: { "content-type": "audio/ogg" } });
    expect(await fetchAudioUrl("https://x.test/a.ogg", mockFetch(res))).toMatchObject({ status: 413, code: "file_too_large" });
    expect(cancel).toHaveBeenCalled();
  });

  it("normalises audio/ogg; codecs=opus", async () => {
    const res = new Response(new Uint8Array(10), { headers: { "content-type": "Audio/OGG; codecs=opus" } });
    const r = await fetchAudioUrl("https://x.test/a", mockFetch(res));
    expect(r).toMatchObject({ mimeType: "audio/ogg" });
    expect((r as { bytes: Uint8Array }).bytes.length).toBe(10);
  });

  it.each(["https://x.test/v.ogg", "https://x.test/v.opus?sig=1"])("falls back to extension for octet-stream (%s)", async (url) => {
    const res = new Response(new Uint8Array(5), { headers: { "content-type": "application/octet-stream" } });
    expect(await fetchAudioUrl(url, mockFetch(res))).toMatchObject({ mimeType: "audio/ogg" });
  });

  it("does not use the extension when the MIME is a disallowed non-generic type", async () => {
    const res = new Response("<html>", { headers: { "content-type": "text/html" } });
    expect(await fetchAudioUrl("https://x.test/a.ogg", mockFetch(res))).toMatchObject({ status: 400, code: "unsupported_format" });
  });

  it("rejects a redirect to non-https and uses the final URL path", async () => {
    const insecure = new Response(new Uint8Array(4), { headers: { "content-type": "audio/ogg" } });
    Object.defineProperty(insecure, "url", { value: "http://evil.test/a.ogg" });
    expect(await fetchAudioUrl("https://x.test/a.ogg", mockFetch(insecure))).toMatchObject({ status: 400, code: "invalid_url" });

    const redirected = new Response(new Uint8Array(4), { headers: { "content-type": "application/octet-stream" } });
    Object.defineProperty(redirected, "url", { value: "https://cdn.test/media/v.opus" });
    expect(await fetchAudioUrl("https://x.test/short", mockFetch(redirected))).toMatchObject({ mimeType: "audio/ogg" });
  });

  it("rejects an empty body", async () => {
    const res = new Response(new Uint8Array(0), { headers: { "content-type": "audio/ogg" } });
    expect(await fetchAudioUrl("https://x.test/a.ogg", mockFetch(res))).toMatchObject({ status: 400, code: "empty_audio" });
  });
});

describe("readUpload", () => {
  it("uses file.type, stripping params", async () => {
    const r = await readUpload(new File([new Uint8Array(4)], "a.bin", { type: "audio/ogg; codecs=opus" }));
    expect(r).toMatchObject({ mimeType: "audio/ogg" });
  });

  it("falls back to the file extension", async () => {
    expect(await readUpload(new File([new Uint8Array(4)], "note.m4a"))).toMatchObject({ mimeType: "audio/mp4" });
    expect(await readUpload(new File([new Uint8Array(4)], "note.OPUS", { type: "application/octet-stream" }))).toMatchObject({ mimeType: "audio/ogg" });
  });

  it("does not use the extension for a disallowed non-generic type", async () => {
    expect(await readUpload(new File(["x"], "x.mp3", { type: "application/pdf" }))).toMatchObject({ status: 400, code: "unsupported_format" });
  });

  it("rejects unknown formats", async () => {
    expect(await readUpload(new File(["x"], "doc.pdf", { type: "application/pdf" }))).toMatchObject({ status: 400, code: "unsupported_format" });
  });

  it("rejects oversize and empty files", async () => {
    const big = new File([new Uint8Array(MAX_AUDIO_BYTES + 1)], "a.ogg");
    expect(await readUpload(big)).toMatchObject({ status: 413, code: "file_too_large" });
    expect(await readUpload(new File([], "a.ogg"))).toMatchObject({ status: 400, code: "empty_audio" });
  });
});

describe("toBase64", () => {
  it("round-trips, including 14 MB", () => {
    const small = new Uint8Array([0, 1, 2, 250, 255]);
    expect(Uint8Array.from(atob(toBase64(small)), (c) => c.charCodeAt(0))).toEqual(small);
    const big = new Uint8Array(MAX_AUDIO_BYTES).map((_, i) => i % 256);
    expect(Buffer.from(toBase64(big), "base64").equals(Buffer.from(big))).toBe(true);
  });
});
