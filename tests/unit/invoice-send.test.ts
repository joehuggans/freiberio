/**
 * @file Follow confirmed email attempts through an encrypted workspace, lost
 * acknowledgements and recovery. No provider or network access.
 */

import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  deliveryState, historyRequestSchema, mailRequestSchema, mergeEvents, preservesAttempt,
  type DeliveryEvent, type MailRequest,
} from "../../src/lib/invoice-send";
import { parseWorkspaceBackup } from "../../src/lib/workspace-backup";
import { lockVault, openVault, refreshDeliveries, sendInvoiceEmail, workspaceRequest } from "../../src/lib/vault/client";
import { decryptWorkspace, encryptWorkspace, generateRecoveryKey, importRecoveryKey } from "../../src/lib/vault/crypto";
import { invoicesRead, invoicesWrite } from "../../src/lib/vault/invoices";
import { inspect, sealFile } from "../../src/lib/vault/receipts";
import { issuedWorkspace } from "../fixtures/issued-workspace";

/** Hold the original outside the encrypted snapshot, as the real vault does. */
async function setup(t: TestContext) {
  const data = issuedWorkspace();
  const { id: invoiceId, issued } = data.invoices[0];
  const number = issued!.number;
  const key = await importRecoveryKey(generateRecoveryKey());
  const meta = { workspaceId: "test-mail", keyId: crypto.randomUUID(), revision: 1 };
  const objectId = crypto.randomUUID();
  const original = new TextEncoder().encode("%PDF-1.6 fictional original\n");
  const { body, ...fields } = await sealFile(key, meta, objectId, original);
  const file = {
    ...await inspect(number + ".pdf", original), ...fields, id: crypto.randomUUID(), objectId,
  };
  data.invoicePdfs = [{ invoiceId, number, file }];
  let envelope = await encryptWorkspace(key, data, meta);
  const saved = () => decryptWorkspace(key, envelope);
  const reopen = async () => openVault(meta.workspaceId, key, envelope, await saved());
  await reopen();
  t.after(() => lockVault(false));
  const draft = { recipient: "buyer@example.test", subject: "My subject", message: "Private words" };
  const send = {
    action: "send" as const, confirmed: true as const, previousId: null,
    invoiceId, number, draft, digest: file.digest, sender: { address: "billing@example.test", local: false },
  };
  const check = (id: string) => sendInvoiceEmail({ action: "check", invoiceId, number, id });
  const requests: MailRequest[] = [];
  const history: { ids: string[][]; updates: unknown[] } = { ids: [], updates: [] };
  const faults = { response: false, saveRevision: 0, lock: false, missing: false, unsent: false };
  t.mock.method(globalThis, "fetch", async (path: string, init?: RequestInit) => {
    if (path === "/api/vault/objects?id=" + objectId) {
      if (faults.missing) return new Response(null, { status: 404 });
      return new Response(body.slice());
    }
    if (path === "/api/invoice-mail") {
      const request = mailRequestSchema.or(historyRequestSchema).parse(JSON.parse(String(init?.body)));
      assert.equal(init?.redirect, "error");
      if (request.action === "history") {
        assert.equal(request.workspaceId, meta.workspaceId);
        assert.equal(init?.referrerPolicy, "no-referrer");
        history.ids.push(request.ids);
        if (faults.lock) lockVault(false);
        return Response.json({ updates: history.updates });
      }
      const pending = (await saved()).invoiceEmails!.at(-1)!;
      assert.equal(pending.id, request.id);
      assert.equal(pending.result.state, "pending");
      requests.push(request);
      if (request.action === "send") {
        assert.deepEqual(Buffer.from(request.pdf, "base64url"), Buffer.from(original));
        assert.equal(request.message, draft.message);
      }
      if (faults.response) throw new Error("Lost response");
      const result = faults.unsent ? { state: "unsent" } : {
        state: "accepted", messageId: "mail-" + request.id, local: false,
        acceptedAt: new Date().toISOString(),
      };
      return Response.json({ id: request.id, result });
    }
    assert.equal(path, "/api/vault");
    if (init?.method === "PUT") {
      const input = JSON.parse(String(init.body));
      assert.doesNotMatch(String(init.body), /buyer@example|Private words|My subject|\.pdf/);
      assert.equal(input.expectedRevision, envelope.revision);
      if (input.envelope.revision === faults.saveRevision)
        return Response.json({ error: "Conflict" }, { status: 409 });
      envelope = input.envelope;
      if (input.invoiceMail) {
        assert.deepEqual(input.invoiceMail, { id: (await saved()).invoiceEmails!.at(-1)!.id, objectId });
        if (faults.lock) lockVault(false);
      }
    }
    return Response.json({ envelope });
  });
  return { data, send, check, requests, saved, reopen, faults, history, revision: () => envelope.revision };
}

const delayed = { kind: "delayed", at: "2026-12-10T12:15:00.000Z" } as const;
const delivered = { kind: "delivered", at: "2026-12-10T12:22:30.000Z" } as const;
const bounced = { kind: "bounced", at: "2026-12-10T13:05:00.000Z" } as const;

test("delivery evidence is idempotent and terminal results outrank delays in every order", () => {
  const state = (events: DeliveryEvent[]) => deliveryState({
    state: "accepted", local: false, acceptedAt: delayed.at, messageId: "test",
    events: mergeEvents([delayed], events),
  });
  assert.deepEqual(mergeEvents([bounced, delayed], [delivered, delayed]), [delayed, delivered, bounced]);
  assert.equal(state([]), "delayed");
  assert.equal(state([delivered, { ...delayed, at: bounced.at }]), "delivered");
  assert.equal(state([bounced, delivered]), "bounced");
  assert.equal(state([delivered, { ...bounced, at: delivered.at }]), "bounced");
  assert.equal(state([delivered, { ...bounced, at: delayed.at }]), "delivered");
});

test("refresh checks older attempts by opaque IDs and cannot roll back a successful resend", async (t) => {
  const { send, saved, history, revision, requests, faults, reopen } = await setup(t);
  await sendInvoiceEmail(send);
  const first = (await saved()).invoiceEmails![0];
  await sendInvoiceEmail({ ...send, previousId: first.id });
  const before = await saved();
  const second = before.invoiceEmails![1];
  const update = (id: string, ...events: DeliveryEvent[]) => ({ id, messageId: "mail-" + id, events });
  faults.missing = true;
  assert.equal(await refreshDeliveries("other"), false);
  assert.equal(history.ids.length, 0);
  history.updates = [update(second.id, delivered)];
  assert.equal(await refreshDeliveries(send.number), true);
  assert.deepEqual(history.ids, [[first.id, second.id]]);
  const prior = await saved();
  history.updates = [update(first.id, bounced), update(second.id, delayed)];
  await reopen();
  assert.equal(await refreshDeliveries(), true);
  const data = await saved();
  const [a, b] = data.invoiceEmails!;
  assert.ok(preservesAttempt(first, a) && preservesAttempt(prior.invoiceEmails![1], b));
  assert.ok(!preservesAttempt(b, prior.invoiceEmails![1]));
  assert.equal(a.result.state, "accepted");
  assert.equal(b.result.state, "accepted");
  assert.deepEqual(a.result.events, [bounced]);
  assert.deepEqual(b.result.events, [delayed, delivered]);
  const count = (status: string) => invoicesRead(data, new URLSearchParams({ status })).count;
  assert.equal(count("delivered"), 1);
  for (const status of ["delayed", "bounced", "sent", "acknowledged"]) assert.equal(count(status), 0);
  const rev = revision();
  assert.equal(await refreshDeliveries(), false);
  history.updates = [];
  assert.equal(await refreshDeliveries(), false);
  assert.equal(revision(), rev);
  assert.equal(requests.length, 2);

  const restore = await workspaceRequest("/api/backups", {
    method: "POST", body: JSON.stringify({ revision: String(rev), backup: prior }),
  });
  assert.match((await restore.json()).error, /invoice send records/);
  for (const entry of [
    update(crypto.randomUUID(), bounced), { ...update(second.id, bounced), messageId: "mail-" + first.id },
    update(second.id, delivered, delayed), update(second.id, delayed, delayed),
    { ...update(second.id, delivered), recipient: first.recipient },
  ]) {
    history.updates = [entry];
    await assert.rejects(refreshDeliveries(), /refresh delivery history/);
  }
  history.updates = [update(second.id, bounced)];
  faults.saveRevision = rev + 1;
  await assert.rejects(refreshDeliveries(), { status: 409 });
  faults.saveRevision = 0;
  faults.lock = true;
  await assert.rejects(refreshDeliveries(), { status: 423 });
  assert.deepEqual(await saved(), data);
});

test("only an accepted external attempt can have a dated reply with a reversible private history", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-10T23:15:00Z") });
  const { send, saved, requests } = await setup(t);
  await sendInvoiceEmail({ ...send, requestedReply: true });
  const data = await saved();
  const attempt = data.invoiceEmails![0];
  assert.equal(attempt.requestedReply, true);
  assert.ok(!("requestedReply" in requests[0]));
  const initial = structuredClone(attempt);
  const input = {
    action: "acknowledge", attemptId: attempt.id, previousId: null,
    number: attempt.number, invoiceId: attempt.invoiceId, receivedOn: "2026-12-11",
  };
  for (const patch of [
    { receivedOn: "2026-12-10" }, { receivedOn: "2026-12-12" }, { receivedOn: null },
    { number: "different" }, { attemptId: crypto.randomUUID() }, { invoiceId: "other" },
  ]) assert.throws(() => invoicesWrite(data, { ...input, ...patch }));
  invoicesWrite(data, input);
  const count = () => invoicesRead(data, new URLSearchParams({ status: "acknowledged" })).count;
  assert.equal(count(), 1);
  assert.equal(deliveryState(attempt.result), undefined);
  const first = structuredClone(attempt);
  const edit = { ...input, previousId: attempt.replies![0].id };
  assert.throws(() => invoicesWrite(data, input), { status: 409 });
  assert.throws(() => invoicesWrite(data, edit));
  t.mock.timers.tick(86_400_000);
  invoicesWrite(data, { ...edit, receivedOn: "2026-12-12" });
  invoicesWrite(data, { ...edit, previousId: attempt.replies![1].id, receivedOn: null });
  assert.equal(count(), 0);
  assert.deepEqual(attempt.replies!.map((item) => item.receivedOn), ["2026-12-11", "2026-12-12", null]);
  assert.throws(() => invoicesWrite(data, input), { status: 409 });
  assert.deepEqual(parseWorkspaceBackup(data), data);
  assert.ok(preservesAttempt(initial, attempt) && preservesAttempt(first, attempt));
  assert.ok(!preservesAttempt(attempt, first));
  assert.equal(attempt.result.state, "accepted");
  for (const patch of [
    { result: { state: "pending" } }, { result: { state: "unsent" } },
    { result: { ...attempt.result, local: true }, sender: { ...attempt.sender, local: true } },
    { replies: attempt.replies!.slice(1) }, { replies: [attempt.replies![0], attempt.replies![0]] },
    { replies: [{ ...attempt.replies![0], receivedOn: "2026-12-12" }] },
    { result: { ...attempt.result, events: [bounced, delayed] } },
    { result: { ...attempt.result, events: [delivered, delivered] } },
  ]) assert.throws(() => parseWorkspaceBackup({ ...data, invoiceEmails: [{ ...attempt, ...patch }] }));
});

for (const failure of ["response", "final save"]) {
  test("lost " + failure + " recovers by ID without another submission or number", async (t) => {
    const { data, send, check, saved, reopen, requests, faults } = await setup(t);
    faults.response = failure === "response";
    faults.saveRevision = failure === "final save" ? 3 : 0;
    await sendInvoiceEmail(send);
    const pending = (await saved()).invoiceEmails![0];
    assert.equal(pending.result.state, "pending");
    await reopen();
    await assert.rejects(sendInvoiceEmail(send));
    await assert.rejects(sendInvoiceEmail({ ...send, previousId: pending.id }));
    faults.response = false;
    faults.saveRevision = 0;
    faults.missing = true;
    await check(pending.id);
    assert.deepEqual(requests.map((item) => item.action), ["send", "check"]);
    assert.equal(requests[0].id, requests[1].id);
    const { invoiceEmails, ...unchanged } = await saved();
    assert.deepEqual(unchanged, data);
    assert.equal(invoiceEmails![0].result.state, "accepted");
    await assert.rejects(check(pending.id));
    await assert.rejects(sendInvoiceEmail(send));
    faults.missing = false;
    await sendInvoiceEmail({ ...send, previousId: pending.id });
    assert.notEqual(requests[2].id, requests[0].id);
    const result = await saved();
    assert.equal(result.invoiceEmails!.length, 2);
    assert.deepEqual(result.invoices, data.invoices);
    assert.equal(result.invoiceDeliveries, undefined);
  });
}

test("wrong original, refusal, failed reservation and locking cannot release a PDF", async (t) => {
  const { send, saved, requests, faults } = await setup(t);
  await assert.rejects(sendInvoiceEmail({ ...send, digest: "x".repeat(43) }));
  await assert.rejects(sendInvoiceEmail({ ...send, confirmed: false } as unknown as typeof send));
  faults.missing = true;
  await assert.rejects(sendInvoiceEmail(send));
  faults.missing = false;
  faults.saveRevision = 2;
  await assert.rejects(sendInvoiceEmail(send));
  assert.equal((await saved()).invoiceEmails, undefined);
  faults.saveRevision = 0;
  faults.lock = true;
  await assert.rejects(sendInvoiceEmail(send), { status: 423 });
  assert.equal((await saved()).invoiceEmails![0].result.state, "pending");
  assert.equal(requests.length, 0);
});

test("a refused resend preserves the accepted status and both backup records", async (t) => {
  const { send, saved, faults } = await setup(t);
  await sendInvoiceEmail(send);
  const first = (await saved()).invoiceEmails![0];
  faults.unsent = true;
  await sendInvoiceEmail({ ...send, previousId: first.id });
  const data = await saved();
  const second = data.invoiceEmails![1];
  assert.equal(second.result.state, "unsent");
  const count = (status: string) => invoicesRead(data, new URLSearchParams({ status })).count;
  assert.equal(count("email"), 1);
  assert.equal(count("unrecorded"), 0);
  assert.equal(count("sent"), 0);
  assert.equal(count("pending"), 0);
  for (const patch of [
    { previousId: null }, { result: first.result }, { digest: "x".repeat(43) },
    { invoiceId: "other" }, { recipient: "invalid" }, { id: first.id },
  ])
    assert.throws(() => parseWorkspaceBackup({ ...data, invoiceEmails: [first, { ...second, ...patch }] }));
  for (const invoiceEmails of [undefined, [first], [{ ...first, recipient: "other@example.test" }, second]]) {
    const response = await workspaceRequest("/api/backups", {
      method: "POST",
      body: JSON.stringify({ revision: "5", backup: { ...data, invoiceEmails } }),
    });
    assert.match((await response.json()).error, /invoice send records/);
  }
});
