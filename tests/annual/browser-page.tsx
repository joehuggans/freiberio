/**
 * @file Browser half of annual-browser.ts. Mount production components with fictional
 * workspace state and coordinate simulated time, invoice approvals, fees and tax
 * inspections with the driver.
 */

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { ConversionFields } from "../../src/components/payment-conversion";
import { conversionDraft, conversionTerms } from "../../src/lib/payment-conversion";
import { InvoiceReview } from "../../src/components/invoice-review";
import { LanguageProvider } from "../../src/components/language-provider";
import { NavigationProvider } from "../../src/components/navigation";
import { Taxes } from "../../src/components/taxes";
import type { Locale } from "../../src/lib/i18n";
import { finance } from "../../src/lib/ledger-validation";
import { lockVault, openVault } from "../../src/lib/vault/client";
import { decryptWorkspace } from "../../src/lib/vault/crypto";
import { envelopeSchema } from "../../src/lib/vault/format";
import { runScenario } from "./run-scenario";
import type { Scenario } from "./scenario";
import { requireStep } from "./practice";
import { periodsFor } from "./calendar";
import { viewer } from "./viewer";

declare global {
  interface Window {
    setBusinessTime: (utc: number) => Promise<void>;
    approveInvoice: (ordinal: number) => Promise<void>;
    enterConversionFee: (pence: number) => Promise<void>;
    inspectTaxes: (month: number) => Promise<void>;
    runPractice: (locale: Locale, visible: boolean, scenario: Scenario) => Promise<void>;
  }
}

const root = createRoot(document.getElementById("root")!);
window.runPractice = async (locale, visible, scenario) => {
  const display = visible ? viewer(locale, scenario.title[locale], scenario.year) : null;
  function show(view: React.ReactNode) {
    flushSync(() => root.render(
      <LanguageProvider initialLocale={locale}>
        <NavigationProvider>{view}</NavigationProvider>
      </LanguageProvider>,
    ));
  }
  const periods = periodsFor(scenario.business.vatFrequency);
  let issued = 0;
  await runScenario(scenario, {
    async advance(utc, event) {
      await window.setBusinessTime(utc);
      await display?.(utc, event);
    },
    async enterFee(row, invoiceGbp, feeGbp) {
      const invoice = { total: invoiceGbp, currency: "GBP" as const };
      let draft = conversionDraft(row);
      function renderFee() {
        show(<ConversionFields row={row} invoice={invoice} paymentDate={row.date}
          draft={draft} terms={conversionTerms(row, invoice, draft)} mismatch={false}
          change={(next) => { draft = next; renderFee(); }} />);
      }
      renderFee();
      await window.enterConversionFee(feeGbp);
      const terms = conversionTerms(row, invoice, draft);
      requireStep(terms.ready && terms.unit === "GBP" && terms.fee === feeGbp &&
        terms.method === "calculated" && terms.rate, "Check the manually entered GBP fee");
      show(null);
      return { fee: terms.fee, rate: terms.rate };
    },
    async issue(data, draft, key, initial) {
      // Only the encrypted store is simulated. The component must save a real,
      // revision-checked envelope. Continue the year from that exact save.
      let stored = initial;
      const fetch = window.fetch;
      window.fetch = async (url, init) => {
        if (url !== "/api/vault") return fetch(url, init);
        if (init?.method === "PUT") {
          const body = JSON.parse(String(init.body));
          requireStep(Object.keys(body).sort().join() === "envelope,expectedRevision", "Unexpected vault payload");
          requireStep(body.expectedRevision === stored.revision, "Stale invoice save");
          stored = envelopeSchema.parse(body.envelope);
          return Response.json({ ok: true });
        }
        return Response.json({ workspaceId: initial.workspaceId, envelope: stored });
      };
      openVault(initial.workspaceId, key, initial, data);
      try {
        show(<InvoiceReview
          invoice={draft}
          context={{ profile: data.businessProfile, customer: data.clients.find((c) => c.id === draft.clientId)! }}
          onIssued={() => show(null)} onAdjusted={() => {}} onBack={() => {}}
        />);
        await window.approveInvoice(++issued);
        requireStep(stored.revision === initial.revision + 1, "Expected exactly one save");
        const saved = await decryptWorkspace(key, stored);
        const invoice = saved.invoices.find((i) => i.id === draft.id);
        requireStep(invoice?.issued?.language === locale, "Invoice language changed");
        return saved;
      } finally {
        window.fetch = fetch;
        lockVault(false);
      }
    },
    async closeMonth(data, month) {
      if (month < 12 && !periods.some((p) => p.end === month)) return;
      history.replaceState(null, "", "/taxes?year=" + scenario.year);
      show(<Taxes data={finance(data)} refresh={async () => {}} review={false} resetFilters={null} />);
      await window.inspectTaxes(month);
      show(null);
    },
  });
  requireStep(issued === scenario.activities.filter((a) => a.action === "issue-invoice").length, "Missing invoice approval");
};
