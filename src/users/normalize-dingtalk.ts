import type { DingTalkUserResponse } from '../dingtalk/types.js';
import type { AuthUser } from './types.js';

function getString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function pickString(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = getString(source[key]);
    if (value) return value;
  }
  return undefined;
}

export function normalizeDingTalkUser(profile: DingTalkUserResponse): Omit<AuthUser, 'createdAt' | 'updatedAt' | 'lastLoginAt'> {
  const result = profile.result && typeof profile.result === 'object' ? profile.result : {};
  const source = { ...profile, ...result };
  const unionId = pickString(source, ['unionId', 'unionid']);
  const openId = pickString(source, ['openId', 'openid']);
  const userId = pickString(source, ['userId', 'userid']);
  const corpId = pickString(source, ['corpId', 'corp_id']);
  const id = unionId || userId || openId;
  if (!id) throw new Error('DingTalk user profile did not include a stable user id.');
  return {
    id,
    provider: 'dingtalk',
    name: pickString(source, ['nick', 'name']),
    avatar: pickString(source, ['avatarUrl', 'avatar']),
    openId,
    unionId,
    corpId,
  };
}
