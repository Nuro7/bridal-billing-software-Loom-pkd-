import crypto from "node:crypto";
import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { StaffRole } from "@boutique/shared";
import { pool } from "../db/client.js";
import { env } from "../env.js";
import { ForbiddenError, UnauthorizedError } from "../errors/index.js";

export interface AuthStaff {
  id: string;
  email: string;
  fullName: string;
  role: StaffRole;
}

declare global {
  namespace Express {
    interface Request {
      staff?: AuthStaff;
    }
  }
}

export async function hashPassword(plain: string): Promise<string> {
  return argonHash(plain);
}

export async function verifyPassword(hashStr: string, plain: string): Promise<boolean> {
  return argonVerify(hashStr, plain);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function createSession(staffId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 60 * 60 * 1000);
  await pool.query(
    `INSERT INTO sessions (staff_id, token_hash, expires_at) VALUES ($1, $2, $3)`,
    [staffId, tokenHash, expiresAt],
  );
  return { token, expiresAt };
}

export async function deleteSessionByToken(token: string): Promise<void> {
  await pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [hashSessionToken(token)]);
}

export function setSessionCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(env.SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    expires: expiresAt,
    path: "/",
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(env.SESSION_COOKIE_NAME, { path: "/" });
}

export const requireAuth: RequestHandler = async (
  req: Request,
  _res: Response,
  next: NextFunction,
) => {
  try {
    const token = req.cookies?.[env.SESSION_COOKIE_NAME] as string | undefined;
    if (!token) {
      throw new UnauthorizedError();
    }
    const tokenHash = hashSessionToken(token);
    const { rows } = await pool.query<{
      id: string;
      email: string;
      full_name: string;
      role: StaffRole;
      expires_at: Date;
    }>(
      `SELECT s.id, s.email, s.full_name, s.role, sess.expires_at
       FROM sessions sess
       JOIN staff s ON s.id = sess.staff_id
       WHERE sess.token_hash = $1 AND s.is_active = TRUE AND sess.expires_at > now()`,
      [tokenHash],
    );

    if (!rows[0]) {
      throw new UnauthorizedError("Session expired or invalid");
    }

    req.staff = {
      id: rows[0].id,
      email: rows[0].email,
      fullName: rows[0].full_name,
      role: rows[0].role,
    };
    next();
  } catch (err) {
    next(err);
  }
};

export function requireRole(...allowed: StaffRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.staff) {
      next(new UnauthorizedError());
      return;
    }
    if (!allowed.includes(req.staff.role)) {
      next(new ForbiddenError(`Role '${req.staff.role}' is not permitted for this action`));
      return;
    }
    next();
  };
}

export function isOwner(req: Request): boolean {
  return req.staff?.role === "owner";
}
