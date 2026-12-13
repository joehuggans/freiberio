"use client";
import { useState } from "react";
import { Clock3, Layers3, BarChart3, Eye, EyeOff } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { Brand } from "./brand";
import { ThemeToggle } from "./theme-toggle";
export function SignIn({
  firstUser,
  allowSignup,
}: {
  firstUser: boolean;
  allowSignup: boolean;
}) {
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
      else window.location.assign("/");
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
          <ThemeToggle />
        </header>
        <div className="auth-intro">
          <span className="eyebrow">FOR FREELANCERS IN GERMANY</span>
          <h1>
            Simple, free
            <br />
            <span className="auth-highlight">time tracking.</span>
          </h1>
          <p>
            Track your hours, manage clients and projects, and keep your billable
            work organised.
          </p>
          <div className="auth-features">
            <span>
              <Clock3 size={19} /> Track as you go
            </span>
            <span>
              <Layers3 size={19} /> Keep clients in order
            </span>
            <span>
              <BarChart3 size={19} /> See the whole picture
            </span>
          </div>
        </div>
        <div className="auth-foot">freiberio.de</div>
      </section>
      <main className="auth-form-panel">
        <div className="auth-form-wrap">
          <span className="eyebrow">YOUR WORKSPACE</span>
          <h2>{signup ? "Make yourself at home." : "Welcome back."}</h2>
          <p>
            {signup
              ? "Create your account to start tracking with Freiberio."
              : "Sign in to pick up where you left off."}
          </p>
          <form onSubmit={submit}>
            {signup && (
              <label>
                Your name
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
              Email address
              <input
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder="you@example.com"
              />
            </label>
            <label>
              Password
              <div className="password-field">
                <input
                  name="password"
                  type={show ? "text" : "password"}
                  autoComplete={signup ? "new-password" : "current-password"}
                  required
                  minLength={signup ? 12 : 1}
                  maxLength={128}
                  placeholder={
                    signup ? "At least 12 characters" : "Enter your password"
                  }
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setShow(!show)}
                  aria-label={show ? "Hide password" : "Show password"}
                >
                  {show ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>
            {error && (
              <div className="error-message" role="alert">
                {error}
              </div>
            )}
            <button className="button primary auth-submit" disabled={busy}>
              {busy ? "Please wait…" : signup ? "Create account" : "Sign in"}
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
                ? "Already have an account? Sign in"
                : "New here? Create an account"}
            </button>
          )}
          {firstUser && (
            <p className="auth-note">
              This will be your private workspace. Registration closes once your
              account is created.
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
