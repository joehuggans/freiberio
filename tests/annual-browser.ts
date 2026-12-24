import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium, type Page } from "playwright-core";
import { translator, type Locale, type Message } from "../src/lib/i18n";
import { expected, scenario } from "./annual/scenario";

const { annual, income, months, quarters } = expected;

// This is the only layer that knows how to operate the screens.
async function installSteps(page: Page, locale: Locale) {
  const t = translator(locale);
  const number = new Intl.NumberFormat(locale === "en" ? "en-GB" : "de-DE", {
    style: "currency", currency: "EUR", currencyDisplay: "code",
  });
  const button = (label: Message) => page.getByRole("button", { name: t(label), exact: true });
  const field = (label: Message) => page.getByLabel(t(label), { exact: true });
  const amount = (cents: number) => number.format(cents / 100).replace(/\s/g, " ");
  async function figure(label: Message, cents: number | null) {
    const row = page.locator("dl > div").filter({ has: page.getByText(t(label), { exact: true }) });
    assert.equal((await row.locator("dd").innerText()).replace(/\s/g, " "),
      cents === null ? "—" : amount(cents), locale + " " + label);
  }
  async function worksheet(label: Message, fields: Record<number, number>) {
    await button(label).click();
    for (const [field, value] of Object.entries(fields)) {
      const row = page.locator("summary").filter({ hasText: t("Kz {field}", { field }) });
      assert.equal((await row.locator("strong").innerText()).replace(/\s/g, " "), amount(value),
        locale + " " + label + " Kz " + field);
    }
  }

  await page.exposeFunction("setBusinessTime", (utc: number) => page.clock.setFixedTime(utc));
  await page.exposeFunction("approveInvoice", async (month: number) => {
    const invoice = months[month - 1];
    assert.equal(await field("Issue date").inputValue(), invoice.issued);
    assert.equal(await field("Service from").inputValue(), invoice.serviceFrom);
    assert.equal(await field("Service to").inputValue(), invoice.serviceTo);
    const language = page.getByRole("combobox", { name: t("Invoice language"), exact: true });
    assert.equal(await language.inputValue(), locale);
    await page.getByRole("checkbox", {
      name: t("I checked the parties, dates, services, tax treatment, payment details and invoice number. This format is permitted for this transaction."),
    }).check();
    await button("Issue invoice").click();
    await button("Confirm issue").click();
    await field("Issue date").waitFor({ state: "detached" });
  });

  const visits: number[] = [];
  await page.exposeFunction("inspectTaxes", async (month: number) => {
    visits.push(month);
    const period = field("VAT period");
    const quarter = ("Q" + Math.ceil(Math.min(month, 12) / 3)) as keyof typeof quarters;
    assert.equal(await period.inputValue(), quarter);
    await figure("VAT payable", quarters[quarter].net);
    await figure("Business profit", months[Math.min(month, 12) - 1].yearToDate.profit);
    await worksheet("Prepare VAT return", quarters[quarter].fields);
    if (month < 12) return;
    await worksheet("Prepare EÜR", income.fields);
    await worksheet("Prepare annual VAT return", annual.fields);
    await figure("Annual VAT before advances", annual.totals.net);
    await figure("Outstanding balance", null);
    await button("Enter total").click();
    const declared = field("Declared or assessed advances (EUR)");
    assert.equal(await declared.inputValue(), "");
    await declared.fill(String(scenario.annualReview.declaredAdvances / 100));
    await figure("Outstanding balance", annual.balance);
    await period.selectOption("Q1");
    assert.equal(await period.inputValue(), "Q1");
    await figure("VAT payable", quarters.Q1.net);
    await figure("Business profit", income.totals.profit);
  });
  return visits;
}

async function main() {
  const visible = process.argv.includes("--headed");
  const requested = process.argv.find((arg) => arg.startsWith("--locale="))?.slice(9);
  if (requested && requested !== "en" && requested !== "de") throw new Error("Use --locale=en or --locale=de");
  const bundle = await build({
    entryPoints: ["tests/annual/browser-page.tsx"], write: false, bundle: true,
    platform: "browser", jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
    plugins: [{
      name: "standalone",
      setup(builder) {
        builder.onResolve({ filter: /^next\/(navigation|link)$/ }, ({ path }) => ({ path, namespace: "stub" }));
        builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({
          // Next normally notifies useSearchParams when the period selector changes history.
          contents: path === "next/link" ? 'export default "a"' : [
            'import { useSyncExternalStore } from "react"',
            'const replace = history.replaceState.bind(history)',
            'history.replaceState = (...args) => { replace(...args); dispatchEvent(new Event("query")) }',
            'function listen(fn) { addEventListener("query", fn); return () => removeEventListener("query", fn) }',
            'export const useSearchParams = () => new URLSearchParams(useSyncExternalStore(listen, () => location.search))',
            'export const useRouter = () => ({ refresh() {} })',
          ].join("\n"),
          resolveDir: process.cwd(),
        }));
      },
    }],
  });
  const browser = await chromium.launch({
    executablePath: process.env.ANNUAL_TEST_BROWSER || "/usr/bin/brave-browser",
    headless: !visible, slowMo: visible ? 250 : 0,
  });
  try {
    for (const locale of ["en", "de"] as const) {
      if (requested && requested !== locale) continue;
      const page = await browser.newPage({ timezoneId: "Europe/Berlin" });
      page.setDefaultTimeout(10000);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      // Chromium's built-in PDF viewer also loads internal chrome: resources.
      await page.route(/^https?:\/\//, (route) => {
        const url = new URL(route.request().url());
        if (url.href === "https://annual.example.test/") return route.fulfill({
          contentType: "text/html", body: '<!DOCTYPE html><div id="root"></div>',
        });
        if (url.origin === "https://annual.example.test" && /^\/fonts\/DejaVuSans(-Bold)?\.ttf$/.test(url.pathname))
          return route.fulfill({ path: "public" + url.pathname });
        errors.push("Unexpected network request");
        return route.abort();
      });
      const visits = await installSteps(page, locale);
      await page.goto("https://annual.example.test/");
      await page.addStyleTag({ content: readFileSync("src/app/globals.css", "utf8") });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.evaluate(({ locale, visible, scenario }) => window.runPractice(locale, visible, scenario),
        { locale, visible, scenario });
      assert.equal(errors.length, 0, errors[0]);
      assert.deepEqual(visits, [3, 6, 9, 12, 13]);
      await page.close();
      console.log(locale + " architect 2026 — 12 invoice approvals, four quarters and January review passed");
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
