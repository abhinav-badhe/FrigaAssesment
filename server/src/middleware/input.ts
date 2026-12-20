import { z } from 'zod';
import { AppError } from './http.ts';

export const objectId = z
  .string()
  .regex(/^[a-f\d]{24}$/i)
  .toLowerCase();
const integer = z
  .string()
  .regex(/^[1-9]\d{0,6}$/)
  .transform(Number);
export const pagination = z.strictObject({
  page: integer.pipe(z.number().max(100000)).default(1),
  limit: integer.pipe(z.number().max(100)).default(20),
});
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new AppError(
      400,
      'INVALID_INPUT',
      'Check ' + (result.error.issues[0]?.path.join('.') || 'the request fields') + '.',
    );
  return result.data;
}
