"use client";

import { useEffect, useId, useRef, useState } from "react";
import Select from "react-select";

export type SelectOption = { value: string; label: string };

export function SelectField({
  options,
  value,
  defaultValue = "",
  onChange,
  name,
  placeholder = "Select…",
  required = false,
  disabled = false,
  searchable = false,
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
  className?: string;
  "aria-label"?: string;
}) {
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
        options={options}
        value={options.find((option) => option.value === (value ?? selected)) ?? null}
        onChange={(option) => {
          const next = option?.value ?? "";
          setSelected(next);
          onChange?.(next);
        }}
        placeholder={placeholder}
        noOptionsMessage={() => "No matches found"}
        components={{ IndicatorSeparator: null }}
        tabSelectsValue={false}
        menuPlacement="auto"
        menuPosition="fixed"
        menuPortalTarget={portal}
        menuShouldScrollIntoView={false}
        maxMenuHeight={240}
        styles={{ menuPortal: (base) => ({ ...base, zIndex: 100 }) }}
      />
    </div>
  );
}
