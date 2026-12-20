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
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(1).default(0),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    APP_ORIGIN: z
      .url({ protocol: /^https?$/ })
      .refine(
        (v) => URL.canParse(v) && new URL(v).origin === v,
        'Use an exact origin without a trailing slash',
      ),
    DEMO_MODE: booleanFlag,
    REGISTRATION_ENABLED: booleanFlag,
    HOSTED_ASSESSMENT: booleanFlag,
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
    const local =
      URL.canParse(env.APP_ORIGIN) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(new URL(env.APP_ORIGIN).hostname);
    if (env.HOSTED_ASSESSMENT) {
      if (env.REGISTRATION_ENABLED) invalid('REGISTRATION_ENABLED');
      if (
        env.NODE_ENV !== 'production' ||
        local ||
        env.DEMO_MODE ||
        !env.MONITOR_ENABLED ||
        databaseName(env.MONGODB_URI) !== 'incidentflow_assessment' ||
        !env.MONGODB_URI.startsWith('mongodb+srv://') ||
        !env.MONGODB_URI.split('?')[0]?.endsWith('/incidentflow_assessment')
      )
        invalid('HOSTED_ASSESSMENT');
      if (env.CHECK_INTERVAL_SECONDS < 5) invalid('CHECK_INTERVAL_SECONDS');
    } else {
      if (env.MONITOR_ENABLED && !local) invalid('APP_ORIGIN');
      if (env.MONITOR_ENABLED && !env.DEMO_MODE) invalid('MONITOR_ENABLED');
    }
    if (env.MONGODB_URI) {
      const params = new URLSearchParams(env.MONGODB_URI.split('?')[1]);
      for (const [key, value] of params)
        if (
          [
            'dbname',
            'tlsinsecure',
            'tlsallowinvalidcertificates',
            'tlsallowinvalidhostnames',
          ].includes(key.toLowerCase()) ||
          (env.NODE_ENV === 'production' &&
            ['tls', 'ssl'].includes(key.toLowerCase()) &&
            value !== 'true')
        )
          invalid('MONGODB_URI');
    }
    if (env.NODE_ENV === 'production') {
      if (env.DEMO_MODE) invalid('DEMO_MODE');
      if (/^(.)\1+$/.test(env.JWT_SECRET)) invalid('JWT_SECRET');
      if (!env.APP_ORIGIN.startsWith('https://')) invalid('APP_ORIGIN');
      if (!env.MONGODB_URI || databaseName(env.MONGODB_URI) === 'incidentflow_dev')
        invalid('MONGODB_URI');
    }
    if (env.NODE_ENV !== 'production' && env.TRUST_PROXY_HOPS !== 0) invalid('TRUST_PROXY_HOPS');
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
