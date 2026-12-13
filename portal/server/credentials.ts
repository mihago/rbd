import {createHash, randomBytes, scrypt, timingSafeEqual} from "node:crypto";
import type {Role} from "../protocol.js";

const COST = {N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024};
const FORMAT = /^scrypt\$32768\$8\$3\$([a-f0-9]{32})\$([a-f0-9]{64})$/;

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 32, COST, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export function normalizeLogin(role: Role | "worker", input: string): string | null {
  const value = input.trim();
  if (role !== "client") {
    return value.length > 0 && value.length <= 20 ? value : null;
  }
  const compact = value.replace(/[()\s.-]/g, "");
  const phone = /^8[0-9]{10}$/.test(compact) ? "+7" + compact.slice(1) : compact;
  return /^\+[1-9][0-9]{7,14}$/.test(phone) ? phone : null;
}

export function validPassword(password: unknown): password is string {
  return typeof password === "string" && password.length > 0 && Buffer.byteLength(password) <= 256;
}

export function normalizeAdminLogin(input: string): string | null {
  const login = input.trim();
  return /^[A-Za-z0-9_.+@-]{1,64}$/.test(login) ? login : null;
}

export function validEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return ["scrypt", COST.N, COST.r, COST.p, salt.toString("hex"), key.toString("hex")].join("$");
}

export async function checkPassword(password: string, hash: string): Promise<boolean> {
  const parts = FORMAT.exec(hash);
  if (!parts) return false;
  const key = await derive(password, Buffer.from(parts[1], "hex"));
  return timingSafeEqual(key, Buffer.from(parts[2], "hex"));
}

export function revision(hash: string): string {
  return createHash("sha256").update(hash).digest("base64url");
}
