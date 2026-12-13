"use client";
import { useLanguage } from "@/components/language-provider";
import { useState } from "react";
import {
  Clock3,
  Layers3,
  ReceiptText,
  Download,
  Eye,
  EyeOff,
  Github,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { Brand } from "./brand";
import { ThemeToggle } from "./theme-toggle";
import { LanguageSwitcher } from "./language-switcher";
export function SignIn({
  firstUser,
  allowSignup,
  returnTo,
}: {
  firstUser: boolean;
  allowSignup: boolean;
  returnTo: string;
}) {
  const { t, errorText } = useLanguage();
  const [signup, setSignup] = useState(firstUser),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [show, setShow] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(e.currentTarget);
    try {
      const args = {
        email: String(form.get("email")),
        password: String(form.get("password")),
      };
      const result = signup
        ? await authClient.signUp.email({
            ...args,
            name: String(form.get("name")),
          })
        : await authClient.signIn.email(args);
      if (result.error)
        setError(
          result.error.message || "Unable to sign in. Please try again.",
        );
      else window.location.assign(returnTo);
    } catch {
      setError("Could not connect. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-page">
      <section className="auth-story">
        <header className="auth-header">
          <Brand />
          <div className="auth-header-actions">
            <a
              className="open-source-link"
              href="https://github.com/joehuggans/freiberio"
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("Open source on GitHub (opens in a new tab)")}
            >
              <Github size={18} aria-hidden="true" />
              <span>{t("Open source")}</span>
            </a>
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </header>
        <div className="auth-intro">
          <span className="eyebrow">{t("FOR FREELANCERS IN GERMANY")}</span>
          <h1>
            {t("Free time tracking")}
            <br />
            <span className="auth-highlight">{t("and invoicing.")}</span>
          </h1>
          <p>
            {t(
              "Track your work, manage clients and turn billable hours into invoices, with support for multiple currencies.",
            )}
          </p>
          <div className="auth-features">
            <span>
              <Clock3 size={19} /> {t("Timers, manual entries and reports")}
            </span>
            <span>
              <Layers3 size={19} /> {t("Client and project hourly rates")}
            </span>
            <span>
              <ReceiptText size={19} /> {t("Invoices with flexible VAT")}
            </span>
            <span>
              <Download size={19} /> {t("PDF invoice exports")}
            </span>
          </div>
        </div>
        <div className="auth-foot">freiberio.de</div>
      </section>
      <main className="auth-form-panel">
        <div className="auth-form-wrap">
          <span className="eyebrow">{t("YOUR WORKSPACE")}</span>
          <h2>{signup ? t("Make yourself at home.") : t("Welcome back.")}</h2>
          <p>
            {signup
              ? t("Create your account to start tracking with Freiberio.")
              : t("Sign in to pick up where you left off.")}
          </p>
          <form onSubmit={submit}>
            {signup && (
              <label>
                {t("Your name")}
                <input
                  name="name"
                  autoComplete="name"
                  required
                  maxLength={120}
                  placeholder="Joe"
                />
              </label>
            )}
            <label>
              {t("Email address")}
              <input
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder="you@example.com"
              />
            </label>
            <label>
              {t("Password")}
              <div className="password-field">
                <input
                  name="password"
                  type={show ? "text" : "password"}
                  autoComplete={signup ? "new-password" : "current-password"}
                  required
                  minLength={signup ? 12 : 1}
                  maxLength={128}
                  placeholder={
                    signup
                      ? t("At least 12 characters")
                      : t("Enter your password")
                  }
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setShow(!show)}
                  aria-label={show ? t("Hide password") : t("Show password")}
                >
                  {show ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>
            {error && (
              <div className="error-message" role="alert">
                {errorText(error)}
              </div>
            )}
            <button className="button primary auth-submit" disabled={busy}>
              {busy
                ? t("Please wait…")
                : signup
                  ? t("Create account")
                  : t("Sign in")}
            </button>
          </form>
          {allowSignup && !firstUser && (
            <button
              className="text-button auth-switch"
              onClick={() => {
                setSignup(!signup);
                setError("");
              }}
            >
              {signup
                ? t("Already have an account? Sign in")
                : t("New here? Create an account")}
            </button>
          )}
          {firstUser && (
            <p className="auth-note">
              {t(
                "This will be your private workspace. Registration closes once your account is created.",
              )}
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
