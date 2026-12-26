/**
 * @file Create issued invoices for reconciliation tests using fixed document and
 * party details. Callers can vary the invoice currencies.
 */

import { exampleBackup } from "./workspace-backup";
import { initialReview, prepareDocument } from "../../src/lib/invoice-issue";
import { parseWorkspaceBackup } from "../../src/lib/workspace-backup";
import type { DraftInvoice } from "../../src/lib/invoices";

/**
 * Stable fictional 2026 snapshots so the tests never depend on today's issue date.
 */
export function issuedWorkspace(currencies: ("EUR" | "GBP")[] = ["GBP"]) {
  const b = exampleBackup();
  const profile = b.businessProfile!;
  profile.taxNumber = "123/456/78901";
  b.version = 2;
  b.entries[0].status = "BILLED";
  b.invoices = currencies.map((currencyCode, index) => {
    const i = structuredClone(b.invoices[0]);
    const line = i.lines[0];
    if (index) {
      i.id += "-" + index;
      line.id += "-" + index;
      line.sourceEntries = [];
      line.trackedSeconds = null;
      line.quantity = "1";
    }
    i.currencyCode = currencyCode;
    i.totalMinor = i.subtotalMinor = 100000;
    i.vatMinor = 0;
    line.unitRateMinor = index ? 100000 : 99972;
    line.amountMinor = 100000;
    line.vatRateBasisPoints = line.vatAmountMinor = 0;
    line.vatReasonCode = "OUTSIDE_GERMANY";
    const review = {
      ...initialReview(i as DraftInvoice, profile, "en"),
      date: "2026-12-02",
      from: "2026-12-01",
      to: "2026-12-01",
      due: "2026-12-16",
    };
    i.issued = prepareDocument(i, { profile, customer: b.clients[0] }, review);
    profile.numbering = {
      ...i.issued.numbering,
      next: i.issued.numbering.next + 1,
    };
    return i;
  });
  return parseWorkspaceBackup(JSON.parse(JSON.stringify(b)));
}
