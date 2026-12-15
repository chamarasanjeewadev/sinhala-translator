import { describe, expect, it } from "vitest";
import { refundContent } from "@/app/[locale]/refund-policy/content";
import { termsContent } from "@/app/[locale]/terms/content";

// The refund page picks the Terms' payments section by index; fail loudly if
// the Terms are reordered so the page would show the wrong section.
describe("refund policy page", () => {
  it("repeats the Terms' refund wording in English", () => {
    const [section] = refundContent.en.sections;
    expect(section.heading).toBe("Credits and payments");
    expect(section.body.join(" ")).toContain("non-refundable");
    expect(section).toBe(termsContent.en.sections[2]);
  });

  it("repeats the Terms' refund wording in Sinhala", () => {
    const [section] = refundContent.si.sections;
    expect(section.heading).toBe("ක්‍රෙඩිට් සහ ගෙවීම්");
    expect(section.body.join(" ")).toContain("ආපසු ගෙවනු නොලැබේ");
    expect(section).toBe(termsContent.si.sections[2]);
  });
});
