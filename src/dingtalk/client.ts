import type { AppConfig } from '../config/env.js';
import type { DingTalkTokenResponse, DingTalkUserResponse } from './types.js';

function getString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

async function parseJsonResponse(response: Response, fallbackMessage: string) {
  const payload = await response.json().catch(() => ({}));
  const candidate = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
  const errorMessage = getString(candidate.message) || getString(candidate.errmsg) || getString(candidate.error_description);
  const errorCode = candidate.errcode ?? candidate.code ?? candidate.error;
  if (!response.ok) {
    const details = [response.status, errorCode, errorMessage].filter(Boolean).join(' / ');
    throw new Error(details ? `${fallbackMessage} (${details})` : fallbackMessage);
  }
  if (errorCode && errorCode !== 0 && errorCode !== '0') {
    throw new Error(errorMessage ? `${fallbackMessage} (${errorCode}: ${errorMessage})` : fallbackMessage);
  }
  return payload;
}

export async function exchangeDingTalkCode(config: AppConfig, code: string) {
  const response = await fetch('https://api.dingtalk.com/v1.0/oauth2/userAccessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientId: config.DINGTALK_CLIENT_ID,
      clientSecret: config.DINGTALK_CLIENT_SECRET,
      code,
      grantType: 'authorization_code',
    }),
  });
  const payload = await parseJsonResponse(response, 'Failed to exchange DingTalk authorization code.') as DingTalkTokenResponse;
  const accessToken = getString(payload.accessToken);
  if (!accessToken) throw new Error('DingTalk did not return an access token.');
  return {
    accessToken,
    corpId: getString(payload.corpId) || getString(payload.corp_id),
  };
}

export async function fetchDingTalkUser(accessToken: string) {
  const response = await fetch('https://api.dingtalk.com/v1.0/contact/users/me', {
    method: 'GET',
    headers: { 'x-acs-dingtalk-access-token': accessToken },
  });
  return await parseJsonResponse(response, 'Failed to fetch DingTalk user profile.') as DingTalkUserResponse;
}
