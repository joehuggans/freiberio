/**
 * @file Shared VAT and evidence fields for income recorded from a bank credit.
 * External invoice details feed src/lib/external-invoice.ts without issuing a new
 * document.
 */

"use client";

import { taxSettingsOn } from "@/lib/profile-history";

import { useId, useRef, useState } from "react";
import { vatStatusOptions, type CurrencyCode } from "@/lib/billing";
import { directTypes, type Finance, type Classification } from "@/lib/ledger";
import type { BankTransaction } from "@/lib/bank";
import {
  incomeTypes, includedVat, type IncomeType, type ExternalInvoice,
} from "@/lib/external-invoice";
import { Money } from "./finance-controls";
import { useLanguage } from "./language-provider";
import { ReceiptFile } from "./receipt-file";
import { SelectField } from "./select-field";
import { TermHelp } from "./term-help";
import { outsideEuExport } from "@/lib/vat";

export function ExportHelp() {
  const { t } = useLanguage();
  return <small>{t(outsideEuExport.help)}</small>;
}

/**
 * Edit VAT status for this sale only. The current profile value is shown for
 * comparison and remains unchanged.
 */
export function IncomeStatus({ current, status, set }: {
  current: Finance["status"];
  status: Finance["status"];
  set: (value: Finance["status"]) => void;
}) {
  const { t } = useLanguage();
  const hint = useId();
  const profileStatus = vatStatusOptions.find((option) => option.value === current)!;
  return (
    <details className="finance-advanced">
      <summary>{t("Advanced settings")}</summary>
      <label>
        {t("Your business’s VAT status at the time of sale")}
        <select
          aria-describedby={hint}
          value={status}
          onChange={(e) => set(e.target.value as Finance["status"])}
        >
          {vatStatusOptions.map((option) => (
            <option key={option.value} value={option.value}>{t(option.label)}</option>
          ))}
        </select>
      </label>
      <div id={hint} className="income-status-info">
        <small>{t("Current VAT status in your business profile · {status}", { status: t(profileStatus.label) })}</small>
        <small>{t("Your business may have been under the small business scheme when you did the work, even if you charge VAT today. This setting affects how Freiberio treats this sale for VAT. It leaves your business profile unchanged.")}</small>
      </div>
    </details>
  );
}

/**
 * Suggest the VAT included in the gross amount for supported rates. Let the user
 * restore the calculated value after editing.
 */
export function IncomeVat({ amount, currency, kind, value, set, valid }: {
  amount: number;
  currency: CurrencyCode;
  kind: Classification["kind"];
  value: number | null;
  set: (amount: number | null) => void;
  valid: (ok: boolean) => void;
}) {
  const { t, formatCurrency } = useLanguage();
  const [reset, refresh] = useState(0);
  const calculated = includedVat(amount, kind);
  if (calculated === null) return null;
  return (
    <div className="income-vat-amount">
      <Money
        key={reset}
        optional
        label={t("VAT")}
        currency={currency}
        value={value}
        set={set}
        onValidityChange={valid}
      />
      {calculated === value ? (
        <small>{t("Calculated from the gross amount. You can edit it.")}</small>
      ) : (
        <button type="button" className="expense-link" onClick={() => {
          refresh(reset + 1);
          valid(true);
          set(calculated);
        }}>
          {t("Use calculated VAT · {amount}", { amount: formatCurrency(calculated, currency) })}
        </button>
      )}
    </div>
  );
}

/**
 * Prefer the statement's original amount and currency when present. Seed VAT status
 * from the booking day, leaving the invoice and service dates for review.
 */
export function newExternalBill(row: BankTransaction, data: Finance) {
  const currency = row.original?.currency ?? row.currencyCode;
  return {
    number: "", client: data.clients?.length ? "" : row.counterparty ?? "",
    date: "", serviceDate: "", status: taxSettingsOn(data, row.date).vatStatus, currency, kind: "" as IncomeType | "",
    total: row.original?.amount ?? row.amountMinor, vatMinor: null as number | null,
  };
}

type Bill = ReturnType<typeof newExternalBill>;

/**
 * Use client records as suggestions. Preserve a manually entered name when switching
 * between options.
 */
function ExternalClient({ clients = [], value, set }: {
  clients: Finance["clients"];
  value: string;
  set: (name: string) => void;
}) {
  const { t } = useLanguage();
  const [choice, choose] = useState("");
  const [manualName, remember] = useState(value);
  // Only the name printed on the original invoice belongs in the saved record.
  const options = clients.map((client) => {
    const name = client.billingName.trim() || client.name;
    return {
      value: "client:" + client.id,
      label: name + (client.archived ? t(" (archived)") : ""),
      description: name !== client.name ? client.name : undefined,
      name,
    };
  });
  return (
    <>
      {clients.length > 0 && (
        <label>
          {t("Client name")}
          <SelectField
            searchable
            required
            singleLine
            maxMenuWidth={420}
            aria-label={t("Client name")}
            value={choice}
            placeholder={t("Select a client")}
            options={[...options, { value: "manual", label: t("Enter a name manually") }]}
            onChange={(next) => {
              if (next === choice) return;
              if (choice === "manual") remember(value);
              choose(next);
              set(next === "manual" ? manualName : options.find((c) => c.value === next)?.name ?? "");
            }}
          />
        </label>
      )}
      {(!clients.length || choice === "manual") && (
        <label className={clients.length ? "manual-client" : undefined}>
          {t(clients.length ? "Name on the invoice" : "Client name")}
          <input required maxLength={250} value={value} onChange={(e) => set(e.target.value)} />
        </label>
      )}
    </>
  );
}

/**
 * Capture the details of an invoice issued elsewhere so one bank receipt can be
 * reconciled against its original total.
 */
export function ExternalFields({ data, bill, change, file, attach, vatValid, setVatValid, setTotalValid }: {
  data: Finance;
  bill: Bill;
  change: (next: Bill) => void;
  file?: File;
  attach: (file?: File) => void;
  vatValid: boolean;
  setVatValid: (ok: boolean) => void;
  setTotalValid: (ok: boolean) => void;
}) {
  const { t, currencyOptions } = useLanguage();
  const serviceDateId = useId();
  const manualStatus = useRef(false);
  function changeDates(date: string, serviceDate: string) {
    const status = manualStatus.current || !(serviceDate || date)
      ? bill.status : taxSettingsOn(data, serviceDate || date).vatStatus;
    change({ ...bill, date, serviceDate, status });
  }
  const [badFile, reject] = useState(false);
  const calculated = includedVat(bill.total, bill.kind);
  const badTax = calculated !== null && bill.total > 0 &&
    (!bill.vatMinor || bill.vatMinor >= bill.total || Math.abs(bill.vatMinor - calculated) > 1);
  return (
    <>
      <small>{t("Use the original invoice for this full payment. Freiberio will keep a record without issuing another invoice.")}</small>
      <div className="finance-grid">
        <label>
          {t("Invoice number")}
          <input required maxLength={250} value={bill.number}
            onChange={(e) => change({ ...bill, number: e.target.value })} />
        </label>
        <ExternalClient clients={data.clients} value={bill.client}
          set={(client) => change({ ...bill, client })} />
        <label>
          {t("Issue date")}
          <input required type="date" value={bill.date} onChange={(e) => changeDates(
            e.target.value, bill.serviceDate === bill.date ? e.target.value : bill.serviceDate,
          )} />
        </label>
        <div className="service-date-field">
          <div className="method-label">
            <label htmlFor={serviceDateId}>{t("Service completion date")}</label>
            <TermHelp term="serviceDate" />
          </div>
          <input id={serviceDateId} required type="date" value={bill.serviceDate}
            onChange={(e) => changeDates(bill.date, e.target.value)} />
        </div>
        <label>
          {t("Invoice currency")}
          <select value={bill.currency} onChange={(e) => {
            setTotalValid(true);
            setVatValid(true);
            change({ ...bill, currency: e.target.value as CurrencyCode, total: 0, vatMinor: null });
          }}>
            {currencyOptions.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
          </select>
        </label>
        <Money key={bill.currency} label={t("Invoice total including VAT")} positive
          value={bill.total} currency={bill.currency} onValidityChange={setTotalValid}
          set={(total) => change({ ...bill, total, vatMinor: includedVat(total, bill.kind) })} />
      </div>
      <label>
        {t("Type of income")}
        <select required value={bill.kind} onChange={(e) => {
          const kind = e.target.value as IncomeType;
          setVatValid(true);
          change({ ...bill, kind, vatMinor: includedVat(bill.total, kind) });
        }}>
          <option value="" disabled>{t("Select…")}</option>
          {incomeTypes.map((k) => <option key={k} value={k}>{t(directTypes[k])}</option>)}
        </select>
      </label>
      {bill.kind === "export" && <ExportHelp />}
      {bill.kind && bill.status === "REGULAR" && calculated !== null && (
        <IncomeVat key={bill.kind + bill.currency} amount={bill.total} currency={bill.currency}
          kind={bill.kind} value={bill.vatMinor} valid={setVatValid}
          set={(vatMinor) => change({ ...bill, vatMinor })} />
      )}
      {vatValid && badTax && bill.status === "REGULAR" && <small className="posting-warning">{t("Check the VAT amount and category.")}</small>}
      {bill.kind && (bill.kind === "small" ? bill.status !== "SMALL_BUSINESS" : bill.status !== "REGULAR") &&
        <small className="posting-warning">{t("Check the type of income and your VAT status under Advanced settings.")}</small>}
      <IncomeStatus current={data.status} status={bill.status} set={(status) => {
        setVatValid(true);
        manualStatus.current = true;
        change({ ...bill, status });
      }} />
      {file ? <ReceiptFile invoice file={file} remove={() => attach()} /> : (
        <label>
          {t("Original invoice PDF (optional)")}
          <input type="file" accept=".pdf,application/pdf" onChange={(e) => {
            const chosen = e.target.files?.[0];
            const invalid = !!chosen && (!/\.pdf$/i.test(chosen.name) || !chosen.size || chosen.size > 10485760);
            reject(invalid);
            if (invalid) e.target.value = "";
            else attach(chosen);
          }} />
          {badFile && <small role="alert">{t("Choose one PDF up to 10 MB.")}</small>}
        </label>
      )}
    </>
  );
}

export function ExternalDetails({ invoice, data }: { invoice: ExternalInvoice; data: Finance }) {
  const { t, formatDay, formatRate } = useLanguage();
  const file = data.ledger.documents.find((doc) => doc.id === invoice.documentId);
  return (
    <div className="finance-info">
      <strong>{t("Invoice issued elsewhere")} · {invoice.client}</strong>
      <div>{t("Issue date")} · {formatDay(invoice.date)}</div>
      <div>{t(directTypes[invoice.kind])} · {formatRate(invoice.total, invoice.currency)}</div>
      {invoice.vatMinor !== null && <div>{t("VAT")} · {formatRate(invoice.vatMinor, invoice.currency)}</div>}
      {file && <ReceiptFile invoice file={file} />}
      <small>{t("To correct the original invoice details, unlink this payment and record it again.")}</small>
    </div>
  );
}
