import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { query } from '../db/pool.js';
import type { AppConfig } from '../config/env.js';

const STATE_TTL_SECONDS = 10 * 60;

type StatePayload = {
  loginSessionId: string;
  nonce: string;
  exp: number;
};

function base64UrlEncode(value: Buffer | string) {
  return Buffer.from(value).toString('base64url');
}

function base64UrlDecode(value: string) {
  return Buffer.from(value, 'base64url').toString('utf8');
}

function sign(config: AppConfig, payload: string) {
  return createHmac('sha256', config.LUBAN_AUTH_SECRET).update(payload).digest('base64url');
}

function hashLoginState(config: AppConfig, state: string) {
  return createHmac('sha256', config.LUBAN_AUTH_SECRET).update(state).digest('base64url');
}

export function createLoginState(config: AppConfig, loginSessionId: string) {
  const payload: StatePayload = {
    loginSessionId,
    nonce: randomBytes(16).toString('base64url'),
    exp: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
  };
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  return `${encodedPayload}.${sign(config, encodedPayload)}`;
}

export async function consumeValidLoginState(config: AppConfig, state: string, loginSessionId: string) {
  const [encodedPayload, signature] = state.split('.');
  if (!encodedPayload || !signature) return false;
  const expectedSignature = sign(config, encodedPayload);
  if (signature.length !== expectedSignature.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))) return false;

  let payload: StatePayload;
  try {
    payload = JSON.parse(base64UrlDecode(encodedPayload)) as StatePayload;
  } catch {
    return false;
  }

  if (payload.loginSessionId !== loginSessionId) return false;
  if (payload.exp < Math.floor(Date.now() / 1000)) return false;

  const result = await query(`
    INSERT INTO used_login_states (state_hash, login_session_id, expires_at)
    VALUES ($1, $2, to_timestamp($3))
    ON CONFLICT DO NOTHING
  `, [hashLoginState(config, state), loginSessionId, payload.exp]);

  return result.rowCount === 1;
}
