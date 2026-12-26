/**
 * @file Emergency account reset for the sole verified owner. Run interactively as the
 * application OS user from the deployed app directory. Never pass passwords in
 * arguments, environment variables or shell history. Vault recovery still needs the
 * user’s key. See docs/authentication.md.
 */

import "dotenv/config";
import {randomUUID} from "node:crypto";
import {createInterface} from "node:readline/promises";
import {Writable} from "node:stream";
import {hashPassword} from "better-auth/crypto";
import {translator, type Message} from "../src/lib/i18n";
import {validAccountPassword} from "../src/lib/password-policy";

const t = translator(process.argv.includes("--lang=de") ? "de" : "en");

/**
 * Carry a catalogue key for safe CLI output without exposing underlying database
 * errors.
 */
class ResetError extends Error {constructor(public key: Message) {super(key);}}

/**
 * Read a secret from the terminal with echo and command history suppressed. Release
 * the terminal on completion or interruption.
 */
async function hiddenPassword(prompt: Message) {
  // Readline handles editing/paste and restores terminal mode; its output is
  // discarded, so neither the password nor a character count is echoed.
  const muted = new Writable({write(_chunk, _encoding, callback) {callback();}});
  const rl = createInterface({input: process.stdin, output: muted, terminal: true, historySize: 0});
  const abort = new AbortController();
  rl.once("SIGINT", () => abort.abort());
  process.stdout.write(t(prompt) + ": ");
  try {return await rl.question("", {signal: abort.signal});}
  finally {rl.close(); muted.end(); process.stdout.write("\n");}
}

/**
 * Require an interactive terminal and a sole verified account. Recheck ownership
 * under lock and invalidate sessions and pending challenges with the password update.
 */
async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new ResetError("Run this command in an interactive terminal. Passwords cannot be supplied through pipes or arguments.");
  if (process.argv.slice(2).some(argument => argument !== "--lang=de"))
    throw new ResetError("Only --lang=de is supported. Enter the password at the hidden prompt.");
  const {db} = await import("../src/lib/db");
  const checkOwner = (users: {id: string; emailVerified: boolean}[]) => {
    if (users.length !== 1) throw new ResetError("Password reset refused: this command requires exactly one account.");
    if (!users[0].emailVerified) throw new ResetError("Password reset refused: verify the account email first.");
    return users[0];
  };
  try {
    const owner = checkOwner(await db.user.findMany({take: 2, select: {id: true, emailVerified: true}}));
    console.log(t("This resets the sole account password and signs out all devices. Passkeys and encrypted workspace data stay unchanged."));
    console.log(t("Use 15–128 characters. This is separate from your data unlock passphrase."));
    let password = await hiddenPassword("New account password");
    if (!validAccountPassword(password)) throw new ResetError("Use an account password of 15–128 characters.");
    let confirmation = await hiddenPassword("Confirm account password");
    if (password !== confirmation) throw new ResetError("Account passwords do not match.");
    const hash = await hashPassword(password);
    password = confirmation = "";
    await db.$transaction(async tx => {
      // Recheck under row/range locks after the potentially long user prompt.
      const users = await tx.$queryRaw<{id: string; emailVerified: boolean}[]>`SELECT id, emailVerified FROM User ORDER BY id FOR UPDATE`;
      if (checkOwner(users).id !== owner.id) throw new ResetError("Password reset refused: the account changed. Start again.");
      const accounts = await tx.account.findMany({where: {userId: owner.id, providerId: "credential"}, select: {id: true}});
      if (accounts.length > 1) throw new ResetError("Password reset refused: duplicate credential records need review.");
      if (accounts[0]) await tx.account.update({where: {id: accounts[0].id}, data: {password: hash}});
      else await tx.account.create({data: {id: randomUUID(), accountId: owner.id, userId: owner.id, providerId: "credential", password: hash}});
      await tx.session.deleteMany({where: {userId: owner.id}});
      // This command is solely for a one-account installation. Invalidate all
      // pending authentication links/challenges as well as existing sessions.
      await tx.verification.deleteMany({});
    });
    console.log(t("Account password reset. Sign in with your new password, then unlock your workspace."));
  } finally {await db.$disconnect();}
}

main().catch(error => {
  // Database/driver errors may contain infrastructure details: never print them.
  console.error(t(error instanceof ResetError ? error.key : "Password reset did not complete. Check the server configuration and try again."));
  process.exitCode = 1;
});
