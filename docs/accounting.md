# Expenses, bank reconciliation and the 2026 tax preview

**Development preview for German sole traders using EÜR.** The figures cover selected confirmed records. They cannot establish a complete tax return or submit one. Check the facts, evidence, dates and tax treatment with a qualified tax professional before relying on them.

## Taxes

Open **Taxes** below **Bank**. Bank and Expenses link to the same review list when records need attention. Each expense or bank transaction counts once, even if several checks are outstanding. Follow the link to see all years, or choose a year on Taxes to narrow the list. A cross-year record can appear in both years. Open a row to classify the transaction, check the sale or edit the original expense in the unlocked browser. Saving refreshes the review list and the estimates.

An issued invoice can be unpaid and still need a VAT timing check. These checks are separate from the review count. When only invoice checks remain, Bank and Expenses link directly to Invoices. The reminder disappears once all checks are clear.

The year selector offers 2026 and other years represented in the workspace. Only 2026 has form mappings. A dash means the amount is unavailable. The estimates cover confirmed records across all accounts. Check for omitted sales and adjustments even when the review list is empty.

- **Income tax** shows business income less deductible expenses, including the relevant cash VAT movements and depreciation. Private withdrawals, owner contributions and internal transfers have no effect on profit.
- **VAT returns** uses the profile frequency for the initial period. Choose a month or quarter without changing annual figures. VAT collected follows receipt dates. The estimated payment or refund uses VAT on sales for the reporting period, plus any reverse charge VAT shown separately, less deductible input VAT. For taxable sales, the estimate uses whole euros per accumulated rate base as specified in the [2026 advance return guidance](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ustva_2026). The underlying postings retain their cents.
- **Annual VAT return** calculates the year independently. Enter the signed total of declared or assessed advances, including any special advance, to estimate the balance. Bank payments cannot establish this amount. See [ELSTER's 2026 annual instructions, line 125](https://www.elster.de/elsterweb/helpGlobal?themaGlobal=help_ust_ufa_50_2026). The optional input is temporary and stays in the current browser view. It creates no ledger entry, filing record or backup data. The balance stays blank if the input or annual figures are missing, records await review, or unmatched regular VAT invoices could affect the year.

Yearly filing hides the periodic section. Small businesses normally see only income tax unless their records raise a VAT issue such as a reverse charge purchase. Each **Prepare** button opens a worksheet in form order. Expand a line to inspect dated contributions and open their sources. No data goes to ELSTER.

## Recording an expense

1. Open **Expenses** to enter a purchase independently, or start with a debit on **Bank**. Hover over the row, tab through it or tap the three dots. Choose **Create expense**, **Link to an existing expense** or **Mark as personal**. Find transfers, VAT payments, refunds and personal taxes under **More actions**.
2. Check the supplier, reference, date and gross amount against the bill. A debit starts with the available balance, or the original foreign amount when present. Switching gross/net changes the display only. Typing an amount in the selected basis sets a new value. Add one item for each category, VAT treatment or business share. Enter the amount inclusive or exclusive of VAT. The sum of item gross amounts must equal the expense total.
3. For **Rent (home office as main workplace)**, the attachment and external reference are optional when every item uses that category. For other expenses, attach an original PDF, PNG, JPEG or XML, or confirm an external evidence reference. A reference alone leaves evidence outstanding. Drop multiple files on the file selector or choose them locally. Images and XML text have local previews. PDFs remain download-only. Unlinking retains the encrypted file in the inventory and backups. An upload alone cannot establish entitlement to input tax. See [encrypted files](encryption.md#supporting-documents) and [backups](backups.md).
4. Record actual payment dates and amounts. Bank and expense balances are independent. After a split, add another expense, link an existing payment, mark the remainder personal or finish later. Personal classification can be undone at that revision and still needs separate confirmation for tax reporting. With no payments the expense is unpaid. Bank payments can be recorded before statement import. When the transaction arrives, link it to the existing payment. Use another payment only for a separate instalment. Cash and other methods need no bank match.
5. Domestic VAT entries suggest the expense date. Verify the dates or use the same-date checkbox. Check the VAT status at purchase, supply date, invoice receipt date, VAT period, business share, entitlement and deductibility separately. The expandable tax impact is an item estimate. Only eligible, confirmed entries feed the form totals. Save uncertain records for review.
6. Use the filters on Expenses to distinguish missing evidence from missing uploads, or paid expenses from payments still awaiting bank reconciliation. Bulk confirmation rechecks every selected expense before saving the group. Changes to tax facts or payments require confirmation again. Extra documents, notes and reconciliation of an unchanged payment can retain confirmation. Removing the last valid evidence puts an expense that requires evidence back under review.

Bank, Expenses and Taxes use the same drawer. A single item has one editable amount. Select **Add item** for separate categories or VAT treatments, then reconcile the item sum against the total. Expand a paid purchase to inspect its allocations. The editor works on a local draft. Closing it before saving leaves the workspace unchanged. Select the remaining checks to find missing details. **Check allocations** takes you to the first invalid row. For an over-allocation the row shows the maximum available after other payments and any personal remainder, along with the excess. Correct the allocation before saving, even for a draft. Missing tax details can still be saved for review. When saving, a ledger revision check and the encrypted workspace revision check guard against stale edits.

Expense amounts, VAT on direct income and the temporary annual advance total accept both `1,234.56` and `1.234,56`, including a matching currency code when pasted from the app. For EUR, enter `1234` or include the decimals to avoid ambiguous amounts like `1,234`. Only the annual advance total accepts negative values. For business income, leave unknown VAT blank when saving for review. Entering zero records a known zero. Correct malformed amounts before either save. CSV files follow their own decimal separator setting.

For monthly home-office rent paid between 22 December and 10 January, enter the month covered and the contractual due date. The drawer shows the EÜR year for each payment. If both payment and due date fall within the same year-end window, the rent belongs to its economic year on either side of that boundary. Otherwise the payment year applies. Confirmation stores these facts with the expense. Only shares assigned to 2026 enter the current worksheet. The bank date and amount remain the original statement facts. See [§ 11 EStG](https://www.gesetze-im-internet.de/estg/__11.html) and [BFH X R 2/21](https://www.bundesfinanzhof.de/de/entscheidung/entscheidungen-online/detail/STRE202210085/).

### Amounts and instalments

Switching a €46.41 gross purchase at 19% VAT to **Excluding VAT** displays €39.00 net and €7.41 VAT. Only editing the amount changes the purchase.

The [instalment test](../tests/accounting.test.ts) uses a fictional €19.98 purchase at 19% VAT with full business use. The two payments are equal. Allocating the rounding difference across them keeps each payment and the final total exact.

| Stage | Net expense | Input VAT allocated in EÜR | Sum |
|---|---:|---:|---:|
| First payment | €8.40 | €1.59 | €9.99 |
| Second payment | €8.39 | €1.60 | €9.99 |
| Final invoice | €16.79 | €3.19 | €19.98 |

### Choosing a category

Bank and Expenses share the expense category browser. Search in English or German, use the arrows and Enter to choose, or open a group and return with **All groups**. Escape returns focus to the edited item without changing the draft. Supplier matches, recently saved categories and frequently used categories come from the current unlocked workspace. Selecting one changes the item and leaves tax confirmation to you.

### Working through a statement

Bank lists the newest transactions first. Select **Date** to reverse the order. The signed total stays the same as you allocate payments. The classification shows the outstanding amount during a split. Select the counterparty to see the full statement details, linked records, evidence and tax review status. Search also finds references inside collapsed rows. The three dots open a menu for that transaction. Choose a classification to inspect its form or choose a specific allocation to edit or unlink. Arrow keys move between actions and Escape returns to the row. The explicit personal shortcut applies immediately and offers Undo.

Apply the account, month, category and search filters, choose a sort order and select **Save and next**. The queue includes every matching row with a remaining balance, including those on later pages. It keeps the initial order as completed rows leave the filtered list. Unclassified debits open the expense editor and credits start with invoice matching. Use **More actions** to switch workflows. For a partially allocated debit, **Skip for now** leaves the remaining amount open and advances the batch. Outside a batch, **Close** returns to the row with its existing links intact. Neither action records a new classification.

When a new expense resembles a saved bill, expand the possible matches above the editor. Compare the supplier, date, reference and balance. You can link a recorded payment, create a payment for an outstanding bill or keep working on your new expense. An equal amount alone never selects a bill. Opening the suggestions preserves your draft. If you choose a different bill or leave with unsaved edits, you can decline the discard prompt to keep your place and queued documents.

### What changes the tax preview

**Confirm for tax preview** includes eligible entries. **Save for later** keeps the record under review. If evidence or a supported treatment is missing, check the reasons in the editor and use **Save for review**. Enter in a field, Ctrl+Enter and ⌘+Enter never grant a new confirmation. Invalid amounts block both saving and confirmation. A failed save keeps the draft open.

**Done** closes a confirmed record without writing. Use **Reopen for review** to deliberately remove its entries from the preview pending another confirmation. **Save changes** preserves confirmation for a note, extra receipt or a new bank link to an unchanged eligible payment. Changes to tax facts or payment amounts can remove previous entries. Check the warning before saving, or review the updated details and confirm explicitly.

### Editing a split

Choose **Edit split** for a debit shared between business expenses and a personal purchase. The drawer shows every linked expense and its tax status. **Transaction details** contains the account and statement references. Use the professional-use percentage inside an expense for mixed use of that purchase.

For a €95.20 debit with €71.40 linked to hosting, the personal amount can be at most €23.80. Entering €10.00 leaves €13.80 open for another allocation. **Remove personal allocation** frees the personal amount for a different expense and preserves the existing payments and receipts. Clearing the amount field cannot remove the allocation.

An amount marked as personal can finish the bank allocation while still awaiting tax review. In the 2026 preview, confirming this €23.80 personal debit adds €23.80 to private withdrawals on EÜR line 107. Business profit stays the same. Reopening its review removes that preview entry while keeping the split intact.

### Batch progress

**Skip for now** moves past a row and **Exit** returns to the filtered list. The completion screen counts fully matched, skipped and partially allocated transactions. **Resume unfinished** includes the skipped and partial rows even if the original filter now hides them.

### Correcting matches

Expand a split debit and choose **Unlink expense** on the individual allocation. Both options retain the bill and its documents.

- **Keep expense as paid** preserves the payment date, amount and existing tax confirmation when the facts are unchanged. Only the selected share becomes unmatched.
- **Remove recorded payment** removes the entire selected payment and reopens tax review. If another transaction still uses the payment, release the other links first.

For example, unlinking a EUR 23.80 domain registration from a EUR 95.20 debit leaves EUR 71.40 allocated to hosting. The domain registration remains paid with the first choice and becomes unpaid with the second if there are no other payments.

An invoice row links to the issued document. **Edit payment details** opens the receipt and tax review. **Unlink payment** previews the selected payment, conversion, exchange difference, fee and affected transfers. Unlinking releases the corresponding bank credit and leaves other payments in place. Match it again to correct the bank rate or fee.

**Undo** applies to the most recent reversible save while its exact workspace snapshot is still active. This restores allocations and confirmations together. Undoing a newly created bank expense keeps the bill and removes its payments. A subsequent edit, restore or reload invalidates the previous Undo. Only the unlocked browser holds the temporary Undo state. The updated records and change history follow the normal encrypted save and backup workflow.

## Statement import and payments

Select an existing account or use **Add account** for a new one. Import one account per UTF-8 CSV. Check the identifier when historic names are similar. Map a signed amount or credit/debit columns, currency, dates, description and any stable transaction ID. Optional columns capture counterparty, payment reference, original amount and currency, conversion rate and fees. Bank rates are expressed in units of the bank currency per unit of the original currency. Check that the source uses that direction. Fees in the bank currency can omit a separate currency column. An original amount requires its original currency. There is no live connector.

**Import CSV** recognises Wise balance statements and transaction history separately. For history, select the balance currency independently of the destination account. A completed internal conversion produces a debit on the source balance or a credit on the target balance. Review the conversion example and excluded count. For a single balance, you can also [download a statement](https://wise.com/help/articles/2736049/how-do-i-download-a-statement) directly. Check that the selected period, signs, currencies and fees reflect the account activity before confirming.

Select **Edit mapping** to adjust suggestions. Use **Save as import profile** during review to name a reusable setup. A unique matching profile fills in the next review even if the columns move. Use **Update profile** to keep changes. Otherwise changes apply to the current file only. **Manage import profiles** lets you rename, edit or delete settings without changing saved transactions.

**Import history** shows the statement period and totals of newly added transactions by currency. Select **Undo this import** to preview which entries will be removed. Remove any payment links and classifications first. Other batches, skipped duplicates and the account itself stay in place.

Try the fictional [EUR statement](../tests/fixtures/expenses-eur.csv) and [GBP statement](../tests/fixtures/conversion-gbp.csv) in a test workspace. The EUR rows include a split bill, instalments, a personal payment and a conversion example. Overlap detection uses account and external ID when supplied, otherwise occurrence counts of account, date, description, currency and signed amount.

The preview first reserves exact transaction IDs within the account. It then compares remaining purchases across files, giving matching references and counterparties priority over weaker similarities. Identical rows without IDs are skipped up to the number already saved. If only one row has an ID or the mapped details differ, compare the proposed pair and choose **Skip as duplicate** or **Import as separate payment**. Each saved transaction matches at most one occurrence. Choices apply to this import only. Keep the original statements and reuse the same account and ID mapping where possible.

In [the ledger](../src/lib/ledger.ts), imported facts, classifications, expenses, items with stable IDs, assets, payment records, allocations, bank links, conversions and document metadata are distinct. One payment targets one expense or issued invoice in this version. Several links can reconcile a payment. A debit can cover several expenses through their respective payments. Gross amounts, including private and non-deductible amounts, determine settlement. Editing the amount allocated to one expense leaves the rest available. Classify any personal remainder explicitly. Removing a bank link leaves the recorded payment in place. Remove the payment too if it never occurred.

### Invoice receipts and conversion

A plain EUR credit can cover parts of one or more EUR invoices. A converted credit can settle one full outstanding issued invoice. Reconciliation preserves the issued amount and records payment and conversion dates, bank currency, actual rate, source and any identified fee. A fee in the source currency reduces the amount converted. A fee in the destination currency is subtracted after conversion. The resulting amount must equal the bank credit. For example, GBP 1,000 at 1.16 EUR/GBP yields EUR 1,160.00 before fees. Either GBP 5.00 deducted before exchange or EUR 5.80 afterwards leaves EUR 1,154.20. The fee becomes a separate paid expense and needs its own VAT and evidence review. It does not consume another debit.

If the source account is imported later, use **Transfer between business accounts** and choose the related conversion for a matching original receipt, converted principal or fee. These links contribute no additional income or cost. Reversing the match releases the invoice and related links and removes the derived fee from active expenses. The original statement and issued documents stay unchanged. Grouped and partial FX settlements remain deferred.

Bank rates and tax valuations have separate purposes. Each tax valuation records the date, currency, rate direction, source and decimal rate. The public [BMF monthly VAT dataset](https://www.bundesfinanzministerium.de/Datenportal/Daten/offene-daten/steuern-zoelle/umsatzsteuer-umrechnungskurse/umsatzsteuer-umrechnungskurse.html) reports foreign units per EUR. The app fetches the complete 2026 table without sending business details. Select the appropriate month explicitly. An unavailable month stays blank. Check [§ 16(6) UStG](https://www.gesetze-im-internet.de/ustg_1980/__16.html) and any applicable authorisation for alternative rates. Saved rates stay fixed. Income and asset valuations are independent manual entries. The displayed conversion difference compares the bank amount before fees with the recorded income valuation.

### Confirming a GBP receipt in 2026

1. On the EUR credit choose **Match invoice**. Select the full issued invoice, enter the day the GBP first became available, the conversion date, actual EUR per GBP, source and fee. Check the difference is zero. Keep the provider statement. For EUR invoices paid in EUR, open **Fees and adjustments** only for an identified deduction.
2. In the linked sale, record the EÜR valuation for the original receipt date, even if the EUR credit arrived later. Use a documented rate applicable to the receipt. [§ 11 EStG](https://www.gesetze-im-internet.de/estg/__11.html), the [BFH on foreign-currency income](https://www.bundesfinanzhof.de/en/entscheidungen/entscheidungen-online/decision-detail/STRE202110143/) and the [BMF guidance on currency translation, section 2.8.2](https://ao.bundesfinanzministerium.de/ksth/2026/B-Anlagen/Anlage-13/inhalt.html) inform this approach. The BMF guidance concerns permanent establishments and distinguishes the receipt-day buying rate for retained currency from the payment-day selling rate for expenses. Check the applicable method for your own circumstances.
3. Check the VAT month independently. [§ 16(6) UStG](https://www.gesetze-im-internet.de/ustg_1980/__16.html) and [UStAE 16.4](https://ao.bundesfinanzministerium.de/usth/2024/A-Umsatzsteuergesetz/V-Besteuerung/Paragraf-16/inhalt.html) distinguish service, advance and permitted cash taxation. The supported sale uses the service month or, where applicable, the receipt month. EU B2B services require the service month here. Enter the applicable BMF rate or a permitted and documented alternative. The app cannot verify permission, rate provenance, or that the place of supply is correct. Confirmation records your review. For a qualifying third-country service the VAT valuation feeds UStVA line 36 / Kz 45 and USt 2 A line 81 / Kz 205. The separate EÜR receipt feeds line 16 / Kz 103.
4. Confirm only a traceable, full business receipt converted in one transaction. For a reviewed receipt valued at EUR 1,150, the example gives a EUR 10 gain on conversion. At EUR 1,170 it gives a EUR 10 loss. The preview assigns a realised business gain to line 16 or loss to line 61 on the conversion date. The result has no effect on the VAT base. For regular sales with German VAT, the issued net/gross ratio divides the receipt value into net income and VAT collected while the VAT base uses its own rate.
5. Review the fee in **Expenses** or on the linked bank transaction. Keep separate evidence. Verify the actual service and VAT treatment under [§ 4 no. 8 UStG](https://www.gesetze-im-internet.de/ustg_1980/__4.html). Only choose **0% → Exempt or non-taxable purchase** for an eligible charge. The provider name cannot establish this. The linked GBP fee requires wholly business use and the same fee and conversion date. Its EUR value equals the rounded pre-fee equivalent less the actual EUR credit, so the two legs reconcile to the cent. Confirm only if this amount is the applicable expense valuation. EUR fees use ordinary expense checks. The fee is posted once on line 61 / Kz 183 as an incidental banking expense. Confirming the sale does not confirm the fee.

These assignments are a scoped preview under [§ 4(3) and (4) EStG](https://www.gesetze-im-internet.de/estg/__4.html) and the form instructions below. They are product interpretations for review, without a provider-specific ruling. Leave unclear cases for separate calculation. In particular, do so for pooled balances, private holdings, multiple or partial conversions, different fee valuations, spreads without a separately stated fee, advances, cross-year settlements, mixed VAT treatments on a GBP invoice, small-business GBP sales, special exemptions or an alternative reporting month. Other foreign purchases and other foreign receipt currencies stay available for recording and reconciliation only. A later source-account import requires a deliberate transfer link. Equal amounts alone cannot identify the same transaction.

## Form definitions and assumptions

The [bilingual category catalogue](../src/lib/expense-categories.ts) uses stable identifiers across 13 groups. [2026 rules](../src/lib/rules-2026.ts) map them to return fields by purpose independently of VAT treatment. Software subscriptions, server hosting and domain renewals remain separate for reporting while sharing EÜR line 51, Kz 228. A future chart of accounts can be an additional mapping keyed by category and year. The [calculation code](../src/lib/accounting.ts) uses integer minor units, basis points and rounded integer ratios. The mapping is a product interpretation of official fields. It has no tax authority certification.

The source documents are the [2026 Anlage EÜR](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Einkommensteuer/2026-09-01-anlage-EUER-2026.pdf?__blob=publicationFile&v=3#page=4), [ELSTER EÜR instructions](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_euer_ufa_77_2026), [2026 UStVA](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/2025-12-29-vordruckmuster-USt-voranmeldung-2026.pdf?__blob=publicationFile&v=7#page=5), [ELSTER UStVA instructions](https://www.elster.de/eportal/helpGlobal?themaGlobal=help_ustva_2026) and [2026 annual USt 2 A](https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/2025-12-29-muster-USt-erklaerung-2026.pdf?__blob=publicationFile&v=5#page=7).

| Transaction | EÜR line / Kz | UStVA Kz | USt 2 A Kz |
| --- | --- | --- | --- |
| Domestic Kleinunternehmer sale | 12 / 111 | — | — |
| Domestic regular sales at 19% or 7% | Net 15 / 112 and VAT 17 / 140 | Net 81 or 86 | Net 177 or 275 |
| EU B2B service, German reverse charge sale, third-country service | 16 / 103 | 21, 60, 45 respectively | 721, 209, 205 respectively |
| Domestic invoice with deductible VAT | Expense by purpose, tax 58 / 185 when paid | 66 | 320 |
| EU reverse charge service at 19% | Expense by purpose | Base 46, tax 47, eligible input 67 | Base 846, tax 847, eligible input 467 |
| Non-EU reverse charge service at 19% | Expense by purpose | Base 84, tax 85, eligible input 67 | Base 877, tax 878, eligible input 467 |
| VAT advance paid or refunded | 59 / 186 or 18 / 141 | — | — |
| Withdrawal or private tax, contribution | 107 / 122 or 108 / 123 | — | — |
| Residential rent for a qualifying home office as the main workplace | 66 / 172, paid business-use share | — | — |
| Internal transfer | — | — | — |
| Software AfA, movable equipment AfA, GWG | 33 / 131, 34 / 130, 37 / 132 | As applicable | As applicable |

Ordinary expense amounts follow payments under [§ 11 EStG](https://www.gesetze-im-internet.de/estg/__11.html). Payments are ordered by date and stable payment ID. The calculation splits the cumulative amount across item groups and then business, private, cost and VAT portions. Each split rounds the first share half-up in minor units and gives the second the exact remainder. Differences between successive cumulative amounts are the instalment postings. A EUR 19.98 purchase at 19% paid in two equal parts therefore produces EUR 8.40 plus 1.59, then EUR 8.39 plus 1.60. Asset principal and reverse charge VAT follow their separate rules. Confirm only if this reflects the bill. Depreciation uses the acquisition date. VAT timing is separate. Ordinary domestic input VAT requires a reviewed invoice and the period when both supply and receipt requirements are met. Qualifying EU and non-EU service purchases use separate reverse-charge timing and fields. Check [§ 12](https://www.gesetze-im-internet.de/ustg_1980/__12.html), [§ 13b](https://www.gesetze-im-internet.de/ustg_1980/__13b.html), [§ 15](https://www.gesetze-im-internet.de/ustg_1980/__15.html) and [§ 19 UStG](https://www.gesetze-im-internet.de/ustg_1980/__19.html). Small-business status suppresses input deduction and can still give rise to reverse-charge tax. Eligibility, turnover limits, status transitions and the correct sales period require independent review.

Expand a total to inspect its sources, dates and amounts. Select a contributor or an excluded record to open its local editor. Rule DE-2026.2 asks for reconfirmation of older instalments and line 42 property expenses. Line 42 uses Kz 151. Older confirmations remain readable and the saved record stays unchanged until edited or reconfirmed. The preview shows confirmed amounts across all accounts before form-specific rounding. The month/quarter selector affects only UStVA. The annual figures remain for 2026. A sale matched to an invoice needs separate confirmation based on the original invoice lines. A VAT advance bank movement cannot establish the annual Vorauszahlungssoll. No year inherits another year's verified rules.

### Assets and remaining review cases

For supported business assets record one unit per item, a name and acquisition date. The [GWG rules under § 6(2) EStG](https://www.gesetze-im-internet.de/estg/__6.html) require eligible independently usable movable assets. The preview tests the EUR 800 threshold after removing included input VAT, flags the register threshold above EUR 250 and keeps all identified assets in the register. A non-deductible VAT amount stays in the cost. Check any other capitalisable costs and avoid claiming both pooling and individual immediate deductions.

[§ 7 EStG](https://www.gesetze-im-internet.de/estg/__7.html) supplies the straight-line acquisition-month rule. The [BMF general AfA table](https://www.bundesfinanzministerium.de/Content/DE/Standardartikel/Themen/Steuern/Weitere_Steuerthemen/Betriebspruefung/AfA-Tabellen/Ergaenzende-AfA-Tabellen/AfA-Tabelle_AV.pdf) suggests 13 years for office furniture and five for mobile handsets. Other lives need a documented basis. The [BMF IT guidance](https://esth.bundesfinanzministerium.de/esth/2022/C-Anhaenge/Anhang-01/V/anhang-1-V.html) supports a one-year life with full first-year depreciation for qualifying hardware and software. Check the precise equipment and use before confirming. Later years are projections. The asset register does not generate a complete Anlage AVEÜR.

Unsupported years, payments near year end, other foreign valuations, unresolved VAT, restricted deductions, partial entitlement, mixed-use assets, domestic reverse-charge purchases, imports, entertainment, vehicle costs and other special cases can remain under review. Complex depreciation, pools, disposals, tax return corrections, filing locks, annual adjustments and the [ELSTER assistant](#planned-elster-submission-assistant) remain deferred. Reconcile unpaid sales whose VAT is reportable before payment separately.


## Period locks and corrections

Current checks protect the issued snapshot and reject stale workspace and ledger revisions. The encrypted history records previous expense and classification versions, sale reviews, statement removals and reversals. New history entries carry the local ledger revision. The history is part of a replaceable snapshot. It cannot prove a complete audit trail or that a return was filed.

Before filing support, persist immutable return versions with period, form, rules revision, exact source versions, valuation inputs, contributions and submitted amounts. Validate every write and restore against locked periods, including changes to evidence, payment ordering, invoice links and conversions that can change earlier postings. Reference the original entry from a reversal or correction and the prior submission from an amended return. Preserve the existing separation of issued document, payment, settlement, bank links and tax dates. A future amendment should retain both the submitted figures and the resulting differences. Locking, exemptions to locks and an independent rollback check remain open work.

## Planned ELSTER Submission Assistant

This feature is unscheduled. The proposed assistant would guide users through annual Anlage EÜR (Einnahmenüberschussrechnung) in [Mein ELSTER](https://www.elster.de/eportal/formulare-leistungen/alleformulare/euer). Users would transfer figures, review the result and file there themselves. The current preview has no filing connection.

Before supporting a year, verify the form, field order, calculations and required adjustments for that year. Use the existing [accounting calculations](../src/lib/accounting.ts) with separate, versioned form mappings. Each figure should show its sources, rounding and missing information. Distinguish an unknown value from zero.

The planned workflow includes bilingual field labels, copyable values in the required format, a saved checklist and a comparison with the profit entered from Mein ELSTER. Reopen affected fields when source data changes. Keep progress in the encrypted workspace and backups. Any PDF summary should identify itself as a worksheet. Keep business data out of external links and warn that clipboard contents and downloads are outside workspace encryption.

## Issued documents and receipts

Incoming payments use one payment, allocation, bank link and tax review per invoice share. The balance is the issued total less all allocated amounts. Plain EUR credits can be split and resumed. A conversion, original-currency statement or fee still requires the full single-invoice workflow. Cumulative gross shares use a balanced split across invoice lines. The change in each line's cumulative VAT gives the receipt VAT. Removing an earlier share reopens later tax confirmations on that invoice.

**More actions** on an issued invoice can correct the buyer's street address, cancel the invoice, or cancel it and prepare a replacement for changes to amounts or VAT. A replacement can reuse the original billed work only with explicit confirmation. Removing the replacement does not release those hours. The original remains downloadable. A cancellation removes the receivable and exposes the credit to resolve. It never creates a refund. Keep bank evidence and reconcile any actual refund separately.

The adjustment PDF identifies the original by date and number, records the reason and either states the changed address or reverses the original lines and tax amounts. Check the recipient, consent and permitted format before confirming. Structured e-invoices are unsupported. Review [§ 14 UStG](https://www.gesetze-im-internet.de/ustg_1980/__14.html) and [§ 31(5) UStDV](https://www.gesetze-im-internet.de/ustdv_1980/__31.html) for the applicable document requirements. The adjustment date alone cannot establish the VAT period. Assess changes to consideration and their timing separately under [§ 17 UStG](https://www.gesetze-im-internet.de/ustg_1980/__17.html). Taxes flags these documents for manual review and preserves confirmed receipt postings. The app has no closed-period or approved-return archive. Retain filed reports separately. Independent professional review is required before release.
