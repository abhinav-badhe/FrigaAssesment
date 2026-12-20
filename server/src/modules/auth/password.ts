import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';

export function hashPassword(password: string) {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}
let fallback: Promise<string> | undefined;
export async function verifyPassword(hash: string | undefined, password: string) {
  // Unknown accounts still pay the password verification cost.
  const encoded = hash ?? (await (fallback ??= hashPassword(randomBytes(32).toString('hex'))));
  return (await argon2.verify(encoded, password)) && Boolean(hash);
}
