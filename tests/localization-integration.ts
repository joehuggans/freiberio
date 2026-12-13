// Fictional fixtures only, on the existing local DDEV database.
import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { db } from "../src/lib/db";
import { dashboardPeriod } from "../src/lib/dashboard";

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
      assert.ok(
        html.includes(
          expected === "de" ? "Kostenlose Zeiterfassung" : "Free time tracking",
        ),
      );
      assert.match(
        html,
        expected === "de"
          ? /<title>[^<]*für Selbstständige in Deutschland<\/title>/
          : /<title>[^<]*for freelancers in Germany<\/title>/,
      );
      assert.ok(html.includes(expected === "de" ? "Anmelden" : "Sign in"));
    }
    const manifest = await (
      await read("/manifest.webmanifest", "freiberio-language=de")
    ).json();
    assert.equal(manifest.lang, "de");
    assert.match(manifest.description, /Kostenlose Zeiterfassung/);
    const missing = await read(
      "/missing-localization-page",
      "freiberio-language=de",
    );
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /Seite nicht gefunden/);

    const password = "Localization-QA-only-2026!";
    await db.user.create({
      data: {
        id,
        name: "Home",
        email: `${id}@example.test`,
        accounts: {
          create: {
            id: randomUUID(),
            accountId: id,
            providerId: "credential",
            password: await hashPassword(password),
          },
        },
        workspace: {
          create: {
            id,
            businessProfile: {
              create: { legalName: "Example", vatFrequency: "MONTHLY" },
            },
          },
        },
      },
    });
    const login = await fetch(base + "/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Host: new URL(origin).host,
      },
      body: JSON.stringify({ email: `${id}@example.test`, password }),
    });
    assert.equal(login.status, 200);
    const session = login.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const germanCookie = session + "; freiberio-language=de";
    for (const path of [
      "/",
      "/tracker",
      "/reports",
      "/clients",
      "/projects",
      "/business-profile",
      "/invoices",
      "/invoices/new",
    ]) {
      const response = await read(path, germanCookie);
      assert.equal(response.status, 200, path);
      const html = await response.text();
      assert.match(html, /lang="de"/, path);
      assert.match(html, /Unternehmensprofil/, path);
      assert.match(html, /aria-label="Freiberio · Startseite"/, path);
      if (path === "/") assert.match(html, /Willkommen zurück, Home\./);
    }
    const missingDraft = await read(
      "/invoices/missing-localization-draft",
      germanCookie,
    );
    assert.equal(missingDraft.status, 404);
    assert.match(await missingDraft.text(), /Rechnung nicht gefunden/);

    const client = await db.client.create({
      data: { workspaceId: id, name: "Home" },
    });
    const project = await db.project.create({
      data: {
        workspaceId: id,
        clientId: client.id,
        name: "Reports",
        color: "#1d4ed8",
      },
    });
    await db.timeEntry.create({
      data: {
        workspaceId: id,
        userId: id,
        projectId: project.id,
        description: "Billable",
        status: "UNBILLED",
        startedAt: new Date("2026-12-01T10:00:00Z"),
        endedAt: new Date("2026-12-01T11:00:00Z"),
        durationSeconds: 3600,
      },
    });
    const csv = await (
      await read("/api/workspace?export=csv", germanCookie)
    ).text();
    assert.match(csv, /"Beschreibung","Kunde","Projekt","Abrechnungsstatus"/);
    assert.match(
      csv,
      /"Billable","Home","Reports","Abrechenbar","2026-12-01T10:00:00.000Z"/,
    );
    const englishCsv = await (
      await read(
        "/api/workspace?export=csv",
        session + "; freiberio-language=en",
        "de",
      )
    ).text();
    assert.match(
      englishCsv,
      /"Description","Client","Project","Billing status"/,
    );
    const dashboard = await (
      await read(
        `/api/dashboard?${new URLSearchParams(dashboardPeriod(new Date()))}`,
        germanCookie,
      )
    ).json();
    assert.ok(
      dashboard.taxReminders.some((reminder: { title: string }) =>
        /Umsatzsteuer/.test(reminder.title),
      ),
    );
    console.log(
      "PASS bilingual server rendering, preference precedence, metadata, manifest, missing pages, tax reminders and CSV/user-data preservation",
    );
  } finally {
    await db.timeEntry.deleteMany({ where: { workspaceId: id } });
    await db.project.deleteMany({ where: { workspaceId: id } });
    await db.client.deleteMany({ where: { workspaceId: id } });
    await db.user.deleteMany({ where: { id } });
    await db.$disconnect();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
