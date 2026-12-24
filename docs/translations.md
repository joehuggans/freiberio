# English and German

Freiberio supports exactly English (`en`) and German (`de`). Every new feature must include both languages. This requirement applies to interface text, accessible names, validation and confirmation messages, exports, metadata and generated invoices/PDFs. No third-language framework or locale-prefixed routes are needed.

The header language switcher uses the shared `SelectField` dropdown. It shows the current language and offers English with the UK flag and Deutsch with the German flag. Each name is in its own language, with a matching `lang` attribute. The selection saves a one-year `freiberio-language` preference cookie for this browser. Without a saved choice, the server selects the highest-priority supported browser language from `Accept-Language`, falling back to English. A shared client provider receives that initial language, so server HTML, metadata and the hydrated interface agree. Switching updates the context and refreshes server content without remounting forms or changing URLs. The logo uses `WorkspaceLink` to return to `/`, respecting unsaved-change guards.

## Writing translated text

The English source text is the key in `src/lib/messages/de.json`; its value is the German translation. `Message` is the union of those keys, so a new `t()` call cannot typecheck without a German entry. Use complete messages with named placeholders when words surround dynamic values; use separate singular/plural messages where needed. Keep German copy in the existing informal `du` voice.

```tsx
const { t, dateLocale, formatRate } = useLanguage();
const label = t("Open draft {name}", { name: invoice.clientName });
const amount = formatRate(invoice.subtotalMinor, invoice.currencyCode);
const date = new Date(invoice.createdAt).toLocaleDateString(dateLocale);
```

Server components and handlers use `await getLocale()` from `src/lib/locale-server.ts`, then `translator(locale)` from `src/lib/i18n.ts`. Pure helpers accept a `Locale` argument; they must not read browser state or mutate a process-global language. Currency/country selectors use `getCurrencyOptions(locale)` and `getCountryOptions(locale)`; option values stay ISO codes.

Pass translated static options to `SelectField` at their source. Never automatically translate all selector labels: a customer's name may happen to match an English message. Likewise, keep descriptions, notes, names, entered VAT explanations and saved invoice snapshots unchanged. Display formatting does not alter parsing or calculation: decimal inputs accept dots and commas, internal money stays integer minor units, durations stay seconds, and CSV dates remain UTC.

Application errors/notices remain canonical English messages in state and API responses and are translated with `errorText()` at display time. Add each new application message to the catalogue; extend `errorMessage()` for parameterized validation messages. Unknown errors use a translated fallback rather than leaking internal text. Browser-native date controls and validation chrome follow the browser's own language settings.

Tax reminders and CSV headings/statuses are translated in the unlocked browser. Their dates, selection logic, machine identifiers and exported user data stay unchanged. The invoice review screen uses a separate text dropdown with English and Deutsch. Issuing saves the language, generated labels, localized country names and VAT notices so that changing the interface language cannot rewrite an issued invoice.

## Verification

Backup warnings, confirmations, previews, reminders and errors use the same English/German catalogue. The portable JSON format uses stable machine field names and values in both languages; it never translates saved user content or invoice snapshots. Backup/export timestamps are UTC in files and localized for display.

`npm test` includes catalogue placeholder checks, language negotiation, formatting, translated tax reminders and source checks for hard-coded JSX/accessibility copy and application errors. Run `npm run typecheck` and `npm run build` too. Browser-check both languages, narrow screens and switching with unsaved forms. Integration tests include the German encryption gate, metadata and language preferences. Browser data unit tests cover translated tax reminders and CSV exports without translating user data. They use fictional local fixtures and clean them up.

Encryption setup, key verification, data unlock passphrase unlock, key-loss recovery and encrypted backup controls must all use the same English/German catalogue. Recovery-key and encrypted-envelope formats are locale-independent. Never localize or log key material.

Registration, password and passkey sign-in, account management and email recovery use the same catalogue. Account emails follow the request language cookie or `Accept-Language`. Keep business records and encryption secrets out of account mail. The browser or operating system supplies authenticator prompts.

For each new [tax year](accounting.md#adding-a-tax-year), check both languages against the same expected field identifiers and amounts. Translate descriptions, period names, eligibility messages and exclusions. Changing language must preserve the selected year, calculations, saved evidence and invoice language. The [annual test plan](tax-year-testing.md) includes bilingual browser checks.
