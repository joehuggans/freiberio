/**
 * @file Profile controls for the invoice sequence and document logo. Keep the saved
 * image compatible with logoSchema in src/lib/invoice-number.ts.
 */

import { useState } from "react";
import { berlinDay, invoiceNumber, type Numbering } from "@/lib/invoice-number";
import { useLanguage } from "./language-provider";

/**
 * Edit the profile's numbering and logo draft through callbacks. Saving these
 * settings does not regenerate previously issued documents.
 */
export function InvoiceSettings({
  numbering: n,
  logo,
  onNumbering,
  onLogo,
}: {
  numbering: Numbering;
  logo?: string;
  onNumbering: (n: Numbering) => void;
  onLogo: (l: string) => void;
}) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState(false);

  /**
   * Scale a local JPEG or PNG to the logo area, flatten transparency onto white and
   * bound the encoded JPEG before replacing the draft value.
   */
  async function load(file: File) {
    setFailed(false);
    try {
      if (
        !["image/jpeg", "image/png"].includes(file.type) ||
        file.size > 3000000
      )
        throw new RangeError();
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 500 / bitmap.width, 180 / bitmap.height);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const data = canvas.toDataURL("image/jpeg", 0.88);
      if (data.length > 120000) throw new RangeError();
      onLogo(data);
    } catch {
      setFailed(true);
    }
  }
  return (
    <>
      <h3>{t("Invoice numbering")}</h3>
      <div className="form-two">
        <label>
          {t("Prefix (optional)")}
          <input
            value={n.prefix}
            maxLength={16}
            onChange={(e) =>
              onNumbering({ ...n, prefix: e.target.value.toUpperCase() })
            }
          />
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={n.year}
            onChange={(e) => onNumbering({ ...n, year: e.target.checked })}
          />
          {t("Include year")}
        </label>
      </div>
      <div className="form-two">
        <label>
          {t("Next number")}
          <input
            type="number"
            min={1}
            max={999999999}
            required
            value={n.next || ""}
            onChange={(e) =>
              onNumbering({ ...n, next: Number(e.target.value) })
            }
          />
        </label>
        <label>
          {t("Minimum digits")}
          <input
            type="number"
            min={1}
            max={9}
            required
            value={n.digits || ""}
            onChange={(e) =>
              onNumbering({
                ...n,
                digits: Math.min(10, Number(e.target.value)),
              })
            }
          />
        </label>
      </div>
      <strong>
        {t("Next invoice · {number}", {
          number: invoiceNumber(n, berlinDay()),
        })}
      </strong>
      <p className="field-note">
        {t(
          "The sequence continues across years. Start above any numbers already used elsewhere. Only issuing advances the counter automatically.",
        )}
      </p>
      <label>
        {t("Invoice logo (PNG or JPEG, up to 3 MB)")}
        <input
          type="file"
          accept="image/png,image/jpeg"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void load(f);
            e.target.value = "";
          }}
        />
      </label>
      {failed && <p role="alert">{t("Choose a smaller PNG or JPEG logo.")}</p>}
      {logo && (
        <div className="invoice-toolbar">
          <img
            src={logo}
            style={{ maxWidth: "100%", maxHeight: 70 }}
            alt={t("Invoice logo")}
          />
          <button
            type="button"
            className="button secondary small"
            onClick={() => onLogo("")}
          >
            {t("Remove logo")}
          </button>
        </div>
      )}
    </>
  );
}
