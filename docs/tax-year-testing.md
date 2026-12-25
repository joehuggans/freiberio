# Full-year tax regression tests

Eleven fictional practices cover `DE-2026.2`. Each has a dated calendar and a separate journal of expected amounts. Independent review of the arithmetic and professional review of the assumptions remain open. See the [release plan](development-backlog.md#release-plan) and [tax-year checklist](accounting.md#adding-a-tax-year).

| 2026 practice | Inputs | Expected results | VAT periods |
| --- | --- | --- | --- |
| [Architect](#worked-example-for-2026) | [Calendar](../tests/annual/professions/architect-2026.yaml) | [Journal](../tests/annual/professions/architect-2026-expected.yaml) | Four quarters |
| [Consulting engineer](#consulting-engineer-in-2026) | [Calendar](../tests/annual/professions/consulting-engineer-2026.yaml) | [Journal](../tests/annual/professions/consulting-engineer-2026-expected.yaml) | Twelve months |
| [Web developer](#web-developer-in-2026) | [Calendar](../tests/annual/professions/web-developer-2026.yaml) | [Journal](../tests/annual/professions/web-developer-2026-expected.yaml) | Four quarters |
| [Translator](#translator-in-2026) | [Calendar](../tests/annual/professions/translator-2026.yaml) | [Journal](../tests/annual/professions/translator-2026-expected.yaml) | Four quarters |
| [Journalist](#journalist-in-2026) | [Calendar](../tests/annual/professions/journalist-2026.yaml) | [Journal](../tests/annual/professions/journalist-2026-expected.yaml) | Four quarters |
| [Independent artist](#artist-in-2026) | [Calendar](../tests/annual/professions/artist-2026.yaml) | [Journal](../tests/annual/professions/artist-2026-expected.yaml) | Four quarters |
| [Interpreter](#interpreter-in-2026) | [Calendar](../tests/annual/professions/interpreter-2026.yaml) | [Journal](../tests/annual/professions/interpreter-2026-expected.yaml) | No VAT worksheets |
| [Lawyer](#lawyer-in-2026) | [Calendar](../tests/annual/professions/lawyer-2026.yaml) | [Journal](../tests/annual/professions/lawyer-2026-expected.yaml) | Four quarters |
| [Patent attorney](#patent-attorney-in-2026) | [Calendar](../tests/annual/professions/patent-attorney-2026.yaml) | [Journal](../tests/annual/professions/patent-attorney-2026-expected.yaml) | Four quarters |
| [Tax adviser](#tax-adviser-in-2026) | [Calendar](../tests/annual/professions/tax-adviser-2026.yaml) | [Journal](../tests/annual/professions/tax-adviser-2026-expected.yaml) | Four quarters |
| [Physician · expert reports](#physician-in-2026) | [Calendar](../tests/annual/professions/physician-2026.yaml) | [Journal](../tests/annual/professions/physician-2026-expected.yaml) | Four quarters |

**Jahrestests 2026.** Die Tests begleiten elf fiktive Berufsfälle von Dezember 2025 bis Januar 2027. Sie prüfen die Anlage EÜR und, soweit vorgesehen, die monatlichen oder vierteljährlichen Umsatzsteuer-Voranmeldungen und die Umsatzsteuer-Jahreserklärung. Mit `npm run test:annual:show -- --profile=consulting-engineer --locale=de` lassen sich die Rechnungsfreigabe und die Steuerübersicht im Browser verfolgen. Die übrigen Vorgänge laufen im Hintergrund. Die unabhängige fachliche Prüfung der Annahmen steht noch aus. Für 2027 gibt es weiterhin keine Steuerberechnung.

## Run after every change

The [financial tests](../tests/annual/annual.test.ts) use a controlled clock. The [practice driver](../tests/annual/practice.ts) advances it before each operation and rejects events out of order. Both runs use the same [local workspace operations](../src/lib/vault/data.ts) as the unlocked app. They need no live rates, production data or real filing.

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

All 84 selectable categories appear in the 2026 suite. The journals verify postings for 68. Another 16 are covered only by tests that verify the app requires review. Project materials and chamber fees have both outcomes. A complete category count says nothing about untested combinations or the accuracy of the assumptions.

The denominator comes from the [selectable categories](../src/lib/expense-categories.ts). New categories appear automatically. Historical stock is excluded. Either outcome counts towards coverage. Twelve purchases of the same kind count once. When two practices test the same category, each gets credit and the annual total counts it once. Gaps help plan future scenarios and do not fail the build. A covered category can still have untested combinations of VAT, business use, timing or evidence. Independent review remains open.

Successful full financial runs, including `npm test`, write `coverage/annual-expenses.en.md` and `coverage/annual-expenses.de.md`. These local files are ignored by Git. The Checks workflow includes both languages in the job summary. A subset run prints its own results and leaves the full reports in place. If a contributing test fails or is skipped, any existing files still describe the last successful full run.

Base years contribute their confirmed ledger items after the financial and restore checks. For additional bills expected to stay unresolved, use `reviewPurchases` in the calendar and `reviews` in the journal. Match each reference to an expected category and rejection reason. The [separate financial replay](../tests/annual/replay.ts) imports those extra debits, attaches receipts, saves them for review, restores the books and attempts confirmation. It checks every reason, unchanged tax fields and sources, and the withheld annual balance. For an additional [variant](../tests/annual/regressions-2026.ts), use `expenseTest` and return the verified expenses or the category of the expected restriction after asserting the outcome. A calendar entry alone earns no coverage. The browser replays and ordinary unit tests do not add to these figures.

**Ausgabenkategorien prüfen.** Mit `npm run test:annual:coverage -- --locale=de` erhältst du den Bericht auf Deutsch. ✓ steht für geprüfte Buchungen, R für eine erwartete Einschränkung oder einen Prüfbedarf. Beide Ergebnisse können bei derselben Kategorie auftreten. Die Jahresübersicht zählt jede Kategorie nur einmal und zeigt die Lücken nach Gruppen. Mit `--year=2026 --profile=architect` kannst du den Bericht auf das Architekturbüro eingrenzen.

## Adding a practice

1. For each enabled year, place `<profile>-<year>.yaml` and `<profile>-<year>-expected.yaml` together in [tests/annual/professions](../tests/annual/professions/). The [loader](../tests/annual/suite.ts) discovers pairs automatically. Add the profile to `requiredProfiles` to guard against deletion of all its files. Both files need the same `profile` and `year`. Supply the English and German display titles in the calendar and the reviewed rule revision in the journal. The architect's `variants` are optional for other profiles.
2. Enter each client's project and record work, draft and issue events in order. Finish one project's invoice before starting another. Repeat for as many invoices as needed. For a late payment, use the number of the previously issued invoice. Split receipts have distinct bank references. Keep one `close-month` per month, include `restore-backup` in June and December and finish with `review-year` in the following January.
3. Group the journal's `months` by issue month. Each month has a cumulative EÜR `yearToDate` and an `invoices` list. Under each invoice record all its `payments`, even those received later. Enter each payment's net amount, VAT, bank date (`paid`) and independently chosen `vatDate`. The default rate comes from the year's test reference. In 2026 use `rate: 7` for a reduced-rate sale. For an invoice without German VAT specify `vatReason` on the expected invoice and `rate: 0` on each payment. Supply `periods` for Q1 through Q4 or quoted month identifiers `"01"` through `"12"`, plus annual VAT and EÜR fields and totals.
4. Run `npm run test:annual` and `npm run test:annual:browser`. The latter runs every pair in both languages by default. To watch one practice, use `npm run test:annual:show -- --profile=consulting-engineer --locale=en`.

For a mixed client list, set `vatReason` on each applicable `draft-invoice`. The [translator](#translator-in-2026) supplies both `business.vatId` and the Austrian client's `vatId`. For one treatment across the practice, set `business.invoiceVatReason` as in the [GBP case](#web-developer-in-2026). The [domestic interpreter](#interpreter-in-2026) uses `small_business`, yearly settings, `SMALL_BUSINESS`, `annualReview: null` and `vatDate: null`. The journal records `periods: {}` and `annual: null` to distinguish an unavailable worksheet from a zero balance.

The drivers support EUR and a specific GBP settlement. Each client has one project. One plain EUR credit can cover several invoices. Each invoice in the baseline must be settled by year end. The calendar can vary the number of clients, invoices, instalments, accounts and transfers. Split receipts are available for EUR invoices. The GBP case requires one full settlement, conversion on receipt and a known GBP fee. Other foreign settlements and tax status changes need further handlers and checks.

**Weitere Fälle anlegen.** Lege unter `tests/annual/professions` für jedes freigeschaltete Steuerjahr je eine Datei für den Ablauf und die Sollwerte ab. Beide Testläufe erkennen die Dateipaare automatisch. Die Rechnungen stehen im Ausstellungsmonat, ihre Zahlungen jeweils mit eigenem Belegverweis, Zahlungsdatum und Umsatzsteuerdatum unter `payments`. Verwende für monatliche Voranmeldungen die Schlüssel `"01"` bis `"12"`.

## Editing the architect year

Open [architect-2026.yaml](../tests/annual/professions/architect-2026.yaml) and find the month you want to change. Choose an action and supply its details in YAML. For example, this software purchase in `variants.mixed` uses the same handler as the architect's project materials.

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
| `purchase` | Choose a [selectable category](../src/lib/expense-categories.ts) such as `materials`, `software` or `reading`. Historical `stock` is excluded. Enter the supplier, net price and **VAT amount in euros**. The bank debit is their sum. Set `businessPercent` for mixed use, defaulting to 100. `vatTreatment` defaults to `standard`. Use `reduced` for 7% or `exempt`, `small` or `private` for zero VAT. |
| `work` | Set a project from the client list and a duration in `hours`. The timer records the visit. An optional `description` overrides the practice's default service. |
| `draft-invoice` | Group visits by `project` (default) or set `groupBy: entry` for separate lines. Optional `client` must match the project. Set `notes` or override the invoice rate with `vatPercent`. The worked example assumes 19% on all sales. |
| `change-address` | Record a new `street` and `effectiveFrom` date. Check each invoice against its journal’s `sellerStreet`. |
| `receive-payment` | Enter the fictional bank credit as `amount`, independently of the invoice calculation. Supply `invoice` for an earlier invoice or when there are several. Repeat for each instalment. For a grouped EUR credit use `parts` with one `invoice` and `amount` per allocation. Their sum must equal the credit. Set `grouped: true` and the same `source` on the corresponding journal payments. Use the same `reference` in `match-payment` and `confirm-sale` if the month has multiple credits. |
| `pay-tax` | Use `type: vat` for a payment or `type: vat-refund` for a credit, with a `period` such as `Q1` or `"01"`. Enter positive amounts and mark refunded `taxPayments` in the journal with `refund: true`. Use `type: personal` without a period. |
| `transfer` | Set `from`, `to` and a positive `amount`. Use `private` for an owner contribution or withdrawal. A transfer between business accounts creates `-out` and `-in` references. Import both accounts and use `classify-transfers`. |
| `import-statement` | Set the same `account` on a transaction and its statement. Both default to the practice's bank account. Set `includePreviousPayment: true` to repeat the previous invoice credit on the same account. Each bank action can supply a statement `description`. |

Add as many purchases and tax payments as needed before the import. After import, use one `confirm-expenses` for the month's purchases and one `classify-taxes` if there were tax payments. Purchases include an encrypted receipt by default. With `receipt: false`, a purchase that needs evidence stays in review. Supply `asset` details for equipment that requires them. For `homeRent`, use `vatTreatment: exempt` and supply `rentPeriod` and `rentDueDate` when needed. The usual expense confirmation rules apply.

Run `ddev npm run test:annual` or `npm run test:annual`. Check differences against the fictional records and the [worked example](#worked-example-for-2026). The [expected results](../tests/annual/professions/architect-2026-expected.yaml) have their own journal. Match each `source` to its bank reference and independently calculate the EÜR `field`, deduction and input VAT for `purchases`, the field and amount for `taxPayments`, and the affected totals. Never copy the app's output into the expectations.

The additional financial run under `variants.mixed` adds software, a book, insurance, a laptop and a personal tax payment to the same calendar. The separate `mixed` expectations add €1,110 in deductions and €200.90 in input VAT. Annual VAT falls to €3,561.10 and profit to €19,857.10. The personal payment leaves profit unchanged. A separate billing check uses `januaryLines` to verify each visit when January's invoice has two lines.

Both drivers use the same [action handlers](../tests/annual/run-scenario.ts). The browser receives the validated calendar, while Playwright checks the visible results separately. When controls change, update the [browser steps](../tests/annual/annual-browser.ts) or [component setup](../tests/annual/browser-page.tsx). Keep selectors and translated interface text out of the calendar.

**Jahresablauf bearbeiten.** In [architect-2026.yaml](../tests/annual/professions/architect-2026.yaml) stehen die Tätigkeiten nach Monaten geordnet. Zeiten sind in UTC angegeben, Beträge in Euro mit Dezimalpunkt. Für Einkäufe wählst du bei `purchase` die Kategorie unter `category`. Trage in `net` den Nettobetrag und in `vat` den Umsatzsteuerbetrag in Euro ein. Bei `receipt: false` fehlt der Beleg. Einkäufe mit Belegpflicht bleiben dann offen. Unter `variants.mixed` findest du weitere Beispiele für den separaten Finanztest. Mit `groupBy: entry` rechnest du Einsätze einzeln ab. Bei `pay-tax` benötigt nur `type: vat` einen Monat oder ein Quartal. Verwende bei `transfer` für private Einlagen oder Entnahmen das Gegenkonto `private`. Prüfe die getrennten [Sollwerte](../tests/annual/professions/architect-2026-expected.yaml) anhand der Belege und der unabhängigen Berechnung.

## How the replay works

1. **Start empty.** Create the profile, clients and projects. Start and stop timers, prepare drafts from the recorded hours and issue invoices. Work and payments stay within the same Berlin day as their stated dates.
2. **Follow the money.** Attach an encrypted fictional XML receipt to each documented purchase. Import separate CSVs per account with overlapping credits, check repeat previews, allocate payments and confirm the tax treatment. No test inserts final tax postings.
3. **Close each month.** Check billed time, invoice numbers, sales, settled and outstanding balances, unreviewed records and cumulative EÜR. Check each VAT period at close and again at year end. Compare field sets, amounts in cents, source references and recognition dates. In January, repeat the review for the year just closed. Adjacent years without a calculator must have no VAT worksheets or EÜR totals.
4. **Reopen the books.** Repeat with in-memory encrypted backup and restore at the end of June and December. Check the whole workspace and receipt bytes before continuing from the restored state. After the January review, the financial test also imports a separate unclassified January credit and restores the combined books. The credit must remain open and all previous-year results must stay unchanged. Use fresh test keys for every replay. Keep keys, decrypted records and evidence out of logs and artifacts.
5. **Exercise the interface.** In [the browser](../tests/annual/browser-page.tsx), Playwright advances the clock between operations. It checks service and invoice dates, approves each invoice with its PDF preview, enters GBP fees when applicable, checks warnings for open invoices, opens the applicable worksheets and enters the declared advances when available. Other operations run directly through local code. A form redesign should usually affect only the [browser interactions](../tests/annual/annual-browser.ts). Change the independent expectations only after reviewing a change in the facts or rules.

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

The [calendar](../tests/annual/professions/web-developer-2026.yaml) bills 395 hours at £80, totalling £31,600 across 12 GBP invoices. One EUR statement account receives a single net credit for each invoice. The bank deducts the charge in pounds before exchanging the remainder. Payment, conversion and credit occur on the same day. The test only imports the EUR amount and enters the fee separately in the [conversion form](../src/components/payment-conversion.tsx). The fee expense needs separate confirmation that its statement was retained. It consumes no additional bank debit.

| January action | What the test records |
| --- | --- |
| `receive-payment` | `amount: 2778.20` is the net EUR bank credit for a £2,400 invoice. |
| `match-payment` | `feeGbp: 5.00` leaves £2,395 to convert. The implied bank rate is €2,778.20 ÷ £2,395 = €1.16 per pound. |
| `confirm-sale` | The [same-day receipt valuation](accounting.md#confirming-a-gbp-receipt-in-2026) is £2,400 × 1.16 = €2,784. The calendar's `vatGbpPerEur` entry for `"2026-01"` gives £2,400 ÷ 0.85 = €2,823.53 for the service month. |
| `confirm-fee` | `statementKept: true` confirms evidence for the £5 expense. Its EUR value is €2,784 − €2,778.20 = €5.80. |

The [expected journal](../tests/annual/professions/web-developer-2026-expected.yaml) uses the invoice currency for `net` and `vat`. For each conversion, round the gross EUR receipt to cents once after multiplying the net credit by the ratio of invoiced pounds to exchanged pounds. Subtract the net credit to obtain the EUR fee. A one-penny fee error can leave net profit unchanged, so the test checks both gross income and fees separately.

- **Anlage EÜR** shows €36,677.90 in receipts (Kz 103) and €87.20 in charges (Kz 183) for £75.12 in fees. Profit is **€36,590.70**, the sum of the 12 net bank credits.
- **VAT** uses synthetic service-month quotes for reproducibility. Actual currency valuation needs separate review under [§ 16(6) UStG](https://www.gesetze-im-internet.de/ustg_1980/__16.html). The [quarterly amounts](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ustva_2026) in Kz 45 are €9,815.67, €9,314.01, €8,425.75 and €9,294.87. The [annual amount](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ust_ufa_50_2026) in Kz 205 is €36,850.30. German VAT due is €0. The assertions compare the underlying entries in cents.

**Webentwicklung 2026.** Drei britische Geschäftskunden erhalten Rechnungen in GBP. Auf dem einzigen Eurokonto erscheint jeweils nur die Gutschrift nach Abzug der Gebühr. Der Test trägt die Umrechnungsgebühr in GBP ein und bestätigt den separat aufbewahrten Nachweis. Die EÜR erfasst die Einnahmen vor Gebühren und zieht die Gebühren einmal ab. Für die Umsatzsteuer gelten eigene fiktive Monatskurse. Mit `npm run test:annual:show -- --profile=web-developer --locale=de` lässt sich der Ablauf verfolgen.

## Translator in 2026

Assume business clients receiving translation services at their respective establishments under [§ 3a(2) UStG](https://www.gesetze-im-internet.de/ustg_1980/__3a.html). The calendar explicitly selects EU reverse charge for the Austrian contracts, with fictional VAT IDs for both parties and the [invoice notice](https://www.gesetze-im-internet.de/ustg_1980/__14a.html). UK contracts use a separate reason. All twelve invoices are in EUR. The journal uses each engagement's last service date for VAT and the later bank credit date for EÜR.

| Client location | Hours at €80 | Net fees | UStVA / annual VAT fields | German VAT |
| --- | ---: | ---: | --- | ---: |
| Germany | 139 | €11,120 | 81 / 177 | €2,112.80 |
| Austria | 87 | €6,960 | 21 / 721 | €0 |
| United Kingdom | 68 | €5,440 | 45 / 205 | €0 |

Quarterly balances are €357.80, €396.15, €437 and €551.38. Annual VAT is €2,112.80 − €370.47 input VAT = **€1,742.33**. Both foreign groups contribute to EÜR field 103. Profit is €25,632.80 gross receipts − €2,233 costs − €370.47 input VAT − €1,190.95 paid advances = **€21,838.38**. The first cost is a €480 software licence, assumed fully deductible in this year.

## Journalist in 2026

Two separate contracts test two rates. Assume the grant of publication rights is the principal supply for €12,900 of work at 7%. Research without a rights transfer earns €7,500 at 19%. Review the [BMF guidance on rights](https://esth.bundesfinanzministerium.de/usth/2024/A-Umsatzsteuergesetz/IV-Steuer-und-Vorsteuer/Paragraf-12/ae-12-7.html) for the actual terms. With [authorised cash-basis VAT](https://www.gesetze-im-internet.de/ustg_1980/__20.html), the March and September invoices first contribute on receipt in April and October.

Quarterly balances are €199.70, €667.60, €418.70 and €788.25. Annual VAT is €903 + €1,425 − €253.75 = **€2,074.25**. The telephone bill is 60% business use and internet is 50%. Doubling the latter share adds €30 to deductions and €5.70 to input VAT. Baseline profit is €22,728 − €1,825 costs − €253.75 input VAT − €1,286 paid advances = **€19,363.25**.

## Artist in 2026

Six domestic mural commissions earn 152 hours × €100 = €15,200, assumed taxable at 19%. A €3,600 studio spray system enters use in July. A fictional six-year life gives [straight-line depreciation](https://www.gesetze-im-internet.de/estg/__7.html) of €3,600 ÷ 6 × 6/12 = €300 in 2026. A separate €440 tool is treated as an immediately deductible low-value asset. The input VAT on the spray system is €684 in July.

Quarterly balances are €872.10, €604.20, €463.60 and **−€114**. Q4 has purchases and no sales. Annual VAT is €2,888 − €1,062.10 = **€1,825.90**. Profit is €18,088 − €2,890 costs including depreciation − €1,062.10 input VAT − €1,939.90 paid advances = **€12,196**. The Q4 credit is still outstanding at year end.

## Interpreter in 2026

Assume this domestic practice qualifies under [§ 19 UStG](https://www.gesetze-im-internet.de/ustg_1980/__19.html) throughout the year. Eleven invoices earn 194 hours × €60 = €11,640 in [Anlage EÜR](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_euer_ufa_77_2026) field 111. The example assumes [no input VAT deduction](https://www.gesetze-im-internet.de/ustg_1980/__15.html). January rail travel therefore contributes the full €85.60 including €5.60 VAT. Profit is €11,640 − €1,236.25 gross costs = **€10,403.75**. No advance or annual VAT worksheet should appear for this case. [Exempt professional services under § 4](accounting.md#vat-exempt-professional-services) remain deferred.

**Weitere Fälle 2026.** Die Übersetzung trennt deutsche, österreichische und britische Aufträge trotz gleicher Rechnungswährung. Im Journalismus zählen zwei Steuersätze, verspätete Zahlungen und private Nutzungsanteile. In der freien Kunst prüfen wir die zeitanteilige Abschreibung und ein Quartal ohne Umsätze. Beim Dolmetschen gilt im Beispiel die Kleinunternehmerregelung. Die Bruttokosten mindern den Gewinn, ein Vorsteuerabzug entfällt. Alle Annahmen und Sollwerte müssen noch unabhängig geprüft werden.

## Lawyer in 2026

Sixteen domestic invoices cover 219 hours × €180 = €39,420. Assume 19% VAT and authorised cash-basis VAT. In February, May, August and November the client pays a €595 instalment and settles the remainder separately. In the last month of each quarter one bank credit covers two invoices for the same client. March's €4,284 comprises €3,427.20 and €856.80. Moving a cent from the second invoice onto the first must fail. Undoing just the second allocation reopens €856.80 and removes €136.80 from Q1 VAT.

- Quarterly VAT balances are €1,793.60, €1,564.70, €1,924.60 and €1,740.40. Annual VAT is €7,489.80 − €466.50 input VAT = **€7,023.30**.
- EÜR profit is €46,909.80 − €3,485 costs − €466.50 input VAT − €5,282.90 paid advances = **€37,675.40**. Costs include a €460 handset and €620 desk chair, both assumed eligible for immediate deduction.
- Replacing the paid December opinion leaves the original credit of €1,499.40 and a separate unpaid replacement. The annual balance stays unavailable pending review. Payroll, client hospitality, gifts and sponsorship each have independent review checks.

## Patent attorney in 2026

Eight UK business services use the [same place-of-supply assumption as the web developer](#web-developer-in-2026). The clients pay 136 hours × £160 = £21,760, each in the month following issue. In January, £1,920 ÷ 0.82 GBP per EUR gives a €2,341.46 VAT base. In February the bank exchanges £1,912 after the £8 fee at €1.17 per pound. The net credit is €2,237.04, gross EÜR income €2,246.40 and fee €9.36. Removing the service-month quote must leave the sale unresolved. All rates are fictional.

- The four Kz 45 amounts add to **€25,772.70** in annual Kz 205. Assume full input VAT entitlement on the documented domestic taxable purchases. The four refunds of €281.20, €95.95, €19.95 and €152 give **−€549.10** annual VAT. Only the first three refunds have reached the bank. Entering those alone leaves a €152 estimated refund. Entering the declared total gives €0.
- EÜR profit is €25,417.60 before fees + €397.10 refunds − €2,965 costs − €76.25 fees − €549.10 input VAT = **€22,224.35**. The project costs include patent drawings and a platform commission for procuring those drawings. Interest on a separate equipment loan follows [EÜR line 56](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_euer_ufa_77_2026). Overdraft interest, travel meals and an unidentified outlay stay in review.

## Tax adviser in 2026

The adviser bills 247 hours × €140 = €34,580. Assume a qualifying [home office at the centre of the practice](https://www.gesetze-im-internet.de/estg/__4.html). Six full rent debits of €1,200 and six of €1,400 give a 15% business share of **€2,340** in EÜR field 172. July shelving costs €1,300 and has an assumed 13-year life, giving a first-year deduction of €50. A June address update takes effect on July 1. Reopening June's encrypted backup the next January must recover both dated addresses and just the first six months of activity.

- Quarterly VAT balances are €1,318.60, €1,613.10, €1,305.30 and €1,723.30. Annual VAT is €6,570.20 − €609.90 = **€5,960.30**.
- EÜR profit is €41,150.20 − €5,002 costs − €609.90 input VAT − €4,237 paid advances = **€31,301.30**. Other home office costs and archive repairs remain in review.
- Removing the January rent due date blocks confirmation. In a separate variant the €4,998 December invoice is paid on January 11, 2027. The unconfirmed receipt contributes nothing to December, the prior year remains incomplete and the unsupported year has no calculated totals.

## Physician in 2026

Assume nine domestic expert reports solely for liability decisions. The principal purpose of the reports is legal assessment. See [CJEU case C-307/01](https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=CELEX%3A62001CJ0307) for this distinction. Only these fictional reports use the [standard rate](https://www.gesetze-im-internet.de/ustg_1980/__12.html). The calendar uses separate invoice lines for each work session and contains no patient details.

- At 140 hours × €200 the fees are €28,000. Quarterly VAT balances are €1,149.50, €1,401.40, €1,319.80 and €1,172.40. Annual VAT is €5,320 − €276.90 = **€5,043.10**.
- EÜR profit is €33,320 − €2,485 costs − €276.90 input VAT − €3,870.70 paid advances = **€26,687.40**. Seven vehicle categories stay in review.
- Separate [exclusion checks](accounting.md#vat-exempt-professional-services) issue and match a €100 exempt invoice and a €338 mixed invoice. Both payments must stay out of the preview in full. Changing the €480 chamber bill to other exempt status withdraws its deduction and blocks both individual and bulk confirmation. Calculation of exempt professional services remains deferred.

**Weitere Jahrestests.** Die Rechtsanwaltskanzlei ordnet Sammelzahlungen mehreren Rechnungen zu. Die Patentanwaltskanzlei rechnet in GBP ab und erhält später Eurogutschriften und Umsatzsteuererstattungen. In der Steuerberatung ändern sich Mietkosten und Anschrift zum Juli. Bei den ärztlichen Gutachten geht es ausschließlich um steuerpflichtige Gutachten zur Klärung von Haftungsfragen. Die gesonderten Tests zu § 4 UStG prüfen, dass steuerfreie und gemischte Rechnungen offen bleiben.

## Profiles to cover

Each case assumes an eligible professional activity under [§ 18(1) no. 1 EStG](https://www.gesetze-im-internet.de/estg/__18.html) in Germany using EÜR. A job title alone cannot establish professional or VAT status. Vary filing frequency, volume, clients and working patterns independently of profession.

All eleven professions have a 2026 baseline. Additional variants are planned for the interpreter (foreign software and a change of status), journalist (external invoices and direct receipts) and artist (mixed use of an asset). The physician's exemption tests cover the existing restrictions only.

For the same practice, run variants with a quiet quarter, a midyear start, opening receivables or assets from the prior year and a payment after year end. Where applicable, compare VAT recognition on invoiced and received amounts (Soll- and Istversteuerung) using individually reviewed dates. Flag scenarios the app cannot represent. Do not infer the VAT recognition method from EÜR or the filing frequency.

Include negative cases alongside successful years. Test incomplete evidence, unsupported years, partial foreign settlements and other unsupported treatments. Specify whether the expected outcome is rejection, a saved record awaiting review, an excluded amount or an unavailable worksheet. Never treat an unsupported amount as a verified zero.

## Planned edge cases and stress tests

Some [focused regressions](../tests/annual/regressions-2026.ts) already change individual facts. Two larger suites are planned after the profession simulations. Keep each runnable independently so failures are easy to reproduce.

1. **Edge cases after the supported profession baselines.** Reuse a calendar, change one fact and record separate expected differences. Extend the December payment, replacement and missing-rate checks across professions. Add cent rounding across instalments, overlapping imports after restore and carry-forwards across enabled years. Check the affected period and source, unchanged neighbours, totals and any review or rejection. Add the short deterministic checks to every push and pull request. Keep deferred features out of the baseline until they have reviewed rules.
2. **Stress tests before release.** Generate reproducible fictional books with a recorded seed and several years of activity. Start with 10,000 bank rows, 5,000 expenses and 2,000 invoices. Run separately on a schedule and before release. Measure time and peak memory for import, unlock, save, report generation, export and restore. Compare counts, invoice numbers, receipt contents and independently calculated totals before and after restore. Check that failed saves leave the last revision usable. Establish performance budgets on representative devices and report only aggregate metrics. Years without enabled rules must still withhold calculations.

**Geplant.** Nach den Berufssimulationen folgen gezielte Grenzfälle für jeden Push und Pull Request. Die umfangreichen Lasttests mit reproduzierbaren, fiktiven Daten sollen separat nach Zeitplan und vor der Freigabe laufen. Dabei prüfen wir auch, ob Belege und Ergebnisse nach der Wiederherstellung vollständig erhalten bleiben.

## What to compare

Keep three separately reviewable inputs for each scenario.

1. **Facts** — stable event labels, explicit dates, documents, business settings, invoice lines, currencies, statement IDs and manually supplied rates. Use a fixed Berlin calendar, synthetic identities and reproducible ordering. Include events from the preceding December and following January where relevant, giving a 14-month window. Run a longer case for asset carry-forwards.
2. **Expected results** — independent calculations in integer minor units with written assumptions, official sources, review date and reviewer approval. Key each result by scenario, tax year, rules revision, form, period and field identifier. Never derive expectations from Freiberio's mappings, calculators, rendered reports or a snapshot of the latest run. A change to an expectation requires a documented reason and independent review.
3. **Actual results** — inspect [source contributions](../src/lib/accounting.ts), [report totals](../src/lib/tax-overview.ts) and visible reports. Link generated IDs back to event labels. Compare complete field sets, signs, gross and net amounts, recognition dates, rounding, pending reasons and unsupported cases. Report the first failing event, field, expected amount, actual amount and difference.

For monthly filers compare twelve periods, for quarterly filers all four. For annual-only cases check that no advance worksheet is offered. Compare annual VAT and EÜR independently. Check blank versus zero, annual adjustments, form-specific rounding and declared advances separately. An annual total can hide two errors in different quarters.

Repeat after editing dates, reversing a payment, correcting an invoice, undoing an import and switching languages. Check that unrelated periods, historical invoice wording and prior confirmations remain intact. Once [submission tracking](accounting.md#implementation-sequence-for-submission-tracking) exists, prove that only a linked amendment can change a recorded submission's outcome.

## Reuse across years

Reuse the story and event types. Give each year its own dated facts, verified rates, thresholds, form fields, rounding rules, expected exclusions and totals. Explicitly review leap days, weekends, due dates and legal effective dates. Do not shift timestamps mechanically or select the machine's current year.

The [suite](../tests/annual/suite.ts) reads the enabled years and revisions from the [production registry](../src/lib/tax-rules.ts). It checks every required and discovered practice against every enabled year before applying local filters. Both drivers reject missing pairs, wrong revisions and unsupported years. Only 2026 is enabled. The [parser tests](../tests/annual/annual.test.ts) use fictional years and field numbers in memory without registering any tax rules.

1. Follow [Adding a tax year](accounting.md#adding-a-tax-year). Prepare `tests/annual/years/<year>.yaml` with that year's revision, VAT rates and field numbers for UStVA, USt 2 A and EÜR. See the [2026 reference](../tests/annual/years/2026.yaml). Enter these independently from the forms. Keep purchase, tax payment and transfer fields in the individual journals.
2. Add a dated [calendar and journal](#adding-a-practice) for each practice. For sterling sales, supply fictional `vatGbpPerEur` quotes keyed by the VAT date's `YYYY-MM`. A missing month fails the test. The browser receives only the calendar. The separate journal supplies every expected amount.
3. When enabling the reviewed release, run `npm test` and `npm run test:annual:browser` without filters to cover all years. Keep the prior examples and the [2026 failure cases](../tests/annual/regressions-2026.ts). Update fixed availability assertions in the [history tests](../tests/unit/tax-history.test.ts) and retain coverage beyond the last enabled year.

For a focused run, use `npm run test:annual -- --year=2026 --profile=web-developer`. Either filter also works on its own. The [browser commands](testing.md#accounting-regression-coverage) accept both filters and `--locale=en` or `--locale=de`.

**Steuerjahre auswählen.** Mit `npm run test:annual:show -- --year=2026 --profile=architect --locale=de` siehst du den Ablauf für das Architekturbüro. Ohne Filter laufen alle Fälle für alle freigeschalteten Jahre. Für jedes Jahr sind eigene Steuersätze, Kennzahlen und unabhängig berechnete Sollwerte erforderlich. Der Finanztest prüft nach der Wiederherstellung, dass eine offene Gutschrift im Januar die Vorjahreswerte unverändert lässt. Für 2027 bleiben die Steuerberechnungen gesperrt.

If guidance changes retrospectively, retain the original expectation with its revision and add a reviewed comparison showing exactly what changed. A failing historical case blocks release until the discrepancy is explained. A passing suite demonstrates agreement with the reviewed examples, without certifying a complete tax return.
