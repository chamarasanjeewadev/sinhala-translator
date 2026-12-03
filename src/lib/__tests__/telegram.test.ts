import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyOwner } from "../telegram";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("notifyOwner", () => {
  it("does nothing when the bot isn't configured", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    await notifyOwner("hi");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts plain text to the configured chat", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "123:abc");
    vi.stubEnv("TELEGRAM_CHAT_ID", "42");
    await notifyOwner("<b>paid</b>");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.telegram.org/bot123:abc/sendMessage");
    expect(JSON.parse(init.body)).toMatchObject({ chat_id: "42", text: "<b>paid</b>" });
    expect(JSON.parse(init.body).parse_mode).toBeUndefined();
  });

  it("never throws when Telegram is down", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "t");
    vi.stubEnv("TELEGRAM_CHAT_ID", "1");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyOwner("x")).resolves.toBeUndefined();
  });
});
