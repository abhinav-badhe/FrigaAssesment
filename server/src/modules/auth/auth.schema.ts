import { z } from 'zod';

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const password = z
  .string()
  .min(12)
  .max(128)
  .refine((v) => v.trim().length >= 12);
export const loginSchema = z.strictObject({ email, password: z.string().min(1).max(128) });
export const registerSchema = z.strictObject({
  name: z.string().trim().min(2).max(80),
  email,
  password,
});
