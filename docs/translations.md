# English and German

Freiberio supports exactly English (`en`) and German (`de`). Every new feature must include both languages. This requirement applies to interface text, accessible names, validation and confirmation messages, exports, metadata and future generated invoices/PDFs. No third-language framework or locale-prefixed routes are needed.

The selector in the public header and workspace top bar saves a one-year `freiberio-language` preference cookie for this browser. Without a saved choice, the server selects the highest-priority supported browser language from `Accept-Language`, falling back to English. A shared client provider receives that initial language, so server HTML, metadata and the hydrated interface agree. Switching updates the context and refreshes server content without remounting forms or changing URLs. The logo uses `WorkspaceLink` to return to `/`, respecting unsaved-change guards.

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

Tax reminders and CSV headings/statuses are translated on the server. Their dates, selection logic, machine identifiers and exported user data stay unchanged. Future invoice issuing must explicitly decide the document language and snapshot generated text; changing the interface language must never rewrite an issued invoice.

## Verification

`npm test` includes catalogue placeholder checks, language negotiation, formatting, translated tax reminders and source checks for hard-coded JSX/accessibility copy and application errors. Run `npm run typecheck` and `npm run build` too. Browser-check both languages, narrow screens and switching with unsaved forms. Integration tests include German server HTML, metadata, tax reminders and CSV exports. They use fictional local fixtures and clean them up.
