/**
 * @file Edit a project colour as a preset or custom hex value. Keep the saved
 * identity separate from theme-specific shades in src/lib/project-colors.ts.
 */

"use client";

import { useLanguage } from "@/components/language-provider";

import { useState } from "react";
import { Check } from "lucide-react";
import { PROJECT_COLORS, projectColorCss } from "@/lib/project-colors";

/**
 * Preserve the custom colour while the user tries a preset. Submit the selected hex
 * value under the form's project colour field.
 */
export function ProjectColorPicker({
  value,
  disabled,
}: {
  value: string;
  disabled: boolean;
}) {
  const { t } = useLanguage();
  const initial = value.toLowerCase();
  const [choice, setChoice] = useState(
    PROJECT_COLORS.some((color) => color.value === initial)
      ? initial
      : "custom",
  );
  const [custom, setCustom] = useState(initial);
  const selected = choice === "custom" ? custom : choice;

  return (
    <fieldset className="project-palette" disabled={disabled}>
      <legend>{t("Project colour")}</legend>
      <input type="hidden" name="color" value={selected} />
      <div className="project-palette-grid">
        {PROJECT_COLORS.map((color) => (
          <label
            className="project-swatch"
            key={color.value}
            title={t(color.name)}
          >
            <input
              type="radio"
              name="projectColorChoice"
              value={color.value}
              aria-label={t(color.name)}
              checked={choice === color.value}
              onChange={() => setChoice(color.value)}
            />
            <span style={{ background: projectColorCss(color.value) }}>
              <Check size={20} aria-hidden="true" />
            </span>
          </label>
        ))}
      </div>
      <label className="check-label project-custom-choice">
        <input
          type="radio"
          name="projectColorChoice"
          value="custom"
          checked={choice === "custom"}
          onChange={() => setChoice("custom")}
        />
        {t("Custom colour")}
      </label>
      {choice === "custom" && (
        <div className="project-custom-color">
          <label>
            {t("Choose colour")}
            <input
              type="color"
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
            />
          </label>
          <span
            className="project-custom-preview"
            style={{ color: projectColorCss(custom) }}
          >
            {t("Project colour preview")}
          </span>
          <p className="field-note">
            {t("Shades adjust for readability in light and dark themes.")}
          </p>
        </div>
      )}
    </fieldset>
  );
}
