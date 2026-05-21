import { query } from '../db/pool.js';
import type { AuthUser } from './types.js';

type AuthUserRow = {
  id: string;
  provider: 'dingtalk';
  name: string | null;
  avatar: string | null;
  open_id: string | null;
  union_id: string | null;
  corp_id: string | null;
  created_at: Date;
  updated_at: Date;
  last_login_at: Date;
};

function toAuthUser(row: AuthUserRow): AuthUser {
  return {
    id: row.id,
    provider: row.provider,
    name: row.name || undefined,
    avatar: row.avatar || undefined,
    openId: row.open_id || undefined,
    unionId: row.union_id || undefined,
    corpId: row.corp_id || undefined,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    lastLoginAt: row.last_login_at.toISOString(),
  };
}

export async function upsertUser(input: Omit<AuthUser, 'createdAt' | 'updatedAt' | 'lastLoginAt'>) {
  const result = await query<AuthUserRow>(`
    INSERT INTO auth_users (id, provider, name, avatar, open_id, union_id, corp_id, created_at, updated_at, last_login_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now(), now())
    ON CONFLICT (id) DO UPDATE SET
      provider = EXCLUDED.provider,
      name = EXCLUDED.name,
      avatar = EXCLUDED.avatar,
      open_id = EXCLUDED.open_id,
      union_id = EXCLUDED.union_id,
      corp_id = EXCLUDED.corp_id,
      updated_at = now(),
      last_login_at = now()
    RETURNING *
  `, [
    input.id,
    input.provider,
    input.name || null,
    input.avatar || null,
    input.openId || null,
    input.unionId || null,
    input.corpId || null,
  ]);
  return toAuthUser(result.rows[0]);
}

export async function getUser(userId: string) {
  const result = await query<AuthUserRow>('SELECT * FROM auth_users WHERE id = $1', [userId]);
  const row = result.rows[0];
  return row ? toAuthUser(row) : undefined;
}
