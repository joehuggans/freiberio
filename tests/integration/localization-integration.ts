/**
 * @file Compare language selection, metadata, manifest and error pages across both
 * supported locales using fictional records on local DDEV. See docs/translations.md.
 */

import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createFictionalSession } from "../fixtures/auth-session";
import { db } from "../../src/lib/db";

async function main() {
  if (new URL(process.env.DATABASE_URL!).hostname !== "db")
    throw new Error(
      "Localization integration checks require the local DDEV database.",
    );
  const id = randomUUID();
  const origin = process.env.BETTER_AUTH_URL!;
  const base = "http://127.0.0.1:3000";
  const read = (path: string, cookie = "", language = "en-GB") =>
    fetch(base + path, {
      redirect: "manual",
      headers: {
        Host: new URL(origin).host,
        Cookie: cookie,
        "Accept-Language": language,
      },
    });
  try {
    const firstUser = (await db.user.count()) === 0;
    for (const [cookie, language, expected] of [
      ["", "de-AT,en;q=0.8", "de"],
      ["freiberio-language=en", "de-DE", "en"],
      ["freiberio-language=de", "en-GB", "de"],
      ["freiberio-language=invalid", "fr", "en"],
    ]) {
      const response = await read("/signin?next=%2Freports", cookie, language);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.ok(html.includes(`lang="${expected}"`));
      const signIn = expected === "de" ? "Anmelden" : "Sign in";
      const create = expected === "de" ? "Konto erstellen" : "Create account";
      assert.ok(html.includes(`<h1>${firstUser ? create : signIn}</h1>`));
      assert.match(html, /<meta name="description" content="[^"]*Freiberufler[^"]*EÜR/);
      assert.ok(html.includes(`<title>${signIn} · Freiberio</title>`));
      assert.doesNotMatch(html, /auth-story|auth-features|open-source-link/);
      assert.equal(html.includes('name="freiberuflerEuer"'), firstUser);
      if (!firstUser)
        assert.ok(html.includes(expected === "de" ? "Mit Passkey anmelden" : "Sign in with a passkey"));
    }
    const manifest = await (
      await read("/manifest.webmanifest", "freiberio-language=de")
    ).json();
    assert.equal(manifest.lang, "de");
    assert.match(manifest.description, /Kostenlose Zeiterfassung.*Freiberufler.*EÜR/);
    const english = await (await read("/manifest.webmanifest", "freiberio-language=en")).json();
    assert.match(english.description, /exclusively for Freiberufler in Germany.*EÜR/);
    const missing = await read(
      "/missing-localization-page",
      "freiberio-language=de",
    );
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /Seite nicht gefunden/);

    await db.user.create({
      data: {
        id,
        name: "Home",
        email: `${id}@example.test`,
        workspace: {
          create: {
            id,
          },
        },
      },
    });
    const session = await createFictionalSession(id);
    const germanCookie = session + "; freiberio-language=de";
    for (const path of [
      "/",
      "/tracker",
      "/reports",
      "/clients",
      "/projects",
      "/business-profile",
      "/business-profile/billing",
      "/business-profile/tax",
      "/business-profile/payment",
      "/backups",
      "/invoices",
      "/invoices/new",
    ]) {
      const response = await read(path, germanCookie);
      assert.equal(response.status, 200, path);
      const html = await response.text();
      assert.match(html, /lang="de"/, path);
      assert.match(html, /Arbeitsbereich wird geladen…/, path);
      assert.doesNotMatch(
        html,
        /Verschlüsselung einrichten|Arbeitsbereich entsperren|Wiederherstellungsschlüssel/,
        path,
      );
    }
    const missingDraft = await read(
      "/invoices/missing-localization-draft",
      germanCookie,
    );
    assert.equal(missingDraft.status, 200);
    assert.match(await missingDraft.text(), /Arbeitsbereich wird geladen…/);
    console.log(
      "PASS bilingual encryption gate, language preference, metadata, manifest and missing pages",
    );
  } finally {
    await db.user.deleteMany({ where: { id } });
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
