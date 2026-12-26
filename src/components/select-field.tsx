/**
 * @file Shared react-select integration for localised forms. Keep text labels
 * searchable and accessible when a richer option is displayed.
 */

"use client";

import { useLanguage } from "@/components/language-provider";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Select from "react-select";

export type SelectOption = {
  value: string;
  label: string;
  // Keep the text label for filtering and screen reader announcements.
  labelContent?: ReactNode;
  description?: string;
  group?: string;
  keywords?: string;
};

/**
 * Support both controlled selections and named form values. Place the menu inside an
 * enclosing native dialog so it stays in the interactive layer.
 */
export function SelectField({
  options,
  value,
  defaultValue = "",
  onChange,
  name,
  placeholder,
  required = false,
  disabled = false,
  searchable = false,
  singleLine = false,
  maxMenuWidth,
  maxMenuHeight = 240,
  className = "",
  "aria-label": ariaLabel,
}: {
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  name?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  searchable?: boolean;
  singleLine?: boolean;
  maxMenuWidth?: number;
  maxMenuHeight?: number;
  className?: string;
  "aria-label"?: string;
}) {
  const { t } = useLanguage();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(defaultValue);
  const [portal, setPortal] = useState<HTMLElement | null>(null);

  useEffect(() => {
    // Native dialogs live in the top layer; their menus must stay inside it.
    setPortal(root.current?.closest("dialog") ?? document.body);
  }, []);

  return (
    <div ref={root} className={`app-select ${className}`}>
      <Select<SelectOption, false>
        instanceId={id}
        inputId={`${id}-input`}
        className="hw-select"
        classNamePrefix="hw-select"
        unstyled
        aria-label={ariaLabel}
        name={name}
        required={required}
        isDisabled={disabled}
        isSearchable={searchable}
        options={
          options.some((x) => x.group)
            ? Array.from(new Set(options.map((x) => x.group))).map((label) => ({
                label,
                options: options.filter((x) => x.group === label),
              }))
            : options
        }
        filterOption={({ data }, q) =>
          [data.label, data.group, data.description, data.keywords]
            .join(" ")
            .toLowerCase()
            .includes(q.trim().toLowerCase())
        }
        formatOptionLabel={(option, { context }) => {
          const content = option.labelContent ?? option.label;
          const label = singleLine ? (
            <span className="select-single-line" title={option.label}>
              {content}
            </span>
          ) : content;
          if (context !== "menu" || !option.description) return label;
          return (
            <span className="select-option-detail">
              <span>{label}</span>
              <span className="select-option-description">
                {option.description}
              </span>
            </span>
          );
        }}
        value={
          options.find((option) => option.value === (value ?? selected)) ?? null
        }
        onChange={(option) => {
          const next = option?.value ?? "";
          setSelected(next);
          onChange?.(next);
        }}
        placeholder={placeholder ?? t("Select…")}
        noOptionsMessage={() => t("No matches found")}
        loadingMessage={() => t("Please wait…")}
        ariaLiveMessages={{
          guidance: ({ isSearchable }) =>
            t(
              isSearchable
                ? "Type to search. Use Up and Down to choose, Enter to select, Escape to close."
                : "Select an option, then press Enter.",
            ),
          onChange: ({ label }) => t("{label} selected.", { label }),
          onFocus: ({ label }) => t("{label} focused.", { label }),
          onFilter: ({ resultsMessage }) => resultsMessage,
        }}
        screenReaderStatus={({ count }) =>
          t("{count} results available.", { count })
        }
        components={{ IndicatorSeparator: null }}
        tabSelectsValue={false}
        menuPlacement="auto"
        menuPosition="fixed"
        menuPortalTarget={portal}
        menuShouldScrollIntoView={false}
        maxMenuHeight={maxMenuHeight}
        styles={{
          menuPortal: (base, { rect }) => {
            const style = { ...base, zIndex: 100 };
            if (!maxMenuWidth) return style;
            const gutter = 8;
            const viewport = document.documentElement.clientWidth;
            const left = Math.max(gutter, rect.left);
            const roomOnRight = viewport - left - gutter;
            return {
              ...style,
              left,
              "& .hw-select__menu": {
                width: "max-content",
                maxWidth: Math.min(maxMenuWidth, viewport - 2 * gutter),
                // Move only the overflowing part of the menu back on screen.
                transform: `translateX(min(0px, calc(${roomOnRight}px - 100%)))`,
              },
            };
          },
        }}
      />
    </div>
  );
}
