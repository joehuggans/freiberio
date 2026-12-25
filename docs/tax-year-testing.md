# Full-year tax regression tests

Three fictional practices cover `DE-2026.2`. Each has a dated calendar and a separate journal of expected amounts. Independent review of the arithmetic and professional review of the assumptions remain open. See the [release plan](development-backlog.md#release-plan) and [tax-year checklist](accounting.md#adding-a-tax-year).

| 2026 practice | Inputs | Expected results | VAT periods |
| --- | --- | --- | --- |
| [Architect](#worked-example-for-2026) | [Calendar](../tests/annual/architect-2026.yaml) | [Journal](../tests/annual/architect-2026-expected.yaml) | Four quarters |
| [Consulting engineer](#consulting-engineer-in-2026) | [Calendar](../tests/annual/consulting-engineer-2026.yaml) | [Journal](../tests/annual/consulting-engineer-2026-expected.yaml) | Twelve months |
| [Web developer](#web-developer-in-2026) | [Calendar](../tests/annual/web-developer-2026.yaml) | [Journal](../tests/annual/web-developer-2026-expected.yaml) | Four quarters |

**Jahrestests 2026.** Die Tests begleiten drei fiktive Fälle aus Architektur, Ingenieurberatung und Webentwicklung von Dezember 2025 bis Januar 2027. Sie prüfen die vierteljährlichen bzw. monatlichen Umsatzsteuer-Voranmeldungen, die Umsatzsteuer-Jahreserklärung und die Anlage EÜR. Mit `npm run test:annual:show -- --profile=consulting-engineer --locale=de` lassen sich die Rechnungsfreigabe und die Steuerübersicht im Browser verfolgen. Die übrigen Vorgänge laufen im Hintergrund. Die unabhängige fachliche Prüfung der Annahmen steht noch aus. Für 2027 gibt es weiterhin keine Steuerberechnung.

## Run after every change

The [financial tests](../tests/annual.test.ts) use a controlled clock. The [practice driver](../tests/annual/practice.ts) advances it before each operation and rejects events out of order. Both runs use the same [local workspace operations](../src/lib/vault/data.ts) as the unlocked app. They need no live rates, production data or real filing.

| When | Coverage |
| --- | --- |
| Local development | `npm test` includes every practice for every enabled year. Run `npm run test:annual` in isolation or `npm run test:annual:watch` to rerun on source and test edits. |
| Every branch push and pull request | [CI](../.github/workflows/checks.yml) runs the financial suite and the [browser replay](testing.md#accounting-regression-coverage) in English and German. The same workflow covers version tags, releases and manual runs. |
| Before release, still planned | Require a passing result on the exact commit before merge. Run longer full-app journeys with local email, disposable database and encrypted storage. Add recovery, concurrency, accessibility and performance checks. |

## Expense category coverage

Run `npm run test:annual:coverage` for the full [report](../tests/annual/expense-coverage.ts). To focus on one practice, use `npm run test:annual:coverage -- --year=2026 --profile=architect --locale=en`. The output shows each year's rule revision, a breakdown by practice and any gaps grouped by expense type.

| Mark | Meaning |
| --- | --- |
| ✓ | The financial test checked the confirmed expenses against the expected results. This includes the mixed purchase variant and conversion fees created during settlement. |
| R | A test confirmed an expected restriction or review, such as a missing receipt or a payment that triggers year-end review. |
| ✓ R | Both outcomes were tested for that category. |
| — | The practice has no annual check for this category. Categories missing from all selected practices appear together below the table. |

The denominator comes from the [selectable categories](../src/lib/expense-categories.ts). New categories appear automatically. Historical stock is excluded. Either outcome counts towards coverage. Twelve purchases of the same kind count once. When two practices test the same category, each gets credit and the annual total counts it once. Gaps help plan future scenarios and do not fail the build. A covered category can still have untested combinations of VAT, business use, timing or evidence. Independent review remains open.

Successful full financial runs, including `npm test`, write `coverage/annual-expenses.en.md` and `coverage/annual-expenses.de.md`. These local files are ignored by Git. The Checks workflow includes both languages in the job summary. A subset run prints its own results and leaves the full reports in place. If a contributing test fails or is skipped, any existing files still describe the last successful full run.

Base years contribute their confirmed ledger items after the financial and restore checks. For an additional [variant](../tests/annual/regressions-2026.ts), use `expenseTest` and return the verified expenses or the category of the expected restriction after asserting the outcome. A calendar entry alone earns no coverage. The browser replays and ordinary unit tests do not add to these figures.

**Ausgabenkategorien prüfen.** Mit `npm run test:annual:coverage -- --locale=de` erhältst du den Bericht auf Deutsch. ✓ steht für geprüfte Buchungen, R für eine erwartete Einschränkung oder einen Prüfbedarf. Beide Ergebnisse können bei derselben Kategorie auftreten. Die Jahresübersicht zählt jede Kategorie nur einmal und zeigt die Lücken nach Gruppen. Mit `--year=2026 --profile=architect` kannst du den Bericht auf das Architekturbüro eingrenzen.

## Adding a practice

1. For each enabled year, place `<profile>-<year>.yaml` and `<profile>-<year>-expected.yaml` together in [tests/annual](../tests/annual/). The [loader](../tests/annual/suite.ts) discovers pairs automatically. Add the profile to `requiredProfiles` to guard against deletion of all its files. Both files need the same `profile` and `year`. Supply the English and German display titles in the calendar and the reviewed rule revision in the journal. The architect's `variants` are optional for other profiles.
2. Enter each client's project and record work, draft and issue events in order. Finish one project's invoice before starting another. Repeat for as many invoices as needed. For a late payment, use the number of the previously issued invoice. Split receipts have distinct bank references. Keep one `close-month` per month, include `restore-backup` in June and December and finish with `review-year` in the following January.
3. Group the journal's `months` by issue month. Each month has a cumulative EÜR `yearToDate` and an `invoices` list. Under each invoice record all its `payments`, even those received later. Enter each payment's net amount, VAT, bank date (`paid`) and independently chosen `vatDate`. The default rate comes from the year's test reference. In 2026 use `rate: 7` for a reduced-rate sale or `rate: 0` for the UK case. Supply `periods` for Q1 through Q4 or quoted month identifiers `"01"` through `"12"`, plus annual VAT and EÜR fields and totals.
4. Run `npm run test:annual` and `npm run test:annual:browser`. The latter runs every pair in both languages by default. To watch one practice, use `npm run test:annual:show -- --profile=consulting-engineer --locale=en`.

The current drivers cover regular VAT, domestic EUR sales and [UK business services billed in GBP](#web-developer-in-2026). Each client has one project and each bank credit pays one invoice. Each invoice must be settled by year end. The calendar can vary the number of clients, invoices, instalments, accounts and transfers. Split receipts are available for EUR invoices. The GBP case requires one full settlement, conversion on receipt and a known GBP fee. Other foreign settlements and tax status changes need further handlers and checks.

**Weitere Fälle anlegen.** Lege unter `tests/annual` für jedes freigeschaltete Steuerjahr je eine Datei für den Ablauf und die Sollwerte ab. Beide Testläufe erkennen die Dateipaare automatisch. Die Rechnungen stehen im Ausstellungsmonat, ihre Zahlungen jeweils mit eigenem Belegverweis, Zahlungsdatum und Umsatzsteuerdatum unter `payments`. Verwende für monatliche Voranmeldungen die Schlüssel `"01"` bis `"12"`.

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

Keep actions in time order in UTC. The visible replay shows Berlin time. Use a unique `reference` for every bank transaction. Enter amounts with a decimal point and at most two decimal places. The architect uses EUR throughout. The [loader](../tests/annual/scenario.ts) converts amounts to integer minor units. This calendar uses one project, one invoice and one full EUR settlement per month.

| Action | What to set |
| --- | --- |
| `purchase` | Choose a [selectable category](../src/lib/expense-categories.ts) such as `materials`, `software` or `reading`. Historical `stock` is excluded. Enter the supplier, net price and **VAT amount in euros**. The bank debit is their sum. `vatTreatment` defaults to `standard`. Use `reduced` for 7% or `exempt`, `small` or `private` for zero VAT. |
| `work` | Set a project from the client list and a duration in `hours`. The timer records the visit. An optional `description` overrides the practice's default service. |
| `draft-invoice` | Group visits by `project` (default) or set `groupBy: entry` for separate lines. Optional `client` must match the project. Set `notes` or override the invoice rate with `vatPercent`. The worked example assumes 19% on all sales. |
| `receive-payment` | Enter the fictional bank credit as `amount`, independently of the invoice calculation. Supply `invoice` for an earlier invoice or when there are several. Repeat for each instalment. Use the same `reference` in `match-payment` and `confirm-sale` if the month has multiple credits. |
| `pay-tax` | Set `type: vat` with a `period` such as `Q1` or `"01"`, or `type: personal` without a period. Enter the amount paid. |
| `transfer` | Set `from`, `to` and a positive `amount`. Use `private` for an owner contribution or withdrawal. A transfer between business accounts creates `-out` and `-in` references. Import both accounts and use `classify-transfers`. |
| `import-statement` | Set the same `account` on a transaction and its statement. Both default to the practice's bank account. Set `includePreviousPayment: true` to repeat the previous invoice credit on the same account. Each bank action can supply a statement `description`. |

Add as many purchases and tax payments as needed before the import. After import, use one `confirm-expenses` for the month's purchases and one `classify-taxes` if there were tax payments. Purchases include an encrypted receipt by default. With `receipt: false`, a purchase that needs evidence stays in review. Supply `asset` details for equipment that requires them. For `homeRent`, use `vatTreatment: exempt` and supply `rentPeriod` and `rentDueDate` when needed. The usual expense confirmation rules apply.

Run `ddev npm run test:annual` or `npm run test:annual`. Check differences against the fictional records and the [worked example](#worked-example-for-2026). The [expected results](../tests/annual/architect-2026-expected.yaml) have their own journal. Match each `source` to its bank reference and independently calculate the EÜR `field`, deduction and input VAT for `purchases`, the field and amount for `taxPayments`, and the affected totals. Never copy the app's output into the expectations.

The additional financial run under `variants.mixed` adds software, a book, insurance, a laptop and a personal tax payment to the same calendar. The separate `mixed` expectations add €1,110 in deductions and €200.90 in input VAT. Annual VAT falls to €3,561.10 and profit to €19,857.10. The personal payment leaves profit unchanged. A separate billing check uses `januaryLines` to verify each visit when January's invoice has two lines.

Both drivers use the same [action handlers](../tests/annual/run-scenario.ts). The browser receives the validated calendar, while Playwright checks the visible results separately. When controls change, update the [browser steps](../tests/annual-browser.ts) or [component setup](../tests/annual/browser-page.tsx). Keep selectors and translated interface text out of the calendar.

**Jahresablauf bearbeiten.** In [architect-2026.yaml](../tests/annual/architect-2026.yaml) stehen die Tätigkeiten nach Monaten geordnet. Zeiten sind in UTC angegeben, Beträge in Euro mit Dezimalpunkt. Für Einkäufe wählst du bei `purchase` die Kategorie unter `category`. Trage in `net` den Nettobetrag und in `vat` den Umsatzsteuerbetrag in Euro ein. Bei `receipt: false` fehlt der Beleg. Einkäufe mit Belegpflicht bleiben dann offen. Unter `variants.mixed` findest du weitere Beispiele für den separaten Finanztest. Mit `groupBy: entry` rechnest du Einsätze einzeln ab. Bei `pay-tax` benötigt nur `type: vat` einen Monat oder ein Quartal. Verwende bei `transfer` für private Einlagen oder Entnahmen das Gegenkonto `private`. Prüfe die getrennten [Sollwerte](../tests/annual/architect-2026-expected.yaml) anhand der Belege und der unabhängigen Berechnung.

## How the replay works

1. **Start empty.** Create the profile, clients and projects. Start and stop timers, prepare drafts from the recorded hours and issue invoices. Work and payments stay within the same Berlin day as their stated dates.
2. **Follow the money.** Attach an encrypted fictional XML receipt to each documented purchase. Import separate CSVs per account with overlapping credits, check repeat previews, allocate payments and confirm the tax treatment. No test inserts final tax postings.
3. **Close each month.** Check billed time, invoice numbers, sales, settled and outstanding balances, unreviewed records and cumulative EÜR. Check each VAT period at close and again at year end. Compare field sets, amounts in cents, source references and recognition dates. In January, repeat the review for the year just closed. Adjacent years without a calculator must have no VAT worksheets or EÜR totals.
4. **Reopen the books.** Repeat with in-memory encrypted backup and restore at the end of June and December. Check the whole workspace and receipt bytes before continuing from the restored state. After the January review, the financial test also imports a separate unclassified January credit and restores the combined books. The credit must remain open and all previous-year results must stay unchanged. Use fresh test keys for every replay. Keep keys, decrypted records and evidence out of logs and artifacts.
5. **Exercise the interface.** In [the browser](../tests/annual/browser-page.tsx), Playwright advances the clock between operations. It checks service and invoice dates, approves each invoice with its PDF preview, enters GBP fees when applicable, checks warnings for open invoices, opens the periodic and annual worksheets and enters the declared advances. Other operations run directly through local code. A form redesign should usually affect only the [browser interactions](../tests/annual-browser.ts). Change the independent expectations only after reviewing a change in the facts or rules.

## Worked example for 2026

**Fictional data, pending review.** A self-employed architect in Germany uses EÜR, regular VAT and quarterly advance returns. The practice starts with no opening balances. Each month it records two visits at €250 per hour. Each visit lasts two, four, three and five hours in Q1 through Q4 respectively. It completes one domestic service, issues the invoice and receives the full amount in that month. It also receives and pays one documented bill for €100 of project materials plus €19 VAT. Assume 19% VAT on every sale, full business use and full input VAT deduction in the same month. There are no other transactions or adjustments.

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

## Consulting engineer in 2026

**Fictional assumptions, pending review.** The engineer files [monthly](https://www.gesetze-im-internet.de/ustg_1980/__18.html) and has permission to use [cash-basis VAT](https://www.gesetze-im-internet.de/ustg_1980/__20.html). In this example the [VAT date](https://www.gesetze-im-internet.de/ustg_1980/__13.html) and the [EÜR receipt date](https://www.gesetze-im-internet.de/estg/__11.html) both follow each payment. These are separate inputs. Assume domestic services at 19%, full [input VAT deduction](https://www.gesetze-im-internet.de/ustg_1980/__15.html) on documented software subscriptions, no prior-year amounts and no additional payments attributable to 2026 under year-end rules.

The first client pays 12 × 30 hours × €150 = €54,000 net for completed work. The second client pays for six inspections totalling 33 hours × €150 = €4,950 net. The €1,428 May invoice is paid in two instalments of €357 in May and €1,071 in June. The June inspection remains outstanding through the encrypted restore and is paid in July. The monthly figures below use receipt dates.

| Month | Net fees received | Output VAT | Input VAT | VAT due |
| --- | ---: | ---: | ---: | ---: |
| January | €4,500 | €855 | €19 | €836 |
| February | €5,100 | €969 | €19 | €950 |
| March | €4,500 | €855 | €19 | €836 |
| April | €5,400 | €1,026 | €19 | €1,007 |
| May | €4,800 | €912 | €19 | €893 |
| June | €5,400 | €1,026 | €19 | €1,007 |
| July | €5,250 | €997.50 | €19 | €978.50 |
| August | €4,500 | €855 | €19 | €836 |
| September | €4,500 | €855 | €19 | €836 |
| October | €5,550 | €1,054.50 | €19 | €1,035.50 |
| November | €4,500 | €855 | €19 | €836 |
| December | €4,950 | €940.50 | €19 | €921.50 |
| **2026** | **€58,950** | **€11,200.50** | **€228** | **€10,972.50** |

- **Annual VAT** comes to €58,950 × 19% − €228 = **€10,972.50**. Entering all [declared advances](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ust_ufa_50_2026) leaves €0. The eleven bank payments total €10,051. Using them alone would leave €921.50.
- **Anlage EÜR** profit is **€58,671.50**. Subtract €1,200 in subscriptions, €228 in input VAT and €10,051 in paid advances from €70,150.50 gross receipts. The [withdrawals and contributions](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_euer_ufa_77_2026) of €2,300 and €1,000 appear separately in fields 122 and 123. Neither changes profit.
- **Reconciliation** covers 18 invoices, 19 credits, 12 purchases, 11 tax payments and five transfer rows across two accounts. Both legs of the €1,500 internal transfer stay out of all tax fields. Repeated credits in overlapping statements must leave exactly 47 rows.
- **Failure checks** move the July inspection receipt's VAT date to June. The taxable base shifts by €750 in both months while the annual totals stay unchanged. A second check reduces the May instalment by one cent and must identify the short payment.

**Ingenieurbüro 2026.** Für diesen Testfall gelten monatliche Voranmeldungen und eine genehmigte Istversteuerung. Beide Teilzahlungen der Mai-Rechnung zählen jeweils im Monat des Zahlungseingangs. Die Juni-Rechnung bleibt bei der Wiederherstellung offen und wird im Juli bezahlt. Die Jahresumsatzsteuer vor Anrechnung der Vorauszahlungen beträgt 10.972,50 €, der EÜR-Gewinn 58.671,50 €. Private Einlagen, Entnahmen und die Umbuchung zwischen den beiden Geschäftskonten verändern den Gewinn nicht.

## Web developer in 2026

**Fictional assumptions, pending review.** A German practice using EÜR and regular VAT provides completed web development services to three UK business customers. Assume the services fall under [§ 3a(2) UStG](https://www.gesetze-im-internet.de/ustg_1980/__3a.html) and the recipients use them at their UK establishments. Each invoice uses the explicit `OUTSIDE_GERMANY` reason. Neither billing currency nor country alone determines that choice. This case assumes no German VAT on the services or the bank's separately documented conversion fees. There are no other purchases or tax payments.

The [calendar](../tests/annual/web-developer-2026.yaml) bills 395 hours at £80, totalling £31,600 across 12 GBP invoices. One EUR statement account receives a single net credit for each invoice. The bank deducts the charge in pounds before exchanging the remainder. Payment, conversion and credit occur on the same day. The test only imports the EUR amount and enters the fee separately in the [conversion form](../src/components/payment-conversion.tsx). The fee expense needs separate confirmation that its statement was retained. It consumes no additional bank debit.

| January action | What the test records |
| --- | --- |
| `receive-payment` | `amount: 2778.20` is the net EUR bank credit for a £2,400 invoice. |
| `match-payment` | `feeGbp: 5.00` leaves £2,395 to convert. The implied bank rate is €2,778.20 ÷ £2,395 = €1.16 per pound. |
| `confirm-sale` | The [same-day receipt valuation](accounting.md#confirming-a-gbp-receipt-in-2026) is £2,400 × 1.16 = €2,784. The calendar's `vatGbpPerEur` entry for `"2026-01"` gives £2,400 ÷ 0.85 = €2,823.53 for the service month. |
| `confirm-fee` | `statementKept: true` confirms evidence for the £5 expense. Its EUR value is €2,784 − €2,778.20 = €5.80. |

The [expected journal](../tests/annual/web-developer-2026-expected.yaml) uses the invoice currency for `net` and `vat`. For each conversion, round the gross EUR receipt to cents once after multiplying the net credit by the ratio of invoiced pounds to exchanged pounds. Subtract the net credit to obtain the EUR fee. A one-penny fee error can leave net profit unchanged, so the test checks both gross income and fees separately.

- **Anlage EÜR** shows €36,677.90 in receipts (Kz 103) and €87.20 in charges (Kz 183) for £75.12 in fees. Profit is **€36,590.70**, the sum of the 12 net bank credits.
- **VAT** uses synthetic service-month quotes for reproducibility. Actual currency valuation needs separate review under [§ 16(6) UStG](https://www.gesetze-im-internet.de/ustg_1980/__16.html). The [quarterly amounts](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ustva_2026) in Kz 45 are €9,815.67, €9,314.01, €8,425.75 and €9,294.87. The [annual amount](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ust_ufa_50_2026) in Kz 205 is €36,850.30. German VAT due is €0. The assertions compare the underlying entries in cents.

**Webentwicklung 2026.** Drei britische Geschäftskunden erhalten Rechnungen in GBP. Auf dem einzigen Eurokonto erscheint jeweils nur die Gutschrift nach Abzug der Gebühr. Der Test trägt die Umrechnungsgebühr in GBP ein und bestätigt den separat aufbewahrten Nachweis. Die EÜR erfasst die Einnahmen vor Gebühren und zieht die Gebühren einmal ab. Für die Umsatzsteuer gelten eigene fiktive Monatskurse. Mit `npm run test:annual:show -- --profile=web-developer --locale=de` lässt sich der Ablauf verfolgen.

## Profiles to cover

Each case assumes an eligible professional activity under [§ 18(1) no. 1 EStG](https://www.gesetze-im-internet.de/estg/__18.html) in Germany using EÜR. A job title alone cannot establish professional or VAT status. Vary filing frequency, volume, clients and working patterns independently of profession.

| Fictional practice | Events to replay | What the case must catch |
| --- | --- | --- |
| Architect | Monthly domestic billing, quarterly VAT and project materials | The worked example, tax payments and missing evidence |
| Consulting engineer | Monthly VAT, retainer invoices for completed work, two EUR accounts, private transfers | Missing months, duplicate CSV rows, transfers counted as income |
| Web developer | UK business clients, GBP invoices, one EUR account and fees deducted in GBP | Net credits counted twice, lost fees and confusion between VAT and settlement rates |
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

The [suite](../tests/annual/suite.ts) reads the enabled years and revisions from the [production registry](../src/lib/tax-rules.ts). It checks every required and discovered practice against every enabled year before applying local filters. Both drivers reject missing pairs, wrong revisions and unsupported years. Only 2026 is enabled. The [parser tests](../tests/annual.test.ts) use fictional years and field numbers in memory without registering any tax rules.

1. Follow [Adding a tax year](accounting.md#adding-a-tax-year). Prepare `tests/annual/years/<year>.yaml` with that year's revision, VAT rates and field numbers for UStVA, USt 2 A and EÜR. See the [2026 reference](../tests/annual/years/2026.yaml). Enter these independently from the forms. Keep purchase, tax payment and transfer fields in the individual journals.
2. Add a dated [calendar and journal](#adding-a-practice) for each practice. For sterling sales, supply fictional `vatGbpPerEur` quotes keyed by the VAT date's `YYYY-MM`. A missing month fails the test. The browser receives only the calendar. The separate journal supplies every expected amount.
3. When enabling the reviewed release, run `npm test` and `npm run test:annual:browser` without filters to cover all years. Keep the prior examples and the [2026 failure cases](../tests/annual/regressions-2026.ts). Update fixed availability assertions in the [history tests](../tests/tax-history.test.ts) and retain coverage beyond the last enabled year.

For a focused run, use `npm run test:annual -- --year=2026 --profile=web-developer`. Either filter also works on its own. The [browser commands](testing.md#accounting-regression-coverage) accept both filters and `--locale=en` or `--locale=de`.

**Steuerjahre auswählen.** Mit `npm run test:annual:show -- --year=2026 --profile=architect --locale=de` siehst du den Ablauf für das Architekturbüro. Ohne Filter laufen alle Fälle für alle freigeschalteten Jahre. Für jedes Jahr sind eigene Steuersätze, Kennzahlen und unabhängig berechnete Sollwerte erforderlich. Der Finanztest prüft nach der Wiederherstellung, dass eine offene Gutschrift im Januar die Vorjahreswerte unverändert lässt. Für 2027 bleiben die Steuerberechnungen gesperrt.

If guidance changes retrospectively, retain the original expectation with its revision and add a reviewed comparison showing exactly what changed. A failing historical case blocks release until the discrepancy is explained. A passing suite demonstrates agreement with the reviewed examples, without certifying a complete tax return.
