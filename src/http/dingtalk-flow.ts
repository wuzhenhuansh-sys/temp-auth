import { getConfig } from '../config/env.js';
import { exchangeDingTalkCode, fetchDingTalkUser } from '../dingtalk/client.js';
import { approveLoginSession, createLoginSession, failLoginSession, getLoginSession, loginSessionTtlSeconds, updateLoginSessionState } from '../login-session/store.js';
import { consumeValidLoginState, createLoginState } from '../login-session/state.js';
import { issueTokenPair } from '../token/issue.js';
import { normalizeDingTalkUser } from '../users/normalize-dingtalk.js';
import { upsertUser } from '../users/store.js';

export async function startDingTalkLoginSession(input: { deviceId?: string; clientVersion?: string }) {
  const config = getConfig();
  const placeholder = await createLoginSession({ state: '', deviceId: input.deviceId, clientVersion: input.clientVersion });
  const state = createLoginState(config, placeholder.id);
  const session = await updateLoginSessionState(placeholder.id, state) || placeholder;
  const loginUrl = new URL('/login/dingtalk', config.AUTH_SERVER_BASE_URL);
  loginUrl.searchParams.set('session', session.id);
  return {
    loginSessionId: session.id,
    deviceCode: session.deviceCode,
    loginUrl: loginUrl.toString(),
    expiresIn: loginSessionTtlSeconds,
    pollInterval: 2,
  };
}

export async function completeDingTalkLogin(input: { loginSessionId?: string; authCode: string; state: string }) {
  const config = getConfig();
  const loginSessionId = input.loginSessionId || getLoginSessionIdFromState(input.state);
  if (!loginSessionId) throw new Error('Invalid DingTalk login state.');
  const session = await getLoginSession(loginSessionId);
  if (!session || session.status !== 'pending') throw new Error('Login session is not pending.');
  if (!await consumeValidLoginState(config, input.state, loginSessionId)) throw new Error('Invalid DingTalk login state.');

  try {
    const dingTalkToken = await exchangeDingTalkCode(config, input.authCode);
    if (config.DINGTALK_CORP_ID && dingTalkToken.corpId !== config.DINGTALK_CORP_ID) {
      throw new Error('DingTalk account is not authorized for this organization.');
    }
    const dingTalkProfile = await fetchDingTalkUser(dingTalkToken.accessToken);
    const user = await upsertUser(normalizeDingTalkUser({ ...dingTalkProfile, corpId: dingTalkToken.corpId }));
    const tokens = await issueTokenPair(config, user);
    await approveLoginSession(loginSessionId, { user, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken });
    return { status: 'approved' as const };
  } catch (error) {
    await failLoginSession(loginSessionId, error instanceof Error ? error.message : 'DingTalk login failed.');
    throw error;
  }
}

export async function renderDingTalkLoginPage(loginSessionId: string) {
  const config = getConfig();
  const session = await getLoginSession(loginSessionId);
  if (!session || session.status !== 'pending') {
    return renderPage('LuBan Login', '');
  }
  const scope = config.DINGTALK_CORP_ID ? 'openid corpid' : config.DINGTALK_SCOPE;
  const loginParams: Record<string, string> = {
    redirect_uri: config.DINGTALK_REDIRECT_URI,
    client_id: config.DINGTALK_CLIENT_ID,
    scope,
    response_type: 'code',
    state: session.state,
    prompt: 'consent',
  };
  if (scope.includes('corpid') && config.DINGTALK_CORP_ID) loginParams.corpId = config.DINGTALK_CORP_ID;
  const qrConfig = {
    frame: { id: 'dingtalk-login-frame', width: 300, height: 300 },
    login: loginParams,
  };
  return renderPage('LuBan DingTalk Login', `
    <div id="dingtalk-login-frame"></div>
    <script src="https://g.alicdn.com/dingding/h5-dingtalk-login/0.21.0/ddlogin.js"></script>
    <script>
      const loginSessionId = ${JSON.stringify(loginSessionId)};
      const config = ${JSON.stringify(qrConfig)};
      window.DTFrameLogin(
        config.frame,
        config.login,
        async ({ authCode, state }) => {
          const response = await fetch('/api/auth/dingtalk/complete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ loginSessionId, authCode, state }),
          });
          if (!response.ok) throw new Error('Login completion failed.');
        },
        () => {},
      );
    </script>
  `);
}

function getLoginSessionIdFromState(state: string) {
  try {
    const [encodedPayload] = state.split('.');
    if (!encodedPayload) return undefined;
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as { loginSessionId?: unknown };
    return typeof payload.loginSessionId === 'string' ? payload.loginSessionId : undefined;
  } catch {
    return undefined;
  }
}

function renderPage(title: string, body: string) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>
    body { margin: 0; }
  </style>
</head>
<body>${body}</body>
</html>`;
}
