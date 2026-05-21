import { z } from 'zod';

const booleanEnv = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  if (value.toLowerCase() === 'true') return true;
  if (value.toLowerCase() === 'false') return false;
  return value;
}, z.boolean());

const envSchema = z.object({
  DINGTALK_CLIENT_ID: z.string().min(1),
  DINGTALK_CLIENT_SECRET: z.string().min(1),
  DINGTALK_REDIRECT_URI: z.string().url(),
  DINGTALK_SCOPE: z.string().min(1).default('openid'),
  DINGTALK_CORP_ID: z.string().min(1).optional(),
  DINGTALK_EXCLUSIVE_LOGIN: booleanEnv.default(false),
  LUBAN_AUTH_SECRET: z.string().min(32),
  AUTH_SERVER_BASE_URL: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().url(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});

export type AppConfig = z.infer<typeof envSchema>;

let cachedConfig: AppConfig | undefined;

export function getConfig() {
  if (!cachedConfig) cachedConfig = envSchema.parse(process.env);
  return cachedConfig;
}
