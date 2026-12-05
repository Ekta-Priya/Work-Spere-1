import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import type { AuthUser } from "./types.js";

export function assertAuthConfiguration(): void {
  if ((process.env.ACCESS_TOKEN_SECRET ?? "").length < 32) {
    throw new Error("ACCESS_TOKEN_SECRET must contain at least 32 characters");
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  return bcrypt.compare(password, encoded);
}

export async function issueAccessToken(user: AuthUser): Promise<string> {
  assertAuthConfiguration();
  const accessSecret = new TextEncoder().encode(process.env.ACCESS_TOKEN_SECRET ?? "");
  return new SignJWT({ email: user.email })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(accessSecret);
}

export async function verifyAccessToken(token: string): Promise<AuthUser> {
  assertAuthConfiguration();
  const accessSecret = new TextEncoder().encode(process.env.ACCESS_TOKEN_SECRET ?? "");
  const { payload } = await jwtVerify(token, accessSecret, { algorithms: ["HS256"] });
  if (typeof payload.sub !== "string" || typeof payload.email !== "string") {
    throw new Error("Invalid access token claims");
  }
  return { id: payload.sub, email: payload.email };
}

export function newRefreshToken(): string {
  return randomBytes(48).toString("base64url");
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
