// The flag-on server that playwright.config.ts starts for payhere-on.e2e.ts. The merchant
// is made up: PayHere is never called, and the spec signs its own notifies with this secret.
export const PAYHERE_E2E = {
  url: "http://localhost:3112",
  merchantId: "1000001",
  secret: "e2e-fake-payhere-secret",
};
