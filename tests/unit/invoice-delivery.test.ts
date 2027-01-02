/**
 * @file Manual sends use the local invoice dispatcher. Check the document,
 * linked work, payments and sequence against their pre-send snapshots.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { issuedWorkspace } from "../fixtures/issued-workspace";
import { allocate, receivables } from "../fixtures/receivables";
import { exampleBackup } from "../fixtures/workspace-backup";
import type { DeliveryEdit } from "../../src/lib/invoice-delivery";
import { readData, writeData } from "../../src/lib/vault/data";
import { readWorkspaceBackup, type WorkspaceBackup } from "../../src/lib/workspace-backup";

function mark(data: WorkspaceBackup): DeliveryEdit {
  const invoice = data.invoices[0];
  return {
    action: "delivery",
    invoiceId: invoice.id,
    number: invoice.issued!.number,
    previousId: null,
    sentOn: "2026-12-03",
  };
}

function post(data: WorkspaceBackup, request: unknown) {
  return writeData(data, "/api/invoices", request).backup;
}

function read(data: WorkspaceBackup, query: string) {
  return readData(data, new URL("https://test.invalid/api/invoices?" + query), "en").json();
}

test("manual delivery is independent of issue, due dates, payments and billed time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-20") });
  const old = issuedWorkspace();
  const restored = readWorkspaceBackup(JSON.stringify(old));
  assert.equal(restored.invoiceDeliveries, undefined);
  assert.equal((await read(restored, "status=unrecorded")).count, 1);
  assert.equal((await read(restored, "status=sent")).count, 0);

  for (const data of [restored, allocate(receivables([10000], [11900]), 0, 11900)]) {
    const before = structuredClone(data);
    const saved = post(data, mark(data));
    const { invoiceDeliveries, ...unchanged } = saved;
    assert.deepEqual(unchanged, before);
    assert.deepEqual(data, before);
    assert.equal(invoiceDeliveries!.length, 1);
    assert.equal(invoiceDeliveries![0].recipient, undefined);
    assert.equal((await read(saved, "status=unrecorded")).count, 0);
    assert.equal((await read(saved, "status=issued")).count, 1);
    assert.equal((await read(saved, "status=past")).count, data.ledger ? 0 : 1);
    const [listed] = (await read(saved, "status=sent")).invoices;
    assert.equal(listed.paid, !!data.ledger);
    assert.deepEqual(listed.deliveries, invoiceDeliveries);
    assert.deepEqual((await read(saved, "id=" + listed.id)).invoice.deliveries, invoiceDeliveries);
  }
});

test("a manual send needs the issued number and a date from issue through today in Berlin", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-03T23:00:00Z") });
  const data = issuedWorkspace(["GBP", "EUR"]);
  const input = mark(data);
  const draft = exampleBackup();
  assert.throws(() => post(draft, { ...input, invoiceId: draft.invoices[0].id }), { status: 409 });
  assert.equal((await read(draft, "status=unrecorded")).count, 0);
  for (const patch of [
    { number: data.invoices[1].issued!.number },
    { invoiceId: "unknown" },
    { sentOn: null },
    { sentOn: "2026-12-01" },
    { sentOn: "2026-12-05" },
    { sentOn: "2026-12-32" },
    { recipient: "two\nlines" },
    { recipient: " " },
    { recipient: "x".repeat(255) },
    { recordedAt: "2026-12-11T00:00:00Z" },
  ]) assert.throws(() => post(data, { ...input, ...patch }));
  assert.equal(data.invoiceDeliveries, undefined);
  for (const sentOn of ["2026-12-02", "2026-12-04"])
    assert.equal(post(data, { ...input, sentOn }).invoiceDeliveries![0].sentOn, sentOn);
});

test("replies to manual sends stay private and separate from provider delivery", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-03T23:00:00Z") });
  const data = issuedWorkspace();
  const request = mark(data);
  for (const acknowledgedOn of ["2026-12-02", "2026-12-05", "invalid"])
    assert.throws(() => post(data, { ...request, acknowledgedOn }));
  const sent = post(data, request);
  const acknowledged = post(sent, {
    ...request, previousId: sent.invoiceDeliveries![0].id, acknowledgedOn: "2026-12-04",
  });
  for (const status of ["sent", "acknowledged"])
    assert.equal((await read(acknowledged, "status=" + status)).count, 1);
  for (const status of ["email", "delivered"])
    assert.equal((await read(acknowledged, "status=" + status)).count, 0);
  const edit = { ...request, previousId: acknowledged.invoiceDeliveries![1].id };
  assert.throws(() => post(acknowledged, { ...edit, sentOn: null, acknowledgedOn: "2026-12-04" }));
  const corrected = post(acknowledged, edit);
  assert.equal((await read(corrected, "status=acknowledged")).count, 0);
  assert.equal(readWorkspaceBackup(JSON.stringify(corrected)).invoiceDeliveries![1].acknowledgedOn, "2026-12-04");
});

test("edits and retractions retain history and reject retries even after clearing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-20") });
  const data = issuedWorkspace();
  const first = mark(data);
  const sent = post(data, first);
  const edit = {
    ...first,
    previousId: sent.invoiceDeliveries![0].id,
    sentOn: "2026-12-04",
    recipient: "Studio accounts",
  };
  const corrected = post(sent, edit);
  assert.throws(() => post(corrected, edit), { status: 409 });
  assert.throws(() => post(corrected, { ...edit, recipient: "Stale edit" }), { status: 409 });
  const clear = { ...first, previousId: corrected.invoiceDeliveries![1].id, sentOn: null };
  assert.throws(() => post(corrected, { ...clear, recipient: "Unexpected" }));
  const cleared = post(corrected, clear);
  assert.equal((await read(cleared, "status=sent")).count, 0);
  assert.equal((await read(cleared, "status=unrecorded")).count, 1);
  assert.throws(() => post(cleared, first), { status: 409 });
  assert.throws(() => post(cleared, clear), { status: 409 });
  const again = post(cleared, { ...first, previousId: cleared.invoiceDeliveries![2].id });
  const history = readWorkspaceBackup(JSON.stringify(again)).invoiceDeliveries!;
  assert.deepEqual(history.map((d) => d.sentOn), [first.sentOn, edit.sentOn, null, first.sentOn]);
  assert.equal(history[1].recipient, edit.recipient);
  assert.deepEqual(again.invoices, data.invoices);
});
