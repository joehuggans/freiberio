# Full-year tax regression plan

**Planned work.** Freiberio currently previews selected confirmed 2026 records. The existing [tax history tests](../tests/tax-history.test.ts) check specific examples and unsupported years. The full-year scenarios and the additional CI requirements below are proposals. See the [release plan](development-backlog.md#release-plan) and [tax-year checklist](accounting.md#adding-a-tax-year).

**Ziel.** Nach jeder Änderung sollen dieselben fiktiven Geschäftsjahre erneut durchlaufen werden. Für jedes freigegebene Steuerjahr vergleichen wir die Umsatzsteuer-Voranmeldungen, die Umsatzsteuer-Jahreserklärung und die Anlage EÜR mit unabhängig berechneten Sollwerten. Bisher gibt es nur eine Vorschau für ausgewählte Fälle aus 2026. Die Jahrestests und die Berechnungen für 2027 sind geplant.

## Run after every change

A simulated year advances by dated business events. It needs no waiting, network access, live rates, production data or real filing.

| When | Required coverage once implemented |
| --- | --- |
| Local development | Include every deterministic full-year case in `npm test`. Allow a developer to rerun one failing profile, year and revision for diagnosis. Run the full set before merging. |
| Every push and pull request | Run the same financial suite for every supported year and retained revision, including changes outside accounting. Require a passing result on the exact commit before merge. Fail if a required profile, period, expected file or year is missing or skipped. |
| Scheduled and before release | Replay representative years through the actual English and German UI, local email, disposable database and encrypted storage. Add the long-running recovery, concurrency, accessibility and performance checks. Block release on unexplained differences. |

[CI today](../.github/workflows/checks.yml) runs `npm test` on pull requests, pushes to `main`, version tags, published releases and manual runs. Add branch push coverage when the suite lands. Measure runtime and split by profile or year across workers if needed. Keep the financial checks on every change.

## What to build first

1. **Start with one small, auditable year.** Write out the fictional source documents, bank rows and expected amounts in the [worked example](#worked-example-for-2026). Have a second person verify the arithmetic and a German tax professional review the assumptions before accepting the baseline.
2. **Replay the work in order.** Use the same local [workspace operations](../src/lib/vault/data.ts) as the unlocked app. Set up a profile, create projects, enter time, issue invoices, import statements, attach evidence, match payments and confirm records. Never insert final tax postings to make a test pass.
3. **Compare at each checkpoint.** Check monthly activity, each applicable VAT period, year end and the following January. Reconcile invoices, payment allocations, expense balances and outstanding work before comparing [worksheet fields](#what-to-compare). Introduce one known error in a test copy to prove the comparison catches it.
4. **Reopen the books.** Back up and restore at midyear and year end. Compare the restored results with an uninterrupted replay. Repeat selected journeys in a browser using generated test keys and fictional documents. Keep keys, decrypted records, evidence and authentication links out of logs and CI artifacts.
5. **Expand across profiles and years.** Keep small unit tests for precise failures. Add annual scenarios for interactions that only appear over time. Each regression found in practice gets a minimal fictional example and, where useful, a step in the relevant year.

## Worked example for 2026

**Proposed test data, pending review.** A self-employed architect in Germany uses EÜR, regular VAT and quarterly advance returns. The practice starts with no opening balances. Each month it completes one domestic service, issues the invoice and receives the full amount in that month. It also receives and pays one documented bill for €100 of project materials plus €19 VAT. Assume 19% VAT on every sale, full business use and full input VAT deduction in the same month. There are no other transactions or adjustments.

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

The official [2026 forms and guidance](accounting.md#form-definitions-and-assumptions) and [ELSTER's annual VAT instructions](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ust_ufa_50_2026) are the starting points for review. The example uses whole euros. Add separate cent-rounding cases before drawing conclusions about agreement between annual and period totals.

## Profiles to cover

Each case assumes an eligible professional activity under [§ 18(1) no. 1 EStG](https://www.gesetze-im-internet.de/estg/__18.html) in Germany using EÜR. A job title alone cannot establish professional or VAT status. Vary filing frequency, volume, clients and working patterns independently of profession.

| Fictional practice | Events to replay | What the case must catch |
| --- | --- | --- |
| Architect | Quarterly domestic billing and project materials | The worked example, tax payments and missing evidence |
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
