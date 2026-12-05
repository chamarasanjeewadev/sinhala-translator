// Customer support contact details. The WhatsApp number is also our business phone (PayHere asks for one).
export const SUPPORT_EMAIL = "hi@helavoice.lk";

// Postal address shown in the footer (PayHere requires one). Empty = hidden.
export const BUSINESS_ADDRESS: string = "48/14 Wijerama Road, Udahamulla, Nugegoda, Sri Lanka";

export const WHATSAPP_NUMBER_DISPLAY = "+94 77 854 0633";
const WHATSAPP_NUMBER_E164 = "94778540633";

export function whatsappLink(message?: string): string {
  const base = `https://wa.me/${WHATSAPP_NUMBER_E164}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}
