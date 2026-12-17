import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { exampleBackup } from "./fixtures/workspace-backup";
import {
  parseWorkspaceBackup,
  type WorkspaceBackup,
} from "../src/lib/workspace-backup";
import { initialReview, prepareDocument } from "../src/lib/invoice-issue";
import { invoiceNumber, defaultNumbering } from "../src/lib/invoice-number";
import { renderInvoice } from "../src/lib/invoice-pdf";
import { type DraftInvoice } from "../src/lib/invoices";
import { writeData, readData } from "../src/lib/vault/data";
import { invoicesRead } from "../src/lib/vault/invoices";
import {
  generateRecoveryKey,
  importRecoveryKey,
  encryptWorkspace,
  decryptWorkspace,
} from "../src/lib/vault/crypto";
import {
  lockVault,
  openVault,
  workspaceRequest,
} from "../src/lib/vault/client";
import { dashboardPeriod } from "../src/lib/dashboard";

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
  assert.match(document().notices[0], /§ 3a/);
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
