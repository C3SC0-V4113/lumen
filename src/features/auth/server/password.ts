/**
 * The one place that decides how passwords are hashed: Better Auth's scrypt (N=16384, r=16, p=1,
 * 16-byte salt), which runs on native `node:crypto` in workerd. See ADR 0009 before changing it.
 */
export { hashPassword, verifyPassword } from 'better-auth/crypto';
