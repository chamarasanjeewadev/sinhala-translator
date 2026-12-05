import { describe, expect, it } from "vitest";
import { config } from "@/middleware";

// Next compiles the matcher as ^pattern$ against the pathname; matched routes get the 10 MB middleware body cap.
const re = new RegExp(`^${config.matcher[0]}$`);

describe("middleware matcher", () => {
  it.each(["/api/payhere/notify", "/api/v1/transcribe", "/api/v1/credits", "/api/mcp", "/.well-known/oauth-protected-resource/api/mcp"])("skips %s", (p) => {
    expect(re.test(p)).toBe(false);
  });

  it.each(["/dashboard", "/api/transcribe/full", "/oauth/consent", "/.well-known/other"])("still matches %s", (p) => {
    expect(re.test(p)).toBe(true);
  });
});
