import { describe, expect, it } from "vitest";
import { exportErrorKind } from "../video-support";

const named = (name: string, message: string) => Object.assign(new Error(message), { name });

describe("exportErrorKind", () => {
  it("treats Chrome's unreadable-file stream error as unreadable", () => {
    expect(exportErrorKind(new TypeError("network error"))).toBe("unreadable");
    expect(exportErrorKind(named("NotReadableError", "The requested file could not be read"))).toBe("unreadable");
  });
  it("treats a WebCodecs EncodingError as undecodable", () => {
    expect(exportErrorKind(named("EncodingError", "Decoding error."))).toBe("decode");
  });
  it("leaves other errors to the generic message", () => {
    expect(exportErrorKind(new TypeError("Failed to fetch"))).toBeNull();
    expect(exportErrorKind(new Error("Video has no video track"))).toBeNull();
    expect(exportErrorKind("network error")).toBeNull();
  });
});
