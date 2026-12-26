/**
 * @file Server plugin for adding an account credential after mailbox verification.
 * This operation never touches the vault passphrase. See docs/authentication.md.
 */

import { randomUUID } from "node:crypto";
import { createAuthEndpoint, APIError, sensitiveSessionMiddleware, freshSessionMiddleware } from "better-auth/api";
import { z } from "zod";
import { db } from "./db";
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "./password-policy";

/**
 * Allow initial password setup once per verified user with a fresh session. Commit
 * the new credential and revoke the user's other sessions in the same transaction.
 */
export const accountPassword = {
  id: "account-password",
  endpoints: {
    setAccountPassword: createAuthEndpoint("/set-account-password", {
      method: "POST",
      body: z.object({newPassword: z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH)}).strict(),
      use: [sensitiveSessionMiddleware, freshSessionMiddleware],
    }, async (ctx) => {
      const session = ctx.context.session;
      const password = await ctx.context.password.hash(ctx.body.newPassword);
      await db.$transaction(async tx => {
        // Serialize simultaneous initial setup attempts for this account.
        await tx.$queryRaw`SELECT id FROM User WHERE id = ${session.user.id} FOR UPDATE`;
        const user = await tx.user.findUnique({where: {id: session.user.id}, select: {emailVerified: true}});
        if (!user?.emailVerified)
          throw new APIError("FORBIDDEN", {message: "Verify your email before setting an account password."});
        const accounts = await tx.account.findMany({where: {userId: session.user.id, providerId: "credential"}});
        if (accounts.length > 1 || accounts.some(account => account.password))
          throw new APIError("BAD_REQUEST", {message: "An account password is already set. Use Change password."});
        if (accounts[0]) await tx.account.update({where: {id: accounts[0].id}, data: {password}});
        else await tx.account.create({data: {id: randomUUID(), accountId: session.user.id, userId: session.user.id, providerId: "credential", password}});
        await tx.session.deleteMany({where: {userId: session.user.id, id: {not: session.session.id}}});
      });
      return ctx.json({status: true});
    }),
  },
};
