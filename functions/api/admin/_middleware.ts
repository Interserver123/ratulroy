// Every /api/admin/* route needs a valid session, except sign-in and account recovery.
import type { Ctx } from "../../../backend/lib/types";
import { getUser } from "../../../backend/lib/auth";
import { fail } from "../../../backend/lib/http";

const PUBLIC = new Set(["/api/admin/login", "/api/admin/setup", "/api/admin/forgot", "/api/admin/reset"]);

export const onRequest = async (ctx: Ctx) => {
  const path = new URL(ctx.request.url).pathname;
  if (PUBLIC.has(path)) return ctx.next();
  const user = await getUser(ctx.request, ctx.env);
  if (!user) return fail(401, "Sign in required");
  ctx.data.user = user;
  return ctx.next();
};
