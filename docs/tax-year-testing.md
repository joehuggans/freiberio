# Full-year tax regression tests

**First case available.** The [architect's calendar](../tests/annual/architect-2026.yaml) covers the active 2026 release, `DE-2026.2`. The [expected figures](../tests/annual/architect-2026-expected.yaml) are calculated separately from Freiberio. Independent review of the arithmetic and professional review of the assumptions remain open. See the [release plan](development-backlog.md#release-plan) and [tax-year checklist](accounting.md#adding-a-tax-year).

**Jahrestest 2026.** Der erste Test begleitet ein fiktives Architekturbüro von Dezember 2025 bis Januar 2027. Er prüft die vier Umsatzsteuer-Voranmeldungen, die Umsatzsteuer-Jahreserklärung und die Anlage EÜR. Mit `npm run test:annual:show -- --locale=de` lassen sich die Rechnungsfreigabe und die Steuerübersicht im Browser verfolgen. Die übrigen Vorgänge laufen im Hintergrund. Die unabhängige fachliche Prüfung der Annahmen steht noch aus. Für 2027 gibt es weiterhin keine Steuerberechnung.

## Run after every change

The [financial tests](../tests/annual.test.ts) use a controlled clock. The [practice driver](../tests/annual/practice.ts) advances it before each operation and rejects events out of order. Both runs use the same [local workspace operations](../src/lib/vault/data.ts) as the unlocked app. They need no live rates, production data or real filing.

| When | Coverage |
| --- | --- |
| Local development | `npm test` includes the year. Run `npm run test:annual` in isolation or `npm run test:annual:watch` to rerun on source and test edits. |
| Every branch push and pull request | [CI](../.github/workflows/checks.yml) runs the financial suite and the [browser replay](testing.md#accounting-regression-coverage) in English and German. The same workflow covers version tags, releases and manual runs. |
| Before release, still planned | Require a passing result on the exact commit before merge. Run longer full-app journeys with local email, disposable database and encrypted storage. Add recovery, concurrency, accessibility and performance checks. |

## Editing the architect year

Open [architect-2026.yaml](../tests/annual/architect-2026.yaml) and find the month you want to change. Choose an action and supply its details in YAML. For example, this software purchase in `variants.mixed` uses the same handler as the architect's project materials.

```yaml
- at: 2026-01-11 07:10
  action: purchase
  category: software
  reference: app
  supplier: 'Test; "Studio" & Office'
  net: 50
  vat: 9.50
  receipt: true
```

Keep actions in time order in UTC. The visible replay shows Berlin time. Use a unique `reference` for every bank transaction. Enter amounts in euros with a decimal point and at most two decimal places. The [loader](../tests/annual/scenario.ts) converts them to integer cents. This calendar uses one project, one invoice and one full EUR settlement per month.

| Action | What to set |
| --- | --- |
| `purchase` | Choose a [selectable category](../src/lib/expense-categories.ts) such as `materials`, `software` or `reading`. Historical `stock` is excluded. Enter the supplier, net price and **VAT amount in euros**. The bank debit is their sum. `vatTreatment` defaults to `standard`. Use `reduced` for 7% or `exempt`, `small` or `private` for zero VAT. |
| `work` | Set a project from the client list and a duration in `hours`. The timer records the visit. An optional `description` overrides the practice's default service. |
| `draft-invoice` | Group visits by `project` (default) or set `groupBy: entry` for separate lines. Optional `client` must match the project. Set `notes` or override the invoice rate with `vatPercent`. The worked example assumes 19% on all sales. |
| `receive-payment` | Enter the fictional bank credit as `amount`, independently of the invoice calculation. Optional `invoice` checks the issued number. Check the amount again if hours or rates change. |
| `pay-tax` | Set `type: vat` with a `period` such as `Q1`, or `type: personal` without a period. Enter the amount paid. |
| `import-statement` | Import that month's transactions using the practice's account or override `account`. Set `includePreviousPayment: true` to repeat the previous credit on the same account. Each bank action can supply a statement `description`. |

Add as many purchases and tax payments as needed before the import. After import, use one `confirm-expenses` for the month's purchases and one `classify-taxes` if there were tax payments. Purchases include an encrypted receipt by default. With `receipt: false`, a purchase that needs evidence stays in review. Supply `asset` details for equipment that requires them. For `homeRent`, use `vatTreatment: exempt` and supply `rentPeriod` and `rentDueDate` when needed. The usual expense confirmation rules apply.

Run `ddev npm run test:annual` or `npm run test:annual`. Check differences against the fictional records and the [worked example](#worked-example-for-2026). The [expected results](../tests/annual/architect-2026-expected.yaml) have their own journal. Match each `source` to its bank reference and independently calculate the EÜR `field`, deduction and input VAT for `purchases`, the field and amount for `taxPayments`, and the affected totals. Never copy the app's output into the expectations.

The additional financial run under `variants.mixed` adds software, a book, insurance, a laptop and a personal tax payment to the same calendar. The separate `mixed` expectations add €1,110 in deductions and €200.90 in input VAT. Annual VAT falls to €3,561.10 and profit to €19,857.10. The personal payment leaves profit unchanged. A separate billing check uses `januaryLines` to verify each visit when January's invoice has two lines.

Both drivers use the same [action handlers](../tests/annual/run-scenario.ts). The browser receives the validated calendar, while Playwright checks the visible results separately. When controls change, update the [browser steps](../tests/annual-browser.ts) or [component setup](../tests/annual/browser-page.tsx). Keep selectors and translated interface text out of the calendar.

**Jahresablauf bearbeiten.** In [architect-2026.yaml](../tests/annual/architect-2026.yaml) stehen die Tätigkeiten nach Monaten geordnet. Zeiten sind in UTC angegeben, Beträge in Euro mit Dezimalpunkt. Für Einkäufe wählst du bei `purchase` die Kategorie unter `category`. Trage in `net` den Nettobetrag und in `vat` den Umsatzsteuerbetrag in Euro ein. Bei `receipt: false` fehlt der Beleg. Einkäufe mit Belegpflicht bleiben dann offen. Unter `variants.mixed` findest du weitere Beispiele für den separaten Finanztest. Mit `groupBy: entry` rechnest du Einsätze einzeln ab. Bei `pay-tax` benötigt nur `type: vat` ein Quartal. Prüfe die getrennten [Sollwerte](../tests/annual/architect-2026-expected.yaml) anhand der Belege und der unabhängigen Berechnung.

## How the replay works

1. **Start empty.** Create the profile, three fictional clients and three projects. Each month record two timed visits at €250 per hour, group the completed work into a draft and issue an invoice. The two visits each last two, four, three and five hours in Q1 through Q4 respectively. Work and payments stay within the same Berlin day as their stated dates.
2. **Follow the money.** Attach an encrypted fictional XML receipt to each materials bill. Import a monthly CSV that overlaps the previous statement, check repeat previews, allocate payments and confirm the tax treatment. No test inserts final tax postings.
3. **Close each month.** Check billed time, invoice numbers, sales, settled balances, unreviewed records and cumulative EÜR. Check every quarter at close and again at year end. Compare field sets, amounts in cents, source references and recognition dates. A January 2027 review must still show the same 2026 results. Neither 2025 nor 2027 gets a worksheet.
4. **Reopen the books.** Repeat with in-memory encrypted backup and restore at the end of June and December. Check the whole workspace and receipt bytes before continuing from the restored state. Use fresh test keys for every replay. Keep keys, decrypted records and evidence out of logs and artifacts.
5. **Exercise the interface.** In [the browser](../tests/annual/browser-page.tsx), Playwright advances the clock between operations. It checks service and invoice dates, approves all twelve invoices with their PDF previews, opens the quarterly and annual worksheets and enters the declared advances. Other operations run directly through local code. A form redesign should usually affect only the [browser interactions](../tests/annual-browser.ts). Change the independent expectations only after reviewing a change in the facts or rules.

## Worked example for 2026

**Fictional data, pending review.** A self-employed architect in Germany uses EÜR, regular VAT and quarterly advance returns. The practice starts with no opening balances. Each month it completes one domestic service, issues the invoice and receives the full amount in that month. It also receives and pays one documented bill for €100 of project materials plus €19 VAT. Assume 19% VAT on every sale, full business use and full input VAT deduction in the same month. There are no other transactions or adjustments.

| 2026 | Net service fee each month | Quarterly net sales | Output VAT | Input VAT | VAT due |
| --- | ---: | ---: | ---: | ---: | ---: |
| Q1 | €1,000 | €3,000 | €570 | €57 | €513 |
| Q2 | €2,000 | €6,000 | €1,140 | €57 | €1,083 |
| Q3 | €1,500 | €4,500 | €855 | €57 | €798 |
| Q4 | €2,500 | €7,500 | €1,425 | €57 | €1,368 |
| Year | | €21,000 | €3,990 | €228 | €3,762 |

The statement shows VAT payments of €513 in April, €1,083 in July and €798 in October. Assume no further payment attributable to 2026 for EÜR, including under any year-end timing rule. The fourth advance is outstanding at year end. Test a January payment and its due date in a separate boundary case.

- **UStVA** — compare each quarter's taxable base (Kz 81), deductible input VAT (Kz 66) and calculated balance.
- **Annual VAT** — the taxable base (Kz 177) is €21,000 and input VAT (Kz 320) is €228. Output VAT less input VAT is €3,762. With the declared advance total left blank, the balance must be unknown. Supplying €3,762 as a separate declared amount gives €0. The €2,394 of bank payments must never populate that input.
- **Anlage EÜR** — receipts equal €21,000 net fees (Kz 112) plus €3,990 collected VAT (Kz 140). Expenses equal €1,200 materials (Kz 100), €228 paid input VAT (Kz 185) and €2,394 paid advances (Kz 186). Expected profit is **€24,990 − €3,822 = €21,168**. The difference from €19,800 of net fees less materials is €1,368.
- **Reconciliation** — all twelve invoices and twelve purchases are settled. The 27 statement entries include the three separate tax payments. Reimporting overlapping statements must leave every amount unchanged.

**Check that the test can fail.** In a separate variant, move the March materials purchase, supply, receipt of the invoice and payment together to April. Keep all other facts fixed. Q1 input VAT falls to €38 and VAT due rises to **€532**. Q2 input VAT rises to €76 and VAT due falls to **€1,064**. Annual VAT and EÜR profit stay the same. A comparison of annual totals alone would miss this change.

**Check exclusions.** The baseline pays the January bill on January 11. Moving it to January 5 must trigger the app's year-end review. Removing the December receipt must exclude that bill from the confirmed figures and withhold the annual balance until evidence is restored and the expense reconfirmed.

The official [2026 forms and guidance](accounting.md#form-definitions-and-assumptions) and [ELSTER's annual VAT instructions](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ust_ufa_50_2026) are the starting points for review. The example uses whole euros. Add separate cent-rounding cases before drawing conclusions about agreement between annual and period totals.

## Profiles to cover

Each case assumes an eligible professional activity under [§ 18(1) no. 1 EStG](https://www.gesetze-im-internet.de/estg/__18.html) in Germany using EÜR. A job title alone cannot establish professional or VAT status. Vary filing frequency, volume, clients and working patterns independently of profession.

| Fictional practice | Events to replay | What the case must catch |
| --- | --- | --- |
| Architect | Monthly domestic billing, quarterly VAT and project materials | The worked example, tax payments and missing evidence |
| Consulting engineer | Monthly VAT, retainer invoices for completed work, two EUR accounts, private transfers | Missing months, duplicate CSV rows, transfers counted as income |
| Translator | Domestic, EU business and non-EU engagements with explicit treatment | Incorrect place-of-supply assumptions, wrong form fields or VAT periods |
| Interpreter using the Kleinunternehmer scheme | Small invoices, foreign software services and a documented status change in a separate variant | Unwarranted input deduction, omitted reverse charge, retroactive changes to prior sales |
| Journalist | Separately reviewed 7% and 19% cases, external invoices, late payments and direct receipts | Rate mixing, duplicate revenue, confusion between service and payment dates |
| Independent artist | Irregular income, quiet months, materials, mixed professional use and equipment | Private share, immediate deduction versus depreciation and double counting |
| Lawyer | Instalments, grouped EUR credits, overpayment, cancellation and replacement | Rounding drift, unintended unlinking, missing credit or refund follow-up |
| Patent attorney | GBP invoice paid in EUR, bank fees, dated tax valuations, delayed or unavailable rate | Wrong rate direction, silent fallback and duplicated fee or receipt |
| Tax adviser | Dated profile changes, recurring rent, December service paid in January and an older encrypted backup | Year-end allocation, lost source dates, changed prior-year totals |
| Physician with a specifically exempt service | § 4 invoice, mixed taxable and exempt lines and an expense with other exemption status | Explicit exclusions and unresolved review. Keep [exempt services deferred](accounting.md#vat-exempt-professional-services). |

For the same practice, run variants with a quiet quarter, a midyear start, opening receivables or assets from the prior year and a payment after year end. Where applicable, compare VAT recognition on invoiced and received amounts (Soll- and Istversteuerung) using individually reviewed dates. Flag scenarios the app cannot represent. Do not infer the VAT recognition method from EÜR or the filing frequency.

Include negative cases alongside successful years. Test incomplete evidence, unsupported years, partial foreign settlements and other unsupported treatments. Specify whether the expected outcome is rejection, a saved record awaiting review, an excluded amount or an unavailable worksheet. Never treat an unsupported amount as a verified zero.

## What to compare

Keep three separately reviewable inputs for each scenario.

1. **Facts** — stable event labels, explicit dates, documents, business settings, invoice lines, currencies, statement IDs and manually supplied rates. Use a fixed Berlin calendar, synthetic identities and reproducible ordering. Include events from the preceding December and following January where relevant, giving a 14-month window. Run a longer case for asset carry-forwards.
2. **Expected results** — independent calculations in integer minor units with written assumptions, official sources, review date and reviewer approval. Key each result by scenario, tax year, rules revision, form, period and field identifier. Never derive expectations from Freiberio's mappings, calculators, rendered reports or a snapshot of the latest run. A change to an expectation requires a documented reason and independent review.
3. **Actual results** — inspect [source contributions](../src/lib/accounting.ts), [report totals](../src/lib/tax-overview.ts) and visible reports. Link generated IDs back to event labels. Compare complete field sets, signs, gross and net amounts, recognition dates, rounding, pending reasons and unsupported cases. Report the first failing event, field, expected amount, actual amount and difference.

For monthly filers compare twelve periods, for quarterly filers all four. For annual-only cases check that no advance worksheet is offered. Compare annual VAT and EÜR independently. Check blank versus zero, annual adjustments, form-specific rounding and declared advances separately. An annual total can hide two errors in different quarters.

Repeat after editing dates, reversing a payment, correcting an invoice, undoing an import and switching languages. Check that unrelated periods, historical invoice wording and prior confirmations remain intact. Once [submission tracking](accounting.md#implementation-sequence-for-submission-tracking) exists, prove that only a linked amendment can change a recorded submission's outcome.

## Reuse across years

Reuse the story and event types. Give each year its own dated facts, verified rates, thresholds, form fields, rounding rules, expected exclusions and totals. Explicitly review leap days, weekends, due dates and legal effective dates. Do not shift timestamps mechanically or select the machine's current year.

For each new year, follow [Adding a tax year](accounting.md#adding-a-tax-year). Maintain a coverage list of the expected combinations of profile, year, release and form. Check this list against the enabled releases so a missing year cannot silently drop out of CI. Keep the previous year's expected amounts unchanged alongside the candidate. When a year becomes supported, update only the availability expectations for that boundary and keep a separate test beyond the last enabled year.

If guidance changes retrospectively, retain the original expectation with its revision and add a reviewed comparison showing exactly what changed. A failing historical case blocks release until the discrepancy is explained. A passing suite demonstrates agreement with the reviewed examples, without certifying a complete tax return.
