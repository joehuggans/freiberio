/**
 * @file Build and check invoice snapshots for vault/invoices.ts and invoice-pdf.ts.
 * Frozen party details, amounts, labels and notices let a document survive later
 * changes to the workspace. See docs/business-rules.md.
 */

import { z } from "zod";
import { profileOn } from "./profile-history";
import { emptyBusinessProfile } from "./billing-validation";
import { currencyCodes, countryCodes } from "./billing";
import { translator, type Message } from "./i18n";
import { exactTrackedSeconds, lineAmount, type DraftInvoice } from "./invoices";
import {
  calculateVat,
  isDefaultVatReasonText,
  vatRateInput,
  vatReasons,
} from "./vat";
import type { WorkspaceBackup } from "./workspace-backup";

import {
  numberingSchema,
  logoSchema,
  invoiceNumber,
  berlinDay,
  addDays,
  defaultNumbering,
} from "./invoice-number";

export const reviewSchema = z.strictObject({
  language: z.enum(["en", "de"]),
  date: z.iso.date(),
  from: z.iso.date(),
  to: z.iso.date(),
  due: z.iso.date(),
  reductions: z.string().max(500),
});

export type Review = z.infer<typeof reviewSchema>;

const labels = {
  title: "Invoice",
  draft: "Draft",
  seller: "Supplier",
  buyer: "Bill to",
  date: "Issue date",
  due: "Due date",
  service: "Service period",
  description: "Description",
  qty: "Quantity",
  rate: "Unit price",
  vat: "VAT",
  net: "Net",
  total: "Total due",
  subtotal: "Net subtotal",
  hour: "h",
  item: "item",
  payment: "Payment details",
  reference: "Payment reference",
  holder: "Account holder",
  iban: "IBAN",
  bic: "BIC",
  notes: "Notes",
  reductions: "Agreed reductions",
  number: "Invoice number",
  tax: "Tax number",
  vatId: "VAT ID",
  page: "Page",
} as const satisfies Record<string, Message>;
const party = z.strictObject({
  name: z.string().min(1).max(200),
  addressLine1: z.string().min(1).max(200),
  addressLine2: z.string().max(200),
  postalCode: z.string().min(1).max(20),
  city: z.string().min(1).max(100),
  countryCode: z.string().length(2),
  country: z.string().min(1).max(150),
  vatId: z.string().max(50),
});
export const issuedSchema = reviewSchema.extend({
  numbering: numberingSchema,
  number: z.string().min(1).max(40),
  seller: party.extend({
    tradingName: z.string().max(200),
    taxNumber: z.string().max(50),
    email: z.string().max(254),
    phone: z.string().max(50),
    accountHolder: z.string().max(200),
    iban: z.string().max(34),
    bic: z.string().max(11),
    logo: logoSchema.optional(),
    vatStatus: z.enum(["REGULAR", "SMALL_BUSINESS", "OTHER_EXEMPT", "NOT_SET"]),
  }),
  buyer: party,
  labels: z.record(
    z.enum(Object.keys(labels) as (keyof typeof labels)[]),
    z.string().min(1).max(100),
  ),
  notices: z.array(z.string().max(800)).max(500),
});

/**
 * Data captured alongside the invoice lines for later PDF generation and validation.
 */
export type Issued = z.infer<typeof issuedSchema>;
type Profile = NonNullable<WorkspaceBackup["businessProfile"]>;
type Customer = WorkspaceBackup["clients"][number];
export type ReviewContext = {
  finance?: import("./ledger").Finance;
  profile: Profile | null;
  customer: Customer;
};
type DocumentLines = Pick<DraftInvoice, "lines" | "totalMinor"> & {
  currencyCode: string;
};

/**
 * Suggest inclusive service dates from source entries in Berlin time. Leave the dates
 * open for manual work that has no tracked interval.
 */
export function initialReview(
  i: DraftInvoice,
  profile: Profile | null,
  language: Review["language"],
): Review {
  const dates = i.lines
    .flatMap((l) =>
      l.sourceEntries.flatMap((e) => [
        berlinDay(new Date(e.startedAt)),
        // The end instant is exclusive. A timer stopped at midnight belongs to the
        // previous service day.
        berlinDay(
          new Date(Date.parse(e.startedAt) + e.durationSeconds * 1000 - 1),
        ),
      ]),
    )
    .sort();
  const date = berlinDay();
  return {
    date,
    from: dates[0] ?? "",
    to: dates.at(-1) ?? "",
    due: addDays(date, profile?.paymentTermsDays ?? 14),
    language,
    reductions: "",
  };
}

const eu =
  "AT BE BG HR CY CZ DK EE FI FR GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(
    " ",
  );

/**
 * Also called when opening older workspaces. Recompute amounts from the frozen lines
 * and parties, independent of today's rates and profile. Tightening these checks can
 * make an already issued document unreadable.
 */
export function checkDocument(i: DocumentLines, doc: Issued) {
  const { seller: s, buyer: b, date, from, to, due } = doc;
  if (from.startsWith("0000") || from > to || to > date || due < date)
    throw new Error(
      "Check service dates and the due date. Only completed services are supported.",
    );
  if (
    ![s, b].every(
      (p) =>
        p.name.trim() &&
        p.addressLine1.trim() &&
        p.postalCode.trim() &&
        p.city.trim() &&
        countryCodes.includes(p.countryCode),
    ) ||
    s.countryCode !== "DE"
  )
    throw new Error(
      "Complete the legal names and billing addresses in Business profile and Clients.",
    );
  if (!s.taxNumber.trim() && !s.vatId.trim())
    throw new Error("Add your tax number or German VAT ID in Tax details.");
  if (
    s.taxNumber &&
    !/^(?:\d{10,11}|\d{13})$/.test(s.taxNumber.replace(/[\s/-]/g, ""))
  )
    throw new Error(
      "Check the format of your German tax number in Tax details.",
    );
  if (s.vatId && !/^DE\d{9}$/.test(s.vatId))
    throw new Error("Check your German VAT ID in Tax details.");
  if (s.vatStatus === "NOT_SET")
    throw new Error("Choose your VAT status in Tax details.");
  if (
    !i.lines.length ||
    i.totalMinor == null ||
    !currencyCodes.some((c) => c === i.currencyCode)
  )
    throw new Error("Check the currency and set VAT on every invoice line.");
  if (
    doc.notices.length !== i.lines.length ||
    invoiceNumber(doc.numbering, date) !== doc.number
  )
    throw new Error("Check the invoice number and VAT notes.");
  i.lines.forEach((l, index) => {
    const code = l.vatReasonCode;
    if (!l.description.trim())
      throw new Error("Add a description for every line.");
    if (
      l.vatRateBasisPoints === null ||
      ![0, 700, 1900].includes(l.vatRateBasisPoints)
    )
      throw new Error(
        "Choose a supported VAT rate on every line before issuing.",
      );
    const vat = calculateVat(l.amountMinor, {
      vatRate: vatRateInput(l.vatRateBasisPoints),
      vatReason: code ?? "",
      vatReasonText: l.vatReasonText,
    });
    if (
      exactTrackedSeconds(l.quantity, l.sourceEntries) !== l.trackedSeconds ||
      vat.vatAmountMinor !== l.vatAmountMinor ||
      vat.vatReasonCode !== code ||
      lineAmount(l.quantity, l.unitRateMinor, l.trackedSeconds) !==
        l.amountMinor ||
      !!code !== !!doc.notices[index].trim()
    )
      throw new Error("Check the invoice amounts and VAT treatment.");
    if (
      (!code && s.vatStatus !== "REGULAR") ||
      (code === "SMALL_BUSINESS" && s.vatStatus !== "SMALL_BUSINESS") ||
      code === "ZERO_RATED" ||
      code === "OTHER"
    )
      throw new Error(
        "Check the VAT treatment against your VAT status and the supported service types.",
      );
    if (
      code === "REVERSE_CHARGE_EU" &&
      (!s.vatId ||
        !eu.includes(b.countryCode) ||
        !b.vatId.startsWith(b.countryCode === "GR" ? "EL" : b.countryCode) ||
        !/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(b.vatId))
    )
      throw new Error(
        "EU reverse charge requires both VAT IDs and a client in another EU country.",
      );
    if (
      (code === "REVERSE_CHARGE_DOMESTIC" && b.countryCode !== "DE") ||
      (code === "OUTSIDE_GERMANY" &&
        (b.countryCode === "DE" || eu.includes(b.countryCode)))
    )
      throw new Error("Check the selected VAT reason and the client country.");
  });
}

/**
 * Resolve the seller at the selected date and build a document in the review
 * language. Draft previews skip the final issue checks. This function does not
 * consume a number.
 * @throws When required inputs are missing or a final document fails validation.
 */
export function prepareDocument(
  i: DocumentLines,
  { profile: s, customer: b }: ReviewContext,
  review: Review,
  draft = false,
): Issued {
  if (draft && !s) s = { ...emptyBusinessProfile, updatedAt: "" };
  if (!s) throw new Error("Complete your business profile before issuing.");
  if (!draft && !reviewSchema.safeParse(review).success)
    throw new Error("Enter the service period and due date.");
  // The seller on the document comes from the issue date. A scheduled
  // move may already occupy the profile's flat address fields.
  s = profileOn(s, review.date || berlinDay());
  const t = translator(review.language);
  const numbering = s.numbering ?? defaultNumbering;
  if (!draft && numbering.next >= 1_000_000_000)
    throw new Error("The invoice sequence is exhausted.");
  const names = new Intl.DisplayNames([review.language], { type: "region" });
  const address = (p: Profile | Customer, name: string) => ({
    name,
    addressLine1: p.addressLine1,
    addressLine2: p.addressLine2,
    postalCode: p.postalCode,
    city: p.city,
    countryCode: p.countryCode,
    country: countryCodes.includes(p.countryCode)
      ? names.of(p.countryCode)!
      : "",
    vatId: p.vatId.replace(/\s/g, "").toUpperCase(),
  });
  const doc: Issued = {
    ...review,
    numbering,
    number: invoiceNumber(numbering, review.date),
    seller: {
      ...address(s, s.legalName),
      tradingName: s.tradingName,
      email: s.email,
      phone: s.phone,
      taxNumber: s.taxNumber,
      vatStatus: s.vatStatus,
      iban: s.iban,
      bic: s.bic,
      accountHolder: s.accountHolder,
      logo: s.logo,
    },
    buyer: address(b, b.billingName || b.name),
    // Freeze generated wording with the document so a later catalogue
    // update or language switch cannot rewrite the issued PDF labels.
    labels: Object.fromEntries(
      Object.entries(labels).map(([k, v]) => [k, t(v)]),
    ) as Issued["labels"],
    notices: i.lines.map((l) => {
      const reason = vatReasons.find((r) => r.value === l.vatReasonCode);
      if (!reason) return "";
      const extra = isDefaultVatReasonText(reason, l.vatReasonText)
        ? ""
        : l.vatReasonText;
      let note = "";
      switch (reason.value) {
        case "REVERSE_CHARGE_EU":
        case "REVERSE_CHARGE_DOMESTIC":
          note = t(
            "Reverse charge (Steuerschuldnerschaft des Leistungsempfängers)",
          );
          break;
        case "SMALL_BUSINESS":
          note = t("VAT exempt under the small business scheme (§ 19 UStG).");
          break;
        case "OUTSIDE_GERMANY":
          note = t(
            "Place of supply outside Germany (§ 3a(2) UStG). No German VAT applies.",
          );
          break;
        case "EXEMPT":
          note = t("VAT-exempt service under § 4 UStG.");
          break;
      }
      return [note, extra].filter(Boolean).join(" ");
    }),
  };
  if (draft) return doc;
  checkDocument(i, doc);
  return issuedSchema.parse(doc);
}
