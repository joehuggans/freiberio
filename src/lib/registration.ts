/**
 * @file Shared audience wording and declaration for registration. The email link
 * proves mailbox control before a new account is created. See docs/authentication.md.
 */

export const supportedAudience = "Freiberio is only for Freiberufler in Germany who use EÜR to calculate their profit. Commercial activities (Gewerbe) and corporations are not supported.";
export const audienceDescription = "Free time tracking and invoicing exclusively for Freiberufler in Germany who use EÜR. Manage clients, expenses and VAT, and export invoices as PDFs.";
export const registrationConfirmation = "I confirm that I work as a Freiberufler in Germany and use EÜR for this activity.";
export const confirmationRequired = "Confirm that you work as a Freiberufler in Germany and use EÜR.";

/**
 * A named link request is registration. A nameless request can recover an existing
 * account only, even when registration is open.
 */
export function confirmedRegistration(name: unknown, metadata: unknown) {
  return typeof name === "string" && name.trim().length > 0 && name.length <= 120 &&
    typeof metadata === "object" && metadata !== null &&
    Object.hasOwn(metadata, "freiberuflerEuer") &&
    "freiberuflerEuer" in metadata && metadata.freiberuflerEuer === true;
}
