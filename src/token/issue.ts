import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { query, transaction } from '../db/pool.js';
import type { AppConfig } from '../config/env.js';
import type { AuthUser } from '../users/types.js';

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

type AccessTokenPayload = {
  iss: string;
  aud: string;
  sub: string;
  provider: 'dingtalk';
  name?: string;
  avatar?: string;
  openId?: string;
  unionId?: string;
  corpId?: string;
  iat: number;
  exp: number;
  jti: string;
};

function base64UrlJson(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function sign(config: AppConfig, payload: string) {
  return createHmac('sha256', config.LUBAN_AUTH_SECRET).update(payload).digest('base64url');
}

function hashRefreshToken(config: AppConfig, token: string) {
  return createHmac('sha256', config.LUBAN_AUTH_SECRET).update(token).digest('base64url');
}

export function issueAccessToken(config: AppConfig, user: AuthUser) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlJson({ alg: 'HS256', typ: 'JWT' });
  const payload: AccessTokenPayload = {
    iss: config.AUTH_SERVER_BASE_URL,
    aud: 'luban-desktop',
    sub: user.id,
    provider: user.provider,
    name: user.name,
    avatar: user.avatar,
    openId: user.openId,
    unionId: user.unionId,
    corpId: user.corpId,
    iat: now,
    exp: now + ACCESS_TOKEN_TTL_SECONDS,
    jti: randomBytes(16).toString('base64url'),
  };
  const unsignedToken = `${header}.${base64UrlJson(payload)}`;
  return `${unsignedToken}.${sign(config, unsignedToken)}`;
}

export async function issueRefreshToken(config: AppConfig, user: AuthUser) {
  const refreshToken = `rt_${randomBytes(32).toString('base64url')}`;
  await query(`
    INSERT INTO refresh_tokens (token_hash, user_id, expires_at)
    VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval)
  `, [hashRefreshToken(config, refreshToken), user.id, REFRESH_TOKEN_TTL_MS]);
  return refreshToken;
}

export async function issueTokenPair(config: AppConfig, user: AuthUser) {
  return {
    accessToken: issueAccessToken(config, user),
    refreshToken: await issueRefreshToken(config, user),
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
    tokenType: 'Bearer' as const,
  };
}

export function verifyAccessToken(config: AppConfig, token: string) {
  const [header, payload, signature] = token.split('.');
  if (!header || !payload || !signature) return undefined;
  const unsignedToken = `${header}.${payload}`;
  const expectedSignature = sign(config, unsignedToken);
  if (signature.length !== expectedSignature.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))) return undefined;
  const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AccessTokenPayload;
  if (parsed.exp < Math.floor(Date.now() / 1000)) return undefined;
  return parsed;
}

export async function rotateRefreshToken(config: AppConfig, refreshToken: string, getUser: (userId: string) => Promise<AuthUser | undefined>) {
  const tokenHash = hashRefreshToken(config, refreshToken);
  return await transaction(async (client) => {
    const tokenResult = await client.query<{ user_id: string }>(`
      SELECT user_id
      FROM refresh_tokens
      WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
      FOR UPDATE
    `, [tokenHash]);
    const userId = tokenResult.rows[0]?.user_id;
    if (!userId) return undefined;

    const user = await getUser(userId);
    if (!user) return undefined;

    const nextRefreshToken = `rt_${randomBytes(32).toString('base64url')}`;
    const nextRefreshTokenHash = hashRefreshToken(config, nextRefreshToken);
    await client.query(`
      INSERT INTO refresh_tokens (token_hash, user_id, expires_at)
      VALUES ($1, $2, now() + ($3 || ' milliseconds')::interval)
    `, [nextRefreshTokenHash, user.id, REFRESH_TOKEN_TTL_MS]);
    await client.query(`
      UPDATE refresh_tokens
      SET revoked_at = now(), replaced_by_hash = $2
      WHERE token_hash = $1
    `, [tokenHash, nextRefreshTokenHash]);

    return {
      accessToken: issueAccessToken(config, user),
      refreshToken: nextRefreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      tokenType: 'Bearer' as const,
    };
  });
}

export async function revokeRefreshToken(config: AppConfig, refreshToken: string) {
  const result = await query(`
    UPDATE refresh_tokens
    SET revoked_at = now()
    WHERE token_hash = $1 AND revoked_at IS NULL
  `, [hashRefreshToken(config, refreshToken)]);
  return (result.rowCount || 0) > 0;
}
