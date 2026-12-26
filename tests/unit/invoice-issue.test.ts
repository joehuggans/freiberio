/**
 * @file Exercise the transition from draft to frozen document and billed time. Check
 * sequence consumption, snapshot independence and subsequent payment handling.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { exampleBackup } from "../fixtures/workspace-backup";
import {
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../../src/lib/workspace-backup";
import { initialReview, prepareDocument } from "../../src/lib/invoice-issue";
import { invoiceNumber, defaultNumbering } from "../../src/lib/invoice-number";
import { renderInvoice } from "../../src/lib/invoice-pdf";
import { invoiceTotals, type DraftInvoice } from "../../src/lib/invoices";
import { allocate } from "../fixtures/receivables";
import { writeData, readData } from "../../src/lib/vault/data";
import { invoicesRead } from "../../src/lib/vault/invoices";
import {
  generateRecoveryKey,
  importRecoveryKey,
  encryptWorkspace,
  decryptWorkspace,
} from "../../src/lib/vault/crypto";
import {
  lockVault,
  openVault,
  workspaceRequest,
} from "../../src/lib/vault/client";
import { summary } from "../../src/lib/accounting";
import { finance } from "../../src/lib/ledger-validation";
import { dashboardPeriod } from "../../src/lib/dashboard";

function sample() {
  const data = exampleBackup();
  const i = data.invoices[0] as DraftInvoice;
  const profile = data.businessProfile!,
    customer = data.clients[0];
  profile.taxNumber = "123/456/78901";
  const ctx = { profile, customer };
  const review = initialReview(i, profile, "de");
  const document = () => prepareDocument(i, ctx, review);
  const request = () => ({
    action: "issue",
    version: i.version,
    id: i.id,
    review,
    document: document(),
    confirmed: true,
  });
  const issue = () => writeData(data, "/api/invoices", request()).backup;
  return { data, i, profile, customer, review, request, issue, document };
}

test("issue commits one sequence number, party and language snapshots and Billed links together", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2026-12-31T23:05:00Z"),
  });
  const { data, profile, review, issue, request } = sample();
  assert.equal(review.date, "2027-01-01");
  assert.equal(review.due, "2027-01-15");
  profile.numbering = { ...defaultNumbering, next: 48 };
  data.version = 2;
  const saved = issue(),
    invoice = saved.invoices[0],
    doc = invoice.issued!;
  assert.equal(doc.number, "INV-2027-0048");
  assert.equal(invoice.currencyCode, "GBP");
  assert.equal(saved.businessProfile!.numbering!.next, 49);
  assert.equal(saved.entries[0].status, "BILLED");
  assert.equal(data.entries[0].status, "UNBILLED");
  assert.equal(doc.labels.title, "Rechnung");
  saved.businessProfile!.legalName = "Changed";
  saved.clients[0].billingName = "Changed";
  assert.equal(doc.seller.name, "Example freelancer");
  assert.equal(doc.buyer.name, "Example client Ltd");
  for (const action of ["save", "delete", "issue"]) {
    assert.throws(
      () =>
        writeData(saved, "/api/invoices", {
          ...request(),
          action,
          version: invoice.version,
        }),
      /Issued invoices/,
    );
  }
  assert.equal(
    invoicesRead(saved, new URLSearchParams("q=inv-2027&status=issued")).count,
    1,
  );
  assert.equal(
    invoicesRead(saved, new URLSearchParams("status=draft")).count,
    0,
  );
  const url = new URL(
    "https://example.test/api/dashboard?" +
      new URLSearchParams(dashboardPeriod(new Date())),
  );
  assert.equal((await readData(saved, url, "en").json()).draftCount, 0);
  assert.throws(
    () =>
      writeData(saved, "/api/business-profile", {
        section: "billing",
        fields: {
          defaultHourlyRate: "",
          paymentTermsDays: 14,
          currencyCode: "GBP",
          numbering: defaultNumbering,
        },
      }),
    /backwards/,
  );
  assert.equal(
    invoiceNumber(
      { ...defaultNumbering, year: false, prefix: "", next: 12345 },
      "2027-01-01",
    ),
    "12345",
  );
});

test("issue accepts JSON without an optional logo but compares the submitted key order", () => {
  const { data, request } = sample();
  const input = request();
  input.document.seller.logo = undefined;
  const wire = JSON.parse(JSON.stringify(input));
  assert.equal("logo" in wire.document.seller, false);
  assert.ok(writeData(data, "/api/invoices", wire).backup.invoices[0].issued);

  const { number, ...rest } = input.document;
  const reordered = { ...rest, number };
  assert.deepEqual(reordered, input.document);
  assert.throws(
    () => writeData(data, "/api/invoices", { ...input, document: reordered }),
    /invoice details changed/,
  );
});

test("incomplete, stale and altered reviews cannot issue", () => {
  const { data, review, request, i, profile, customer, issue } = sample();
  const before = request();
  assert.throws(() =>
    writeData(data, "/api/invoices", { ...before, confirmed: false }),
  );
  assert.throws(() =>
    writeData(data, "/api/invoices", { ...before, version: 0 }),
  );
  customer.billingName = "Another client";
  assert.throws(() => writeData(data, "/api/invoices", before), /changed/);
  review.from = "2026-12-02";
  assert.throws(issue, /dates/);
  review.from = "2026-12-01";
  review.to = "2026-11-30";
  assert.throws(issue);
  review.to = review.from;
  profile.taxNumber = "";
  assert.throws(issue, /tax number/);
  profile.vatId = "DE123456789";
  customer.city = "";
  assert.throws(issue, /addresses/);
  customer.city = "Berlin";
  i.lines[0].vatRateBasisPoints = null;
  assert.throws(issue, /VAT/);
  assert.equal(data.entries[0].status, "UNBILLED");
  assert.equal(profile.numbering, undefined);
});

test("zero tax wording distinguishes reverse charge, non-domestic services, exemptions and § 19", () => {
  const { document, customer, i, profile, review } = sample();
  const line = i.lines[0];
  i.vatMinor = line.vatAmountMinor = line.vatRateBasisPoints = 0;
  i.totalMinor = i.subtotalMinor;
  line.vatReasonCode = "REVERSE_CHARGE_EU";
  assert.throws(document, /VAT IDs/);
  customer.countryCode = "FR";
  customer.vatId = "FR12345678901";
  profile.vatId = "DE123456789";
  assert.equal(
    document().notices[0],
    "Steuerschuldnerschaft des Leistungsempfängers",
  );
  review.language = "en";
  assert.match(document().notices[0], /Reverse charge/);
  line.vatReasonCode = "OUTSIDE_GERMANY";
  assert.throws(document, /country/);
  customer.countryCode = "GB";
  const exportNotice = document().notices[0];
  assert.match(exportNotice, /§ 3a/);
  for (const savedLabel of [
    "Services taxable outside Germany",
    "This is an export outside of the EU.",
    "This is an export outside of the EU",
  ]) {
    line.vatReasonText = savedLabel;
    assert.equal(document().notices[0], exportNotice);
  }
  line.vatReasonText = "Additional explanation";
  assert.match(document().notices[0], /Additional explanation/);
  line.vatReasonText = "";
  customer.countryCode = "DE";
  line.vatReasonCode = "REVERSE_CHARGE_DOMESTIC";
  assert.match(document().notices[0], /Steuerschuldnerschaft/);
  line.vatReasonCode = "EXEMPT";
  assert.throws(document, /explanation/);
  line.vatReasonText = "Saved basis";
  assert.match(document().notices[0], /§ 4 UStG. Saved basis/);
  line.vatReasonCode = "SMALL_BUSINESS";
  assert.throws(document, /VAT status/);
  profile.vatStatus = "SMALL_BUSINESS";
  assert.match(document().notices[0], /§ 19/);
});

test("2026 review excludes the entire § 4 payment even when the first line is taxable", (t) => {
  const date = "2026-12-10";
  t.mock.timers.enable({ apis: ["Date"], now: new Date(date) });
  for (const mixed of [false, true]) {
    const { i, data, issue, customer, profile } = sample();
    customer.countryCode = "DE";
    i.currencyCode = "EUR";
    const lines = data.invoices[0].lines;
    if (mixed) {
      lines.push({
        ...lines[0], id: "line-2", position: 1, sourceEntries: [], trackedSeconds: null,
        quantity: "1", amountMinor: 6000,
      });
    } else profile.vatStatus = "OTHER_EXEMPT";
    Object.assign(lines.at(-1)!, {
      vatRateBasisPoints: 0, vatAmountMinor: 0, vatReasonCode: "EXEMPT", vatReasonText: "Example basis",
    });
    Object.assign(i, invoiceTotals(lines));
    const issued = issue();
    assert.match(issued.invoices[0].issued!.notices.at(-1)!, /§ 4 UStG/);
    const imported = writeData(issued, "/api/bank", {
      action: "import", expectedIndices: [0],
      rows: [{ account: "EUR", description: "Services", date, currencyCode: "EUR",
        externalId: "sale", amountMinor: i.totalMinor }],
    }).backup;
    const paid = allocate(imported, 0, i.totalMinor!);
    const preview = summary(finance(paid), "", 2026);
    assert.equal(preview.pending.length, 1);
    assert.deepEqual(preview.fields, []);
    assert.throws(() => writeData(paid, "/api/bank", {
      action: "reviewSale", revision: paid.ledger!.revision, id: paid.ledger!.conversions[0].id,
      vatDate: date, confirmed: true, valuations: [],
    }), /Check payment amounts, document links and classifications/);
    assert.equal(paid.ledger!.conversions[0].confirmed, false);
  }
});

test("v2 encrypted restore protects issued records, linked time and counter", async () => {
  const { issue, data } = sample();
  const saved = issue();
  const key = await importRecoveryKey(generateRecoveryKey());
  const envelope = await encryptWorkspace(key, saved, {
    workspaceId: "fixture",
    keyId: crypto.randomUUID(),
    revision: 2,
  });
  const unlocked = await decryptWorkspace(key, envelope);
  assert.deepEqual(unlocked, JSON.parse(JSON.stringify(saved)));
  for (const corrupt of [
    (s: WorkspaceBackup) => (s.entries[0].status = "UNBILLED"),
    (s: WorkspaceBackup) => (s.businessProfile!.numbering!.next = 1),
    (s: WorkspaceBackup) => (s.invoices[0].issued!.number = "INV-2000-9999"),
    (s: WorkspaceBackup) => s.invoices[0].lines[0].unitRateMinor++,
    (s: WorkspaceBackup) =>
      s.invoices.push({
        ...s.invoices[0],
        id: "second",
        lines: s.invoices[0].lines.map((l) => ({
          ...l,
          id: "second-line",
          sourceEntries: [],
          trackedSeconds: null,
        })),
      }),
  ]) {
    const broken = structuredClone(saved);
    corrupt(broken);
    assert.throws(() => parseWorkspaceBackup(broken));
  }
  const real = globalThis.fetch;
  try {
    openVault("fixture", key, envelope, unlocked);
    globalThis.fetch = async () => Response.json({ envelope });
    const result = await workspaceRequest("/api/backups", {
      method: "POST",
      body: JSON.stringify({ backup: data, revision: "2" }),
    });
    assert.equal(result.ok, false);
    assert.match((await result.json()).error, /restore/);
  } finally {
    lockVault(false);
    globalThis.fetch = real;
  }
});

test("restore parses equivalent keys but preserves the line order of an issued invoice", async (t) => {
  const { issue, data } = sample();
  const [i] = data.invoices;
  i.lines.push({
    ...i.lines[0],
    id: "second-line",
    position: 1,
    description: "Second service",
    quantity: "1",
    trackedSeconds: null,
    sourceEntries: [],
    unitRateMinor: 10000,
    amountMinor: 10000,
    vatAmountMinor: 1900,
  });
  i.subtotalMinor += 10000;
  i.vatMinor! += 1900;
  i.totalMinor! += 11900;
  const saved = issue();
  const key = await importRecoveryKey(generateRecoveryKey());
  const envelope = await encryptWorkspace(key, saved, {
    workspaceId: "restore-order",
    keyId: crypto.randomUUID(),
    revision: 1,
  });
  openVault("restore-order", key, envelope, saved);
  t.after(() => lockVault(false));
  let writes = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init?: RequestInit) => {
      assert.equal(path, "/api/vault");
      if (init?.method === "PUT") writes++;
      return Response.json({ envelope });
    },
  );
  const restore = (backup: WorkspaceBackup) =>
    workspaceRequest("/api/backups", {
      method: "POST",
      body: JSON.stringify({ revision: "1", backup }),
    });

  // Both are valid in isolation. Only the unlocked workspace can tell
  // whether the restore changes a previously issued document.
  const changed = structuredClone(saved);
  changed.invoices[0].lines.reverse();
  parseWorkspaceBackup(changed);
  const conflict = await restore(changed);
  assert.equal(conflict.status, 400);
  assert.match(
    (await conflict.json()).error,
    /restore would change issued invoices/,
  );
  assert.equal(writes, 0);

  const copy = structuredClone(saved);
  const { id, ...fields } = copy.invoices[0];
  copy.invoices[0] = { ...fields, id };
  delete copy.invoices[0].issued!.seller.logo;
  assert.equal((await restore(copy)).ok, true);
  assert.equal(writes, 1);
});

test("PDF renders multilingual multipage service descriptions and rejects unsupported glyphs", async () => {
  const { i, document } = sample();
  const fonts = Promise.all(
    ["DejaVuSans", "DejaVuSans-Bold"].map(
      async (n) =>
        new Uint8Array(await readFile("public/fonts/" + n + ".ttf")).buffer,
    ),
  );
  i.lines[0].description = "Grüße Łódź – £ € " + "W".repeat(1950);
  const pdf = await PDFDocument.load(
    await renderInvoice(i, document(), false, fonts),
  );
  assert.ok(pdf.getPageCount() > 1);
  assert.match(pdf.getTitle()!, /Rechnung · INV/);
  i.lines[0].description = "東京";
  await assert.rejects(renderInvoice(i, document(), true, fonts), /character/);
});

test("conflicting issue saves do not publish billed time or consume a number, and retries issue only once", async () => {
  const { data, request } = sample();
  const key = await importRecoveryKey(generateRecoveryKey());
  let envelope = await encryptWorkspace(key, data, {
    workspaceId: "issue-test",
    keyId: crypto.randomUUID(),
    revision: 1,
  });
  const real = globalThis.fetch;
  let writes = 0;
  try {
    openVault("issue-test", key, envelope, data);
    globalThis.fetch = async (path, init) => {
      assert.equal(path, "/api/vault");
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        assert.deepEqual(Object.keys(body).sort(), [
          "envelope",
          "expectedRevision",
        ]);
        assert.equal(body.expectedRevision, 1);
        if (++writes === 1)
          return Response.json({ error: "Conflict" }, { status: 409 });
        envelope = body.envelope;
      }
      return Response.json({ envelope });
    };
    const issue = () =>
      workspaceRequest("/api/invoices", {
        method: "POST",
        body: JSON.stringify(request()),
      });
    assert.equal((await issue()).status, 409);
    const afterFailure = await (await workspaceRequest("/api/backups")).json();
    assert.equal(afterFailure.backup.entries[0].status, "UNBILLED");
    assert.equal(afterFailure.backup.businessProfile.numbering, undefined);
    assert.deepEqual(
      (await Promise.all([issue(), issue()])).map((r) => r.status),
      [200, 409],
    );
    const saved = await decryptWorkspace(key, envelope);
    assert.equal(saved.entries[0].status, "BILLED");
    assert.equal(saved.businessProfile!.numbering!.next, 2);
    assert.equal(writes, 2);
  } finally {
    lockVault(false);
    globalThis.fetch = real;
  }
});

test("GBP payment and fee settle once against an exact EUR credit without changing the invoice", (t) => {
  const date = "2026-12-20";
  t.mock.timers.enable({ apis: ["Date"], now: new Date(date) });
  const issued = sample().issue();
  const data = writeData(issued, "/api/bank", {
    action: "import",
    rows: [
      {
        account: "EUR",
        description: "FX",
        date,
        currencyCode: "EUR",
        externalId: "A",
        amountMinor: 7771,
      },
    ],
    expectedIndices: [0],
  }).backup;
  const bankId = data.transactions![0].id;
  const req = {
    action: "receipt",
    revision: 1,
    invoiceId: data.invoices[0].id,
    bankId,
    date,
    conversionDate: date,
    fee: 500,
    feeCurrency: "GBP",
    rate: "1.17",
    source: "FX",
    valuations: [],
  };
  assert.throws(() => writeData(data, "/api/bank", { ...req, rate: "1.18" }));
  const matched = writeData(data, "/api/bank", req).backup;
  assert.deepEqual(matched.invoices, issued.invoices);
  assert.equal(matched.ledger!.expenses[0].total, 500);
  assert.equal(
    matched.ledger!.payments.find((p) => p.method === "conversion")?.currency,
    "GBP",
  );
  assert.equal(matched.ledger!.matches.length, 1);
  assert.equal(matched.ledger!.allocations.length, 2);
  assert.throws(() => writeData(matched, "/api/bank", { ...req, revision: 2 }));
  const source = {
    account: "GBP",
    description: "Original receipt",
    date,
    currencyCode: "GBP",
    externalId: "A",
    amountMinor: 7142,
  };
  const extra = writeData(matched, "/api/bank", {
    action: "import",
    rows: [source, { ...source, externalId: "B" }],
    expectedIndices: [0, 1],
  }).backup;
  const link = (bankId: string, revision: number) => ({
    action: "classify",
    revision,
    bankId,
    entry: {
      id: crypto.randomUUID(),
      bankId,
      amount: source.amountMinor,
      kind: "transfer",
      reference: "FX",
      conversionId: extra.ledger!.conversions[0].id,
      status: "REGULAR",
      vatMinor: null,
      vatDate: null,
      confirmed: true,
    },
  });
  const documented = writeData(
    extra,
    "/api/bank",
    link(extra.transactions![1].id, 3),
  ).backup;
  assert.equal(documented.ledger!.payments.length, 2);
  assert.throws(() =>
    writeData(documented, "/api/bank", link(extra.transactions![2].id, 4)),
  );
  const undone = writeData(documented, "/api/bank", {
    action: "reverse",
    bankId,
    revision: 4,
  }).backup;
  assert.equal(undone.ledger!.classifications.length, 0);
  assert.deepEqual(undone.invoices, issued.invoices);
  assert.equal(undone.ledger!.expenses.length, 0);
  assert.equal(undone.ledger!.matches.length, 0);
  assert.equal(undone.ledger!.payments.length, 0);
  assert.equal(undone.ledger!.history.length, 1);
});

test("EUR invoice confirmation uses the full issued sale, excludes fee and does not create another credit", (t) => {
  const date = "2026-12-20";
  t.mock.timers.enable({ apis: ["Date"], now: new Date(date) });
  const s = sample();
  s.i.currencyCode = "EUR";
  const issued = s.issue();
  const data = writeData(issued, "/api/bank", {
    action: "import",
    rows: [
      {
        account: "EUR",
        description: "Sale",
        date,
        currencyCode: "EUR",
        externalId: "sale",
        amountMinor: 7042,
      },
    ],
    expectedIndices: [0],
  }).backup;
  const bankId = data.transactions![0].id;
  const req = {
    action: "receipt",
    revision: 1,
    invoiceId: data.invoices[0].id,
    bankId,
    date,
    conversionDate: date,
    fee: 100,
    feeCurrency: "EUR",
    rate: "1",
    source: "Bank",
    valuations: [],
  };
  const paid = writeData(data, "/api/bank", req).backup;
  assert.deepEqual(summary(finance(paid), "").fields, []);
  const confirm = {
    action: "reviewSale",
    revision: 2,
    id: paid.ledger!.conversions[0].id,
    vatDate: date,
    confirmed: true,
    valuations: [],
  };
  assert.throws(() =>
    writeData(paid, "/api/bank", { ...confirm, vatDate: null }),
  );
  const reviewed = writeData(paid, "/api/bank", confirm).backup;
  const report = summary(finance(reviewed), "Q4");
  assert.deepEqual(
    report.fields.filter((f) => f.form === "EÜR").map((f) => f.amount),
    [6002, 1140],
  );
  assert.equal(report.fields.find((f) => f.field === 81)?.amount, 6002);
  assert.equal(reviewed.ledger!.matches[0].bankAmount, 7042);
  assert.equal(reviewed.ledger!.expenses[0].total, 100);
});
