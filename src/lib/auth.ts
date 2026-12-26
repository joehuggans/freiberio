/**
 * @file Server authentication configuration for Better Auth. Account sessions
 * authorise access to encrypted storage. The separate browser unlock is described in
 * docs/encryption.md. See docs/authentication.md for registration and recovery.
 */

import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { magicLink } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { db } from "./db";
import { accountPassword } from "./account-password";
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "./password-policy";
import { confirmedRegistration, confirmationRequired } from "./registration";
import { authLocale, canSendSignInEmail } from "./auth-policy";
import { authMailConfigured, sendAuthEmail } from "./auth-mail";

const origin = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000");
// Better Auth hashes the whole token, so a link issued before named requests
// required confirmation cannot acquire this version at redemption.
const linkVersion = "v2.";

/**
 * Configure account endpoints and persistence hooks. Request checks control email and
 * passkey access. Creation hooks enforce the registration rules again when the link
 * is redeemed.
 */
export const auth = betterAuth({
  appName: "Freiberio",
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: prismaAdapter(db, { provider: "mysql", transaction: true }),
  emailAndPassword: {
    enabled: true,
    // Registration remains email-link-first; passwords never create users.
    disableSignUp: true,
    requireEmailVerification: true,
    minPasswordLength: PASSWORD_MIN_LENGTH,
    maxPasswordLength: PASSWORD_MAX_LENGTH,
    resetPasswordTokenExpiresIn: 600,
    revokeSessionsOnPasswordReset: true,
    onPasswordReset: async ({user}) => {
      await db.verification.deleteMany({where: {value: user.id}});
    },
    sendResetPassword: async ({user, token}, request) => {
      if (!user.emailVerified) return;
      // Fragments stay in the browser, out of server request/referrer logs.
      const url = new URL("/reset-password", origin);
      url.hash = new URLSearchParams({token}).toString();
      try { await sendAuthEmail(user.email, url.href, authLocale(request?.headers), "reset"); }
      catch { console.error("Account email delivery failed."); }
    },
  },
  verification: {storeIdentifier: {default: "plain", overrides: {"reset-password:": "hashed"}}},
  plugins: [
    accountPassword,
    passkey({
      rpID: origin.hostname,
      rpName: "Freiberio",
      origin: origin.origin,
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      registration: { requireSession: true },
    }),
    magicLink({
      expiresIn: 600,
      storeToken: "hashed",
      generateToken: () => linkVersion + randomBytes(32).toString("base64url"),
      // The database creation hook also checks registration at redemption time.
      disableSignUp: false,
      sendMagicLink: async ({ email, url, metadata }, ctx) => {
        const started = Date.now();
        try {
          const user = await db.user.findUnique({
            where: { email: email.toLowerCase() },
            select: { emailVerified: true },
          });
          const signupAllowed = process.env.ALLOW_SIGNUP === "true" || await db.user.count() === 0;
          if (canSendSignInEmail(user, signupAllowed, confirmedRegistration(ctx?.body?.name, metadata)))
            await sendAuthEmail(email, url, authLocale(ctx?.request?.headers), "signin");
        } catch {
          // Same response for unknown addresses, disabled recovery and delivery
          // failure. Never log the link, recipient, credentials or provider error.
          console.error("Account email delivery failed.");
        } finally {
          // A minimum response time reduces the difference between skipped and
          // attempted delivery. A slow relay can still take longer.
          const remaining = 500 - (Date.now() - started);
          if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
        }
      },
    }),
  ],
  emailVerification: {
    expiresIn: 600,
    autoSignInAfterVerification: false,
    sendVerificationEmail: async ({ user, url }, request) => {
      await sendAuthEmail(user.email, url, authLocale(request?.headers), "verify");
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-up/email")
        throw new APIError("FORBIDDEN", {message: "Verify your email using a sign-in link before creating an account."});
      if (ctx.path === "/sign-in/magic-link" && ctx.body?.name !== undefined &&
          !confirmedRegistration(ctx.body.name, ctx.body.metadata))
        throw new APIError("BAD_REQUEST", { message: confirmationRequired });
      if (ctx.path === "/change-password") {
        // A session refresh can extend expiry without a new sign-in.
        // Measure freshness from creation and enforce revocation here
        // regardless of the options submitted by the account form.
        const session = await getSessionFromCtx(ctx);
        if (!session || Date.now() - new Date(session.session.createdAt).getTime() >= 600_000)
          throw new APIError("UNAUTHORIZED", {message: "Sign in again before changing your account password."});
        const user = await db.user.findUnique({where: {id: session.user.id}, select: {emailVerified: true}});
        if (!user?.emailVerified)
          throw new APIError("FORBIDDEN", {message: "Verify your email before setting an account password."});
        ctx.body.revokeOtherSessions = true;
      }
      if (["/sign-in/magic-link", "/request-password-reset"].includes(ctx.path) && !authMailConfigured())
        throw new APIError("SERVICE_UNAVAILABLE", { message: "Email delivery is not configured." });
      if (ctx.path === "/send-verification-email") {
        const session = await getSessionFromCtx(ctx);
        if (!session) throw new APIError("UNAUTHORIZED", { message: "Please sign in." });
        if (typeof ctx.body?.email !== "string" || ctx.body.email.toLowerCase() !== session.user.email.toLowerCase())
          throw new APIError("FORBIDDEN", { message: "Use your account email address." });
      }
      if (["/passkey/update-passkey", "/passkey/delete-passkey"].includes(ctx.path)) {
        const session = await getSessionFromCtx(ctx);
        if (!session || Date.now() - new Date(session.session.createdAt).getTime() > 600_000)
          throw new APIError("UNAUTHORIZED", { message: "Sign in again before changing your passkeys." });
        if (ctx.path === "/passkey/delete-passkey") {
          const user = await db.user.findUnique({ where: { id: session.user.id }, select: { emailVerified: true } });
          if (!user?.emailVerified || !authMailConfigured())
            throw new APIError("FORBIDDEN", { message: "Verify your recovery email before removing a passkey." });
        }
      }
      if (["/passkey/verify-registration", "/passkey/update-passkey"].includes(ctx.path)) {
        if (ctx.body?.name !== undefined && (typeof ctx.body.name !== "string" || ctx.body.name.length > 80))
          throw new APIError("BAD_REQUEST", { message: "Use a passkey name of at most 80 characters." });
      }
      if (ctx.path === "/passkey/verify-registration" &&
          (typeof ctx.body?.response?.id !== "string" || ctx.body.response.id.length > 768))
        throw new APIError("BAD_REQUEST", { message: "This passkey could not be saved. Try another authenticator." });
      if (ctx.path === "/passkey/verify-authentication") {
        const session = await getSessionFromCtx(ctx);
        const credential = typeof ctx.body?.response?.id === "string"
          ? await db.passkey.findUnique({ where: { credentialID: ctx.body.response.id }, select: { userId: true, credentialID: true } }) : null;
        // Credential identifiers are case-sensitive even on MySQL databases
        // whose default text collation is case-insensitive.
        if (!credential || credential.credentialID !== ctx.body?.response?.id ||
            (session && credential.userId !== session.user.id))
          throw new APIError("UNAUTHORIZED", { message: "Choose a passkey for this account." });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      const signedIn = ctx.context.newSession;
      if (!signedIn) return;
      // A mailbox link also serves as recovery. Retain the newly verified session and
      // revoke any older sessions for that account.
      if (ctx.path === "/magic-link/verify") {
        await db.session.deleteMany({ where: { userId: signedIn.user.id, id: { not: signedIn.session.id } } });
      }
    }),
  },
  user: {
    additionalFields: {
      ownerSlot: { type: "string", required: false, input: false, returned: false },
    },
  },
  databaseHooks: {
    verification: {create: {before: async (verification, ctx) => {
      if (ctx?.path === "/request-password-reset") {
        const user = await db.user.findUnique({where: {id: verification.value}, select: {emailVerified: true}});
        // Veto token creation, with the same generic response as unknown users.
        if (!user?.emailVerified) return false;
      }
      return {data: verification};
    }}},
    user: {
      create: {
        before: async (user, ctx) => {
          // Only new, named requests passed the declaration step. Existing
          // accounts can still redeem older links without creating a user.
          if (ctx?.path !== "/magic-link/verify" || !user.emailVerified || !user.name.trim() ||
              typeof ctx.query?.token !== "string" || !ctx.query.token.startsWith(linkVersion))
            return false;
          if (process.env.ALLOW_SIGNUP === "true") return { data: user };
          if ((await db.user.count()) > 0)
            throw new APIError("FORBIDDEN", { message: "Registration is closed. Sign in with your existing account." });
          // Two verified links can both observe an empty installation.
          // The unique User.ownerSlot constraint decides which insert wins.
          return { data: { ...user, ownerSlot: "initial-owner" } };
        },
      },
    },
  },
  rateLimit: {
    enabled: true, window: 60, max: 60,
    customRules: {
      "/sign-in/email": { window: 60, max: 10 },
      "/set-account-password": { window: 60, max: 5 },
      "/change-password": { window: 60, max: 5 },
      "/request-password-reset": { window: 60, max: 5 },
      "/reset-password": { window: 60, max: 5 },
      "/sign-in/magic-link": { window: 60, max: 5 },
      "/send-verification-email": { window: 60, max: 3 },
      "/passkey/generate-authenticate-options": { window: 60, max: 15 },
      "/passkey/verify-authentication": { window: 60, max: 15 },
    },
  },
  session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24, freshAge: 600 },
});
