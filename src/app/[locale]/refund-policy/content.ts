import type { LegalDoc } from "@/components/legal-page";
import { SUPPORT_EMAIL, WHATSAPP_NUMBER_DISPLAY } from "@/lib/contact";
import { termsContent } from "../terms/content";

// The refund rules live in the Terms ("Credits and payments", section 3); this
// page repeats them verbatim so payment gateways and customers can find them.
const PAYMENTS_SECTION = 2;

const en: LegalDoc = {
  title: "Refund Policy",
  updated: termsContent.en.updated,
  intro: [
    "This page repeats the refund rules in our Terms of Service. The Terms are the full agreement.",
    `If a paid job failed or you think you were charged by mistake, contact us at ${SUPPORT_EMAIL} or on WhatsApp at ${WHATSAPP_NUMBER_DISPLAY} with your account email and what happened.`,
  ],
  sections: [termsContent.en.sections[PAYMENTS_SECTION]],
};

const si: LegalDoc = {
  title: "ආපසු ගෙවීමේ ප්‍රතිපත්තිය",
  updated: termsContent.si.updated,
  intro: [
    "මෙම පිටුවේ ඇත්තේ අපගේ සේවා කොන්දේසිවල ඇති ආපසු ගෙවීමේ නීතියි. සම්පූර්ණ එකඟතාව සේවා කොන්දේසිවල අඩංගු වේ.",
    `ගෙවූ කාර්යයක් අසාර්ථක වූයේ නම් හෝ වැරදීමකින් මුදල් අය වූ බව ඔබ සිතන්නේ නම්, ඔබේ ගිණුමේ ඊමේල් ලිපිනය සහ සිදු වූ දේ සමඟ ${SUPPORT_EMAIL} වෙත හෝ WhatsApp ${WHATSAPP_NUMBER_DISPLAY} හරහා අපට පණිවිඩයක් එවන්න.`,
  ],
  sections: [termsContent.si.sections[PAYMENTS_SECTION]],
};

export const refundContent: Record<string, LegalDoc> = { en, si };
