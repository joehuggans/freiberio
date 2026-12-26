/**
 * @file Controlled EUR invoices and statement credits for allocation, reversal and
 * outstanding-balance tests. All fixture amounts are in cents.
 */

import { issuedWorkspace } from "./issued-workspace";
import { writeData } from "../../src/lib/vault/data";
import { parseWorkspaceBackup } from "../../src/lib/workspace-backup";

/**
 * Construct one issued invoice per net amount with 19% VAT for the 2026 scenarios.
 * Import supplied credits through the local dispatcher.
 */
export function receivables(nets: number[], credits: number[]) {
  const data = issuedWorkspace(nets.map(() => "EUR"));
  for (const [k, i] of data.invoices.entries()) {
    const net = nets[k],
      vat = Math.round(net * 0.19);
    i.subtotalMinor = net;
    i.vatMinor = vat;
    i.totalMinor = net + vat;
    Object.assign(i.lines[0], {
      quantity: "1",
      trackedSeconds: null,
      unitRateMinor: net,
      amountMinor: net,
      vatAmountMinor: vat,
      vatRateBasisPoints: 1900,
      vatReasonCode: null,
      vatReasonText: "",
    });
    i.issued!.notices = [""];
  }
  if (!credits.length) return parseWorkspaceBackup(data);
  return writeData(data, "/api/bank", {
    action: "import",
    rows: credits.map((amountMinor, k) => ({
      amountMinor,
      account: "Studio",
      date: "2026-12-10",
      currencyCode: "EUR",
      description: "Services",
      externalId: String(k),
    })),
    expectedIndices: credits.map((_, k) => k),
  }).backup;
}

/**
 * Apply one credit by zero-based row index. Positional amounts refer to invoices in
 * fixture order. Return the resulting snapshot.
 */
export function allocate(
  data: ReturnType<typeof receivables>,
  row: number,
  ...amounts: number[]
) {
  return writeData(data, "/api/bank", {
    action: "allocate",
    bankId: data.transactions![row].id,
    revision: data.ledger!.revision,
    date: "2026-12-10",
    parts: amounts.map((amount, k) => ({
      invoiceId: data.invoices[k].id,
      amount,
    })),
  }).backup;
}
