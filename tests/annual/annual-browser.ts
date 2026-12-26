/**
 * @file Playwright driver for the isolated annual replay. Keep the expected journal
 * on the test side and check the rendered controls and figures against it. See
 * docs/tax-year-testing.md.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium, type Page } from "playwright-core";
import { translator, type Locale, type Message } from "../../src/lib/i18n";
import type { AnnualCase } from "./scenario";
import { annualCases, selectCases } from "./suite";
import { periodsFor } from "./calendar";

/** This is the only layer that knows how to operate the screens. */
async function installSteps(page: Page, locale: Locale, { scenario, expected }: AnnualCase) {
  const { annual, income, months } = expected;
  const invoices = months.flatMap((m) => m.invoices);
  const periods = periodsFor(scenario.business.vatFrequency);
  const approvals: number[] = [];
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
  await page.exposeFunction("approveInvoice", async (ordinal: number) => {
    approvals.push(ordinal);
    const invoice = invoices[ordinal - 1];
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

  let fees = 0;
  await page.exposeFunction("enterConversionFee", async (pence: number) => {
    const choice = page.getByRole("combobox", { name: t("Conversion fee"), exact: true });
    assert.equal(await choice.inputValue(), "");
    await choice.selectOption("known");
    const currency = page.getByRole("combobox", { name: t("Fee currency"), exact: true });
    await currency.selectOption("GBP");
    assert.equal(await currency.inputValue(), "GBP");
    const amount = (pence / 100).toFixed(2);
    await field("Fee amount").fill(locale === "de" ? amount.replace(".", ",") : amount);
    await page.getByText(t("Calculated rate"), { exact: true }).waitFor();
    fees++;
  });

  const visits: number[] = [];
  await page.exposeFunction("inspectTaxes", async (month: number) => {
    visits.push(month);
    const year = page.getByRole("combobox", { name: t("Tax year"), exact: true });
    assert.equal(await year.inputValue(), String(scenario.year));
    const period = field("VAT period");
    const end = Math.min(month, 12);
    if (!annual) {
      assert.equal(await period.count(), 0);
      assert.equal(await button("Prepare VAT return").count(), 0);
      assert.equal(await button("Prepare annual VAT return").count(), 0);
      await figure("Business profit", income.totals.profit);
      await worksheet("Prepare EÜR", income.fields);
      return;
    }
    const id = periods.find((p) => p.end === end)!.id;
    const advance = expected.periods[id];
    assert.equal(await period.inputValue(), id);
    const open = months.slice(0, end).some((m) => m.invoices.some((i) =>
      i.payments.some((p) => Number(p.paid.slice(5, 7)) > end)));
    assert.equal(await page.getByText(t("Totals are incomplete."), { exact: true }).count(), Number(open));
    await figure(advance.net < 0 ? "VAT refundable" : "VAT payable", Math.abs(advance.net));
    await figure("Business profit", months[end - 1].yearToDate.profit);
    await worksheet("Prepare VAT return", advance.fields);
    if (month < 12) return;
    await worksheet("Prepare EÜR", income.fields);
    await worksheet("Prepare annual VAT return", annual.fields);
    await figure(annual.totals.net < 0 ? "Annual refund before advances" : "Annual VAT before advances",
      Math.abs(annual.totals.net));
    await figure("Outstanding balance", null);
    await button("Enter total").click();
    const declared = field("Declared or assessed advances (EUR)");
    assert.equal(await declared.inputValue(), "");
    assert.ok(scenario.annualReview);
    const checkAdvances = async (cents: number, balance: number) => {
      const amount = (cents / 100).toFixed(2);
      await declared.fill(locale === "de" ? amount.replace(".", ",") : amount);
      await figure(balance < 0 ? "Estimated refund" : "Outstanding balance", Math.abs(balance));
    };
    await checkAdvances(scenario.annualReview.paymentsOnly, annual.usingPaymentsOnly.balance);
    await checkAdvances(scenario.annualReview.declaredAdvances, annual.balance);
    const first = periods[0].id;
    await period.selectOption(first);
    assert.equal(await year.inputValue(), String(scenario.year));
    assert.equal(await period.inputValue(), first);
    const net = expected.periods[first].net;
    await figure(net < 0 ? "VAT refundable" : "VAT payable", Math.abs(net));
    await figure("Business profit", income.totals.profit);
  });
  return () => {
    assert.equal(fees, invoices.filter((i) => i.currency === "GBP").length, "Missing GBP fee input");
    assert.deepEqual(approvals, invoices.map((_, i) => i + 1));
    assert.deepEqual(visits, annual ? [...periods.map((p) => p.end), 13] : [12, 13]);
    console.log(locale + " " + scenario.profile + " " + scenario.year + " — " + approvals.length +
      " invoice approvals, " + fees + " GBP fees, " + periods.length + " VAT periods and January review passed");
  };
}

async function main() {
  const { cases, locale: requested, headed: visible } = selectCases(annualCases, process.argv.slice(2), true);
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
    for (const item of cases) for (const locale of ["en", "de"] as const) {
      const { scenario } = item;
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
      const verify = await installSteps(page, locale, item);
      await page.goto("https://annual.example.test/");
      await page.addStyleTag({ content: readFileSync("src/app/globals.css", "utf8") });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.evaluate(({ locale, visible, scenario }) => window.runPractice(locale, visible, scenario),
        { locale, visible, scenario });
      assert.equal(errors.length, 0, errors[0]);
      verify();
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
