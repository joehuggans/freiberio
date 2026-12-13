import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { magicLink } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import { db } from "./db";
import { authLocale, canSendSignInEmail } from "./auth-policy";
import { authMailConfigured, sendAuthEmail } from "./auth-mail";

const origin = new URL(process.env.BETTER_AUTH_URL ?? "http://localhost:3000");
const passwordRoutes = new Set([
  "/sign-in/email", "/sign-up/email", "/change-password", "/set-password",
  "/request-password-reset", "/reset-password", "/verify-password",
]);

export const auth = betterAuth({
  appName: "Freiberio",
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: prismaAdapter(db, { provider: "mysql", transaction: true }),
  // Accounts authenticate with passkeys or verified email, never passwords.
  emailAndPassword: { enabled: false },
  plugins: [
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
      // The database creation hook also checks registration at redemption time.
      disableSignUp: false,
      sendMagicLink: async ({ email, url }, ctx) => {
        const started = Date.now();
        try {
          const user = await db.user.findUnique({
            where: { email: email.toLowerCase() },
            select: { emailVerified: true },
          });
          const signupAllowed = process.env.ALLOW_SIGNUP === "true" || await db.user.count() === 0;
          if (canSendSignInEmail(user, signupAllowed))
            await sendAuthEmail(email, url, authLocale(ctx?.request?.headers), "signin");
        } catch {
          // Same response for unknown addresses, disabled recovery and delivery
          // failure. Never log the link, recipient, credentials or provider error.
          console.error("Account email delivery failed.");
        } finally {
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
      if (passwordRoutes.has(ctx.path) || ctx.path.startsWith("/reset-password/"))
        throw new APIError("FORBIDDEN", { message: "Use a passkey or an email sign-in link." });
      if (ctx.path === "/sign-in/magic-link" && !authMailConfigured())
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
    user: {
      create: {
        before: async (user) => {
          if (process.env.ALLOW_SIGNUP === "true") return { data: user };
          if ((await db.user.count()) > 0)
            throw new APIError("FORBIDDEN", { message: "Registration is closed. Sign in with your existing account." });
          return { data: { ...user, ownerSlot: "initial-owner" } };
        },
      },
    },
  },
  rateLimit: {
    enabled: true, window: 60, max: 60,
    customRules: {
      "/sign-in/magic-link": { window: 60, max: 5 },
      "/send-verification-email": { window: 60, max: 3 },
      "/passkey/generate-authenticate-options": { window: 60, max: 15 },
      "/passkey/verify-authentication": { window: 60, max: 15 },
    },
  },
  session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24, freshAge: 600 },
});
