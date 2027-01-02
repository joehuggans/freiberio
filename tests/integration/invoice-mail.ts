/**
 * @file Exercise the send reservation, isolation, replay and status routes with
 * the encryption integration fixtures. Only a local stub may claim a send.
 */

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { db } from "../../src/lib/db";
import { providerEventSchema, recordProviderEvent } from "../../src/lib/invoice-events";
import { invoiceMailConfig, processInvoiceMail, submitInvoiceMail } from "../../src/lib/invoice-mail-server";
import type { MailRequest } from "../../src/lib/invoice-send";
import { createSmtpTransport } from "../../src/lib/smtp";
import type { VaultEnvelope } from "../../src/lib/vault/format";

type Request = (path: string, cookie?: string, method?: string, body?: unknown, origin?: string) => Promise<Response>;

/** Terminate SMTP on a private loopback socket. Capture the wire message only in memory. */
async function checkSmtp(input: Extract<MailRequest, { action: "send" }>) {
  const local = invoiceMailConfig({ IS_DDEV_PROJECT: "true" }, { email: "", emailVerified: false })!;
  const lines: string[] = [];
  const server = createServer((socket) => {
    let data = false;
    let buffer = "";
    socket.setEncoding("utf8");
    socket.write("220 localhost ready\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk;
      while (buffer.includes("\r\n")) {
        const line = buffer.slice(0, buffer.indexOf("\r\n"));
        buffer = buffer.slice(line.length + 2);
        lines.push(line);
        if (data) {
          if (line === ".") socket.end("250 Ok simulated-001\r\n");
        } else if (line === "DATA") {
          data = true;
          socket.write("354 Continue\r\n");
        } else socket.write("250 OK\r\n");
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const smtp = { ...local.config, port: address.port };
    const result = await submitInvoiceMail(
      { config: { ...smtp, local: false }, sender: input.sender },
      input, Buffer.from(input.pdf, "base64url"), () => createSmtpTransport(smtp),
    );
    assert.equal(result.state, "accepted");
    assert.equal(result.messageId, "simulated-001");
    assert.deepEqual(lines.filter((line) => line.startsWith("RCPT")), ["RCPT TO:<" + input.recipient + ">"]);
    assert.equal(lines.filter((line) => line.startsWith("Content-Disposition: attachment")).length, 1);
    assert.ok(lines.includes("Content-Disposition: attachment; filename=" + input.filename));
    assert.ok(lines.includes(Buffer.from(input.pdf, "base64url").toString("base64")));
    const tag = lines.find((line) => /^x-ses-message-tags:/i.test(line));
    assert.equal(tag?.split(": ")[1], "attempt=" + input.id);
  } finally {
    server.close();
  }
}

/** Reuse the already committed fictional original and both disposable owners. */
export async function checkInvoiceMail(
  request: Request,
  cookies: string[],
  current: VaultEnvelope,
  objectId: string,
  encrypt: (revision: number) => Promise<VaultEnvelope>,
) {
  const path = "/api/invoice-mail";
  const workspaceId = current.workspaceId;
  const cookie = cookies[1];
  const local = invoiceMailConfig({ IS_DDEV_PROJECT: "true" }, { email: "local@example.test", emailVerified: false })!;
  const id = crypto.randomUUID();
  const check = { action: "check" as const, id, workspaceId };
  assert.equal((await request(path)).status, 401);
  assert.equal((await request(path, "", "POST", check)).status, 401);
  assert.equal((await request(path, cookie, "POST", check, "https://foreign.invalid")).status, 403);
  assert.equal((await request(path, cookies[0], "POST", check)).status, 403);
  assert.equal((await request(path, cookie, "POST", { ...check, pdf: "extra" })).status, 400);
  const info = await request(path, cookie);
  assert.deepEqual(await info.json(), { sender: local.sender });
  assert.match(info.headers.get("cache-control")!, /no-store/);

  const reserve = async (id: string, objectId: string, expectedRevision: number) =>
    request("/api/vault", cookie, "PUT", {
      expectedRevision,
      envelope: await encrypt(expectedRevision + 1),
      invoiceMail: { id, objectId },
    });
  assert.ok(!(await reserve(id, crypto.randomUUID(), current.revision)).ok);
  const reservations = await Promise.all([id, id].map((attempt) => reserve(attempt, objectId, current.revision)));
  assert.deepEqual(reservations.map((item) => item.status).sort(), [200, 409]);
  const input = {
    action: "send" as const, confirmed: true as const, id, workspaceId,
    sender: local.sender, recipient: "recipient@example.test",
    subject: "Fictional subject", message: "Fictional body", filename: "INV-001.pdf",
    pdf: Buffer.from("%PDF-1.6 fictional").toString("base64url"),
  };
  const receipt = {
    state: "accepted" as const, messageId: "fictional-id", local: true, acceptedAt: new Date().toISOString(),
  };
  await checkSmtp(input);
  let submissions = 0;
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const submit = async () => {
    submissions++;
    entered.resolve();
    await release.promise;
    return receipt;
  };
  const first = processInvoiceMail(db, input, local, submit);
  await entered.promise;
  const status = async (attempt: string) =>
    (await (await request(path, cookie, "POST", { ...check, id: attempt })).json()).result;
  assert.deepEqual(await status(id), { state: "pending" });
  assert.deepEqual(await processInvoiceMail(db, input, local, submit), { state: "pending" });
  release.resolve();
  assert.deepEqual(await first, receipt);
  assert.deepEqual(await status(id), receipt);
  assert.deepEqual(await processInvoiceMail(db, input, local, submit), receipt);
  const row = await db.invoiceMailAttempt.findFirstOrThrow({ where: { workspaceId, id } });
  assert.doesNotMatch(JSON.stringify(row), /recipient|Fictional|INV-001/);

  // The vault save succeeded but the browser never submitted the message.
  // A late submission must lose to the status check that closed this ID.
  const abandoned = crypto.randomUUID();
  assert.equal((await reserve(abandoned, objectId, current.revision + 1)).status, 200);
  assert.deepEqual(await status(abandoned), { state: "unsent" });
  assert.deepEqual(await processInvoiceMail(db, { ...input, id: abandoned }, local, submit), { state: "unsent" });
  assert.equal(submissions, 1);

  // Both workers count failed and abandoned reservations. A refused reservation
  // must roll back its encrypted save as well as blocking the submission.
  await db.invoiceMailAttempt.createMany({
    data: Array.from({ length: 18 }, () => ({ workspaceId, id: crypto.randomUUID(), state: "unsent" })),
  });
  const revision = current.revision + 2;
  assert.equal((await reserve(crypto.randomUUID(), objectId, revision)).status, 429);
  const vault = await db.encryptedWorkspace.findUniqueOrThrow({ where: { workspaceId } });
  assert.equal(vault.revision, revision);
  assert.equal(await db.invoiceMailAttempt.count({ where: { workspaceId } }), 20);

  // An authenticated browser cannot forge a delivery notification. Even the
  // real connection key is disabled in DDEV. Exercise ingestion below with
  // synthetic reports instead of enabling a provider on this server.
  assert.equal((await request(path + "/events", cookie, "POST", {})).status, 403);
  const external = invoiceMailConfig({
    MAIL_FROM: "sender@example.test", SMTP_HOST: "smtp.example.test",
    INVOICE_MAIL_OWNER: "owner@example.test", INVOICE_MAIL_CONFIGURATION_SET: "test",
    INVOICE_MAIL_EVENT_SECRET: "a".repeat(64),
  }, { email: "owner@example.test", emailVerified: true })!;
  const firstId = crypto.randomUUID();
  const secondId = crypto.randomUUID();
  await db.invoiceMailAttempt.createMany({
    data: [firstId, secondId].map((id) => ({ id, workspaceId, state: "ready" })),
  });
  const history = { action: "history", workspaceId, ids: [id, firstId, secondId] };
  const read = async () => (await request(path, cookie, "POST", history)).json();
  assert.deepEqual(await read(), { updates: [] });
  assert.equal((await request(path, cookies[0], "POST", history)).status, 403);
  assert.equal((await request(path, cookie, "POST", { ...history, recipient: input.recipient })).status, 400);
  const sentAt = "2026-12-01T10:00:00.123Z";
  const at = "2026-12-01T11:00:00Z";
  const event = (eventKey: string, messageId: string, type: string, time = at) =>
    recordProviderEvent(db, providerEventSchema.parse({ eventKey, messageId, type, sentAt, at: time }));
  let firstKey = "", secondKey = "";
  const send = (id: string, submit: Parameters<typeof processInvoiceMail>[3]) =>
    processInvoiceMail(db, { ...input, id, sender: external.sender }, external, submit);
  // First worker never sees an SMTP acknowledgement. The second sees the
  // provider event before it can persist its own SMTP response.
  assert.deepEqual(await send(firstId, async ({ eventKey }) => {
    firstKey = eventKey!;
    return { state: "pending" };
  }), { state: "pending" });
  await event(firstKey, "ses-1", "Email Sent", sentAt);
  assert.deepEqual(await status(firstId), {
    state: "accepted", local: false, acceptedAt: sentAt, messageId: "ses-1",
  });
  await event(firstKey, "ses-1", "Email Delivery Delayed", "2026-12-01T10:05:00Z");
  const recovered = await send(secondId, async ({ eventKey }) => {
    secondKey = eventKey!;
    await event(secondKey, "ses-2", "Email Delivered");
    return { ...receipt, messageId: "ses-2", local: false };
  });
  assert.notEqual(firstKey, secondKey);
  assert.notEqual(firstKey, firstId);
  assert.deepEqual(recovered, await status(secondId));
  assert.equal(recovered.state, "accepted");
  assert.equal(recovered.acceptedAt, sentAt);
  await Promise.all([0, 1, 2].map(() => event(secondKey, "ses-2", "Email Delivered")));
  await event(secondKey, "ses-2", "Email Delivery Delayed", "2026-12-01T10:58:00Z");
  await event(secondKey, "SES-2", "Email Bounced");
  await event(secondKey, "ses-1", "Email Bounced");
  await event(id, "fictional-id", "Email Bounced");
  await event(firstKey, "ses-1", "Email Bounced");
  await event(firstKey, "ses-1", "Email Sent", sentAt);
  const updates = (await read()).updates;
  assert.equal(updates.length, 2);
  assert.deepEqual(updates.find((item: { id: string }) => item.id === firstId), {
    id: firstId, messageId: "ses-1", events: [
      { kind: "delayed", at: "2026-12-01T10:05:00.000Z" },
      { kind: "bounced", at: "2026-12-01T11:00:00.000Z" },
    ],
  });
  assert.deepEqual(updates.find((item: { id: string }) => item.id === secondId), {
    id: secondId, messageId: "ses-2", events: [
      { kind: "delayed", at: "2026-12-01T10:58:00.000Z" },
      { kind: "delivered", at: "2026-12-01T11:00:00.000Z" },
    ],
  });
  assert.deepEqual(await status(id), receipt);
}
