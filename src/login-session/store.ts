import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { query, transaction } from '../db/pool.js';
import type { AuthUser } from '../users/types.js';

export type LoginSessionStatus = 'pending' | 'approved' | 'failed' | 'expired';

export type LoginSession = {
  id: string;
  deviceCode: string;
  deviceId?: string;
  clientVersion?: string;
  state: string;
  status: LoginSessionStatus;
  user?: AuthUser;
  accessToken?: string;
  refreshToken?: string;
  expiresAt: number;
  createdAt: string;
  updatedAt: string;
  failureMessage?: string;
};

type LoginSessionRow = {
  id: string;
  device_code: string;
  device_id: string | null;
  client_version: string | null;
  state: string;
  status: LoginSessionStatus;
  user_id: string | null;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
  failure_message: string | null;
  user_name: string | null;
  user_avatar: string | null;
  user_open_id: string | null;
  user_union_id: string | null;
  user_corp_id: string | null;
  user_created_at: Date | null;
  user_updated_at: Date | null;
  user_last_login_at: Date | null;
};

const SESSION_TTL_MS = 10 * 60 * 1000;
const SELECT_LOGIN_SESSION = `
  SELECT
    ls.*,
    u.name AS user_name,
    u.avatar AS user_avatar,
    u.open_id AS user_open_id,
    u.union_id AS user_union_id,
    u.corp_id AS user_corp_id,
    u.created_at AS user_created_at,
    u.updated_at AS user_updated_at,
    u.last_login_at AS user_last_login_at
  FROM login_sessions ls
  LEFT JOIN auth_users u ON u.id = ls.user_id
`;

function id(prefix: string) {
  return `${prefix}_${randomBytes(24).toString('base64url')}`;
}

function toLoginSession(row: LoginSessionRow): LoginSession {
  return {
    id: row.id,
    deviceCode: row.device_code,
    deviceId: row.device_id || undefined,
    clientVersion: row.client_version || undefined,
    state: row.state,
    status: row.status,
    user: row.user_id ? {
      id: row.user_id,
      provider: 'dingtalk',
      name: row.user_name || undefined,
      avatar: row.user_avatar || undefined,
      openId: row.user_open_id || undefined,
      unionId: row.user_union_id || undefined,
      corpId: row.user_corp_id || undefined,
      createdAt: row.user_created_at?.toISOString() || row.created_at.toISOString(),
      updatedAt: row.user_updated_at?.toISOString() || row.updated_at.toISOString(),
      lastLoginAt: row.user_last_login_at?.toISOString() || row.updated_at.toISOString(),
    } : undefined,
    accessToken: row.access_token || undefined,
    refreshToken: row.refresh_token || undefined,
    expiresAt: row.expires_at.getTime(),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    failureMessage: row.failure_message || undefined,
  };
}

async function expirePendingSession(client: PoolClient, loginSessionId: string) {
  await client.query(`
    UPDATE login_sessions
    SET status = 'expired', updated_at = now()
    WHERE id = $1 AND status = 'pending' AND expires_at <= now()
  `, [loginSessionId]);
}

export async function createLoginSession(input: { state: string; deviceId?: string; clientVersion?: string }) {
  const result = await query<LoginSessionRow>(`
    WITH inserted AS (
      INSERT INTO login_sessions (id, device_code, device_id, client_version, state, status, expires_at)
      VALUES ($1, $2, $3, $4, $5, 'pending', now() + ($6 || ' milliseconds')::interval)
      RETURNING *
    )
    SELECT
      ls.*,
      u.name AS user_name,
      u.avatar AS user_avatar,
      u.open_id AS user_open_id,
      u.union_id AS user_union_id,
      u.corp_id AS user_corp_id,
      u.created_at AS user_created_at,
      u.updated_at AS user_updated_at,
      u.last_login_at AS user_last_login_at
    FROM inserted ls
    LEFT JOIN auth_users u ON u.id = ls.user_id
  `, [id('ls'), id('dc'), input.deviceId || null, input.clientVersion || null, input.state, SESSION_TTL_MS]);
  return toLoginSession(result.rows[0]);
}

export async function updateLoginSessionState(loginSessionId: string, state: string) {
  const result = await query<LoginSessionRow>(`
    WITH updated AS (
      UPDATE login_sessions
      SET state = $2, updated_at = now()
      WHERE id = $1
      RETURNING *
    )
    SELECT
      ls.*,
      u.name AS user_name,
      u.avatar AS user_avatar,
      u.open_id AS user_open_id,
      u.union_id AS user_union_id,
      u.corp_id AS user_corp_id,
      u.created_at AS user_created_at,
      u.updated_at AS user_updated_at,
      u.last_login_at AS user_last_login_at
    FROM updated ls
    LEFT JOIN auth_users u ON u.id = ls.user_id
  `, [loginSessionId, state]);
  const row = result.rows[0];
  return row ? toLoginSession(row) : undefined;
}

export async function getLoginSession(loginSessionId: string) {
  return await transaction(async (client) => {
    await expirePendingSession(client, loginSessionId);
    const result = await client.query<LoginSessionRow>(`${SELECT_LOGIN_SESSION} WHERE ls.id = $1`, [loginSessionId]);
    const row = result.rows[0];
    return row ? toLoginSession(row) : undefined;
  });
}

export async function getLoginSessionByDeviceCode(deviceCode: string) {
  return await transaction(async (client) => {
    const initial = await client.query<{ id: string }>('SELECT id FROM login_sessions WHERE device_code = $1', [deviceCode]);
    const loginSessionId = initial.rows[0]?.id;
    if (!loginSessionId) return undefined;
    await expirePendingSession(client, loginSessionId);
    const result = await client.query<LoginSessionRow>(`${SELECT_LOGIN_SESSION} WHERE ls.device_code = $1`, [deviceCode]);
    const row = result.rows[0];
    return row ? toLoginSession(row) : undefined;
  });
}

export async function approveLoginSession(loginSessionId: string, input: { user: AuthUser; accessToken: string; refreshToken: string }) {
  const result = await query<LoginSessionRow>(`
    WITH updated AS (
      UPDATE login_sessions
      SET status = 'approved', user_id = $2, access_token = $3, refresh_token = $4, updated_at = now()
      WHERE id = $1 AND status = 'pending' AND expires_at > now()
      RETURNING *
    )
    SELECT
      ls.*,
      u.name AS user_name,
      u.avatar AS user_avatar,
      u.open_id AS user_open_id,
      u.union_id AS user_union_id,
      u.corp_id AS user_corp_id,
      u.created_at AS user_created_at,
      u.updated_at AS user_updated_at,
      u.last_login_at AS user_last_login_at
    FROM updated ls
    LEFT JOIN auth_users u ON u.id = ls.user_id
  `, [loginSessionId, input.user.id, input.accessToken, input.refreshToken]);
  const row = result.rows[0];
  return row ? toLoginSession(row) : undefined;
}

export async function failLoginSession(loginSessionId: string, message: string) {
  const result = await query<LoginSessionRow>(`
    WITH updated AS (
      UPDATE login_sessions
      SET status = 'failed', failure_message = $2, updated_at = now()
      WHERE id = $1 AND status = 'pending'
      RETURNING *
    )
    SELECT
      ls.*,
      u.name AS user_name,
      u.avatar AS user_avatar,
      u.open_id AS user_open_id,
      u.union_id AS user_union_id,
      u.corp_id AS user_corp_id,
      u.created_at AS user_created_at,
      u.updated_at AS user_updated_at,
      u.last_login_at AS user_last_login_at
    FROM updated ls
    LEFT JOIN auth_users u ON u.id = ls.user_id
  `, [loginSessionId, message]);
  const row = result.rows[0];
  return row ? toLoginSession(row) : undefined;
}

export async function consumeApprovedLoginSession(deviceCode: string, deviceId?: string) {
  return await transaction(async (client) => {
    const initial = await client.query<{ id: string; status: LoginSessionStatus; device_id: string | null; consumed_at: Date | null }>(`
      SELECT id, status, device_id, consumed_at FROM login_sessions WHERE device_code = $1 FOR UPDATE
    `, [deviceCode]);
    const row = initial.rows[0];
    if (!row) return undefined;
    await expirePendingSession(client, row.id);
    if (row.device_id && deviceId && row.device_id !== deviceId) return undefined;
    if (row.status === 'approved') {
      if (row.consumed_at) return undefined;
      await client.query('UPDATE login_sessions SET consumed_at = now(), updated_at = now() WHERE id = $1', [row.id]);
    }
    const result = await client.query<LoginSessionRow>(`${SELECT_LOGIN_SESSION} WHERE ls.id = $1`, [row.id]);
    const session = result.rows[0] ? toLoginSession(result.rows[0]) : undefined;
    return session?.status === 'approved' && !session.accessToken ? undefined : session;
  });
}

export const loginSessionTtlSeconds = SESSION_TTL_MS / 1000;
