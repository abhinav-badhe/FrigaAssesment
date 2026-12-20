import { z } from 'zod';

const booleanFlag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');
const mongoUri = z
  .string()
  .trim()
  .default('')
  .refine(
    (v) => !v || /^mongodb(?:\+srv)?:\/\/[^/\s]+\/[\w-]+(?:\?[^\s]*)?$/.test(v),
    'Specify a MongoDB URI including a database name',
  );

export function databaseName(uri: string) {
  return uri.split('?')[0]?.split('/').at(-1) ?? '';
}

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    APP_ORIGIN: z
      .url({ protocol: /^https?$/ })
      .refine((v) => new URL(v).origin === v, 'Use an exact origin without a trailing slash'),
    DEMO_MODE: booleanFlag,
    MONITOR_ENABLED: booleanFlag,
    CHECK_INTERVAL_SECONDS: z.coerce.number().int().min(1).max(3600).default(10),
    CHECK_TIMEOUT_MS: z.coerce.number().int().min(50).max(30000).default(3000),
    MONGODB_URI: mongoUri,
    TEST_MONGODB_URI: mongoUri,
    MONGODB_DNS_SERVER: z.union([z.ipv4(), z.ipv6(), z.literal('')]).default(''),
    JWT_SECRET: z.string().regex(/^[a-f0-9]{64}$/i),
    SESSION_MINUTES: z.coerce.number().int().min(1).max(120).default(30),
  })
  .superRefine((env, ctx) => {
    function invalid(key: keyof typeof env) {
      ctx.addIssue({ code: 'custom', path: [key], message: 'Unsafe configuration' });
    }
    if (env.CHECK_TIMEOUT_MS >= env.CHECK_INTERVAL_SECONDS * 1000) invalid('CHECK_TIMEOUT_MS');
    if (
      env.MONITOR_ENABLED &&
      !['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.APP_ORIGIN).hostname)
    )
      invalid('APP_ORIGIN');
    if (env.MONITOR_ENABLED && !env.DEMO_MODE) invalid('MONITOR_ENABLED');
    if (env.NODE_ENV === 'production') {
      if (env.DEMO_MODE) invalid('DEMO_MODE');
      if (!env.APP_ORIGIN.startsWith('https://')) invalid('APP_ORIGIN');
      if (!env.MONGODB_URI || databaseName(env.MONGODB_URI) === 'incidentflow_dev')
        invalid('MONGODB_URI');
    }
    if (databaseName(env.MONGODB_URI).endsWith('_test')) invalid('MONGODB_URI');
    if (env.TEST_MONGODB_URI && databaseName(env.TEST_MONGODB_URI) !== 'incidentflow_test')
      invalid('TEST_MONGODB_URI');
  });

export type Config = z.infer<typeof schema>;
export function readConfig(input: NodeJS.ProcessEnv) {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new Error(
      'Invalid environment: ' + result.error.issues.map((i) => i.path.join('.')).join(', '),
    );
  return result.data;
}
