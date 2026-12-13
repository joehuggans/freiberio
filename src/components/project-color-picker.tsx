"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import { PROJECT_COLORS, projectColorCss } from "@/lib/project-colors";

export function ProjectColorPicker({
  value,
  disabled,
}: {
  value: string;
  disabled: boolean;
}) {
  const initial = value.toLowerCase();
  const [choice, setChoice] = useState(
    PROJECT_COLORS.some((color) => color.value === initial) ? initial : "custom",
  );
  const [custom, setCustom] = useState(initial);
  const selected = choice === "custom" ? custom : choice;

  return (
    <fieldset className="project-palette" disabled={disabled}>
      <legend>Project colour</legend>
      <input type="hidden" name="color" value={selected} />
      <div className="project-palette-grid">
        {PROJECT_COLORS.map((color) => (
          <label className="project-swatch" key={color.value} title={color.name}>
            <input
              type="radio"
              name="projectColorChoice"
              value={color.value}
              aria-label={color.name}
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
        Custom colour
      </label>
      {choice === "custom" && (
        <div className="project-custom-color">
          <label>
            Choose colour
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
            Project colour preview
          </span>
          <p className="field-note">
            Shades adjust for readability in light and dark themes.
          </p>
        </div>
      )}
    </fieldset>
  );
}
