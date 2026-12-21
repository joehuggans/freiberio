import { PDFDocument, PageSizes, rgb, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { currencyDigits } from "./billing";
import { intlLocale } from "./i18n";
import type { DraftInvoice } from "./invoices";
import type { Issued } from "./invoice-issue";

async function font(name: string) {
  const res = await fetch("/fonts/" + name + ".ttf");
  if (!res.ok) throw new Error("Could not load the PDF fonts.");
  return res.arrayBuffer();
}

// Layout uses points from the top left. Split even a single long word or row
// across pages, repeat the invoice identity and keep totals with their labels.
export async function renderInvoice(
  i: DraftInvoice,
  d: Issued,
  draft: boolean,
  fonts: Promise<ArrayBuffer[]> = Promise.all([
    font("DejaVuSans"),
    font("DejaVuSans-Bold"),
  ]),
  adjustment?: import("./invoice-adjustment").Adjustment,
) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [regular, bold] = await Promise.all(
    (await fonts).map((f) =>
      pdf.embedFont(f, {
        subset: true,
        features: { liga: false, clig: false, kern: false },
      }),
    ),
  );
  const glyphs = new Set(regular.getCharacterSet());
  const ink = rgb(0.1, 0.18, 0.28),
    blue = rgb(0.1, 0.32, 0.56),
    muted = rgb(0.3, 0.39, 0.49),
    pale = rgb(0.92, 0.95, 0.99);
  const [width, height] = PageSizes.A4;
  const left = 42,
    right = width - left,
    limit = height - 62;
  const l = d.labels,
    s = d.seller,
    b = d.buyer;
  const locale = intlLocale(d.language);
  const digits = currencyDigits(i.currencyCode);
  const amounts = new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  const money = (v: number) =>
    amounts.format((adjustment && v ? -v : v) / 10 ** digits);
  const date = (v: string) =>
    !v
      ? "—"
      : new Date(v).toLocaleDateString(locale, {
          timeZone: "UTC",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        });
  const identity = draft
    ? l.draft.toUpperCase()
    : (adjustment?.number ?? d.number);
  const title = adjustment?.title ?? l.title;
  pdf.setTitle(title + " · " + identity);
  pdf.setLanguage(d.language);
  let page: PDFPage,
    y = 0;
  function text(
    value: string,
    x: number,
    top: number,
    size = 10,
    heavy = false,
    color = ink,
    alignRight = false,
    max = right - left,
  ) {
    const face = heavy ? bold : regular;
    const w = face.widthOfTextAtSize(value, size);
    if (w > max) size *= max / w;
    page.drawText(value, {
      x: x - (alignRight ? Math.min(max, w) : 0),
      y: height - top - size,
      size,
      font: face,
      color,
    });
  }
  function bar(top: number, h: number, color = pale) {
    page.drawRectangle({
      x: left,
      y: height - top - h,
      width: right - left,
      height: h,
      color,
    });
  }
  function start() {
    page = pdf.addPage(PageSizes.A4);
    bar(30, 3, blue);
    text(title, left, 44, 21, true, ink, false, adjustment ? 205 : undefined);
    text(identity, right, 46, 16, true, blue, true, 300);
    if (!draft) text(l.number, right, 34, 8, false, muted, true);
    y = 92;
  }
  function ensure(h: number) {
    if (y + h > limit) start();
  }
  function wrap(value: string, max: number, size = 10) {
    const lines: string[] = [];
    for (const para of value
      .normalize("NFC")
      .replace(/\r\n?/g, "\n")
      .replace(/\t/g, "    ")
      .split("\n")) {
      let line = "";
      for (const token of para.split(/(\s+)/u)) {
        for (const c of token)
          if (!glyphs.has(c.codePointAt(0)!))
            throw new Error(
              "The PDF font cannot display a character. Check the names, descriptions and notes.",
            );
        if (regular.widthOfTextAtSize(line + token, size) <= max) {
          line += token;
          continue;
        }
        if (line.trim()) lines.push(line.trimEnd());
        line = "";
        for (const c of token.trimStart()) {
          if (regular.widthOfTextAtSize(line + c, size) > max) {
            lines.push(line);
            line = "";
          }
          line += c;
        }
      }
      lines.push(line.trimEnd());
    }
    return lines;
  }
  function block(title: string, values: string[]) {
    const lines = values.filter(Boolean).flatMap((v) => wrap(v, right - left));
    if (!lines.length) return;
    ensure(Math.min(42 + lines.length * 14, 170));
    y += 14;
    text(title, left, y, 10, true, blue);
    y += 18;
    for (const line of lines) {
      ensure(15);
      text(line, left, y);
      y += 14;
    }
  }
  start();
  if (s.logo) {
    const logo = await pdf.embedJpg(s.logo);
    const fit = logo.scaleToFit(140, 46);
    page!.drawImage(logo, { x: left, y: height - y - fit.height, ...fit });
    y += fit.height + 14;
  }
  function party(p: Issued["buyer"], extra: string[]) {
    return [
      p.name,
      ...extra,
      p.addressLine1,
      p.addressLine2,
      p.postalCode + " " + p.city,
      p.country,
      p.vatId && l.vatId + " · " + p.vatId,
    ]
      .filter(Boolean)
      .flatMap((v) => wrap(v, 239));
  }
  const seller = party(s, [s.tradingName]);
  for (const v of [
    s.taxNumber && l.tax + " · " + s.taxNumber,
    s.email,
    s.phone,
  ])
    if (v) seller.push(...wrap(v, 239));
  const buyer = party(
    adjustment
      ? { ...b, addressLine1: adjustment.address || adjustment.previous }
      : b,
    [],
  );
  text(l.seller, left, y, 10, true, blue);
  text(l.buyer, 310, y, 10, true, blue);
  y += 19;
  for (let k = 0; k < Math.max(seller.length, buyer.length); k++) {
    ensure(15);
    if (seller[k]) text(seller[k], left, y, 10, k === 0, ink, false, 239);
    if (buyer[k]) text(buyer[k], 310, y, 10, k === 0, ink, false, 239);
    y += 14;
  }
  if (adjustment) {
    block(adjustment.reference, [d.number + " · " + date(d.date)]);
    block(adjustment.reasonLabel, [adjustment.reason]);
    if (adjustment.kind === "details")
      block(adjustment.changeLabel, [adjustment.previous, adjustment.address]);
  }
  ensure(120);
  y += 22;
  for (const [x, title, v] of [
    [left, l.date, date(adjustment?.date ?? d.date)],
    [
      185,
      l.service,
      date(d.from) + (d.from === d.to ? "" : " – " + date(d.to)),
    ],
    [425, adjustment ? "" : l.due, adjustment ? "" : date(d.due)],
  ] as const) {
    text(title, x, y, 9, true, muted);
    text(v, x, y + 16);
  }
  y += 56;
  function header() {
    bar(y, 26, blue);
    [
      l.description,
      l.qty,
      l.rate,
      l.vat,
      l.net + " · " + i.currencyCode,
    ].forEach((label, k) =>
      text(
        label,
        [left + 8, 302, 393, 449, right - 8][k],
        y + 7,
        9,
        true,
        rgb(1, 1, 1),
        k > 0,
        [160, 78, 82, 50, 86][k],
      ),
    );
    y += 36;
  }
  if (adjustment?.kind !== "details") {
    header();
    const groups = new Map<
      string,
      { net: number; tax: number; label: string; taxable: boolean }
    >();
    i.lines.forEach((line, k) => {
      const note = d.notices[k],
        rate = line.vatRateBasisPoints!;
      const label =
        line.vatRateBasisPoints === null
          ? "—"
          : note || (rate / 100).toLocaleString(locale) + "%";
      const group = groups.get(label) ?? {
        net: 0,
        tax: 0,
        label,
        taxable: rate > 0,
      };
      group.net += line.amountMinor;
      group.tax += line.vatAmountMinor!;
      groups.set(label, group);
      const desc = wrap(line.description, 160, 9.5);
      if (y + Math.min(desc.length * 14 + 16, 160) > limit) {
        start();
        header();
      }
      const qty =
        Number(line.quantity).toLocaleString(locale, {
          maximumFractionDigits: 6,
        }) +
        " " +
        (line.unit === "HOUR" ? l.hour : l.item);
      text(qty, 302, y, 9, false, ink, true, 82);
      text(money(line.unitRateMinor), 393, y, 9, false, ink, true, 82);
      text(note ? "—" : label, 449, y, 9, false, ink, true, 50);
      text(money(line.amountMinor), right - 8, y, 9, true, ink, true, 86);
      for (const row of desc) {
        if (y + 14 > limit) {
          start();
          header();
        }
        text(row, left + 8, y, 9.5);
        y += 14;
      }
      if (note)
        for (const row of wrap(note, right - left - 16, 9)) {
          if (y + 14 > limit) {
            start();
            header();
          }
          text(row, left + 8, y, 9, false, muted);
          y += 14;
        }
      y += 6;
      bar(y, 1);
      y += 10;
    });
    ensure(86);
    text(l.subtotal, left + 8, y, 10, true);
    text(money(i.subtotalMinor), right - 8, y, 10, true, ink, true);
    y += 23;
    for (const g of groups.values()) {
      const rows = wrap(g.label, 278, 9);
      ensure(Math.min(rows.length * 13 + 12, 180));
      text(
        l.net + " " + money(g.net),
        right - 118,
        y,
        9,
        false,
        muted,
        true,
        101,
      );
      if (g.taxable)
        text(
          l.vat + " " + money(g.tax),
          right - 8,
          y,
          9,
          false,
          muted,
          true,
          104,
        );
      for (const row of rows) {
        ensure(14);
        text(row, left + 8, y, 9, false, muted);
        y += 13;
      }
      y += 8;
    }
    ensure(45);
    bar(y, 34);
    text(adjustment?.totalLabel ?? l.total, left + 8, y + 8, 12, true, blue);
    text(
      i.currencyCode +
        " " +
        (i.totalMinor === null ? "—" : money(i.totalMinor)),
      right - 8,
      y + 8,
      12,
      true,
      blue,
      true,
    );
    y += 44;
  }
  if (!adjustment) {
    block(l.payment, [
      s.accountHolder && l.holder + " · " + s.accountHolder,
      s.iban && l.iban + " · " + s.iban,
      s.bic && l.bic + " · " + s.bic,
      !draft ? l.reference + " · " + d.number : "",
    ]);
    block(l.reductions, [d.reductions]);
    block(l.notes, [i.notes]);
  }
  pdf.getPages().forEach((p, k, all) => {
    page = p;
    bar(height - 43, 1);
    text(identity, left, height - 36, 8, true, muted);
    text(
      l.page + " " + (k + 1) + " / " + all.length,
      right,
      height - 36,
      8,
      false,
      muted,
      true,
    );
  });
  return pdf.save();
}
