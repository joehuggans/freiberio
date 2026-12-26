/**
 * @file Shared account credential inputs for setup, change and reset. Keep these
 * separate from the encryption gate's device passphrase fields.
 */

"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useLanguage } from "./language-provider";
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "@/lib/password-policy";
import type { Message } from "@/lib/i18n";

/**
 * Use password-manager hints for the requested credential. Apply the current minimum
 * length only when choosing a new password.
 */
export function AccountPasswordField({name, label, current = false, disabled = false}: {
  name: string; label: Message; current?: boolean; disabled?: boolean;
}) {
  const {t} = useLanguage();
  const [visible, setVisible] = useState(false);
  return <label>{t(label)}<span className="account-password-field">
    <input name={name} type={visible ? "text" : "password"} required disabled={disabled}
      autoComplete={current ? "current-password" : "new-password"}
      minLength={current ? undefined : PASSWORD_MIN_LENGTH} maxLength={PASSWORD_MAX_LENGTH} />
    <button type="button" className="text-button" disabled={disabled} onClick={() => setVisible(!visible)}
      aria-label={t(visible ? "Hide account password" : "Show account password")} aria-pressed={visible}>
      {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
    </button>
  </span></label>;
}

export function NewAccountPasswordFields({disabled = false}: {disabled?: boolean}) {
  const {t} = useLanguage();
  return <>
    <AccountPasswordField name="newPassword" label={"New account password"} disabled={disabled} />
    <AccountPasswordField name="confirmPassword" label={"Confirm account password"} disabled={disabled} />
    <p className="field-note">{t("Use 15–128 characters. This is separate from your data unlock passphrase.")}</p>
  </>;
}
