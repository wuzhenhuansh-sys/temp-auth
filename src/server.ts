import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { getConfig } from './config/env.js';
import { completeDingTalkLogin, renderDingTalkLoginPage, startDingTalkLoginSession } from './http/dingtalk-flow.js';
import { consumeApprovedLoginSession, getLoginSessionByDeviceCode } from './login-session/store.js';
import { revokeRefreshToken, rotateRefreshToken, verifyAccessToken } from './token/issue.js';
import { getUser } from './users/store.js';

function json(response: ServerResponse, status: number, payload: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

function html(response: ServerResponse, status: number, body: string) {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(body);
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) as Record<string, unknown> : {};
}

async function readJsonOrEmpty(request: IncomingMessage): Promise<Record<string, unknown>> {
  return await readJson(request).catch(() => ({}));
}

function getString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

async function route(request: IncomingMessage, response: ServerResponse) {
  const config = getConfig();
  const url = new URL(request.url || '/', config.AUTH_SERVER_BASE_URL);

  if (request.method === 'GET' && url.pathname === '/health') {
    return json(response, 200, { status: 'ok' });
  }

  if (request.method === 'GET' && url.pathname === '/login/dingtalk') {
    const session = url.searchParams.get('session');
    if (!session) return html(response, 400, 'Missing session.');
    return html(response, 200, await renderDingTalkLoginPage(session));
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/dingtalk/login-session') {
    const body = await readJsonOrEmpty(request);
    return json(response, 200, await startDingTalkLoginSession({
      deviceId: getString(body.deviceId),
      clientVersion: getString(body.clientVersion),
    }));
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/dingtalk/complete') {
    const body = await readJson(request);
    const loginSessionId = getString(body.loginSessionId);
    const authCode = getString(body.authCode);
    const state = getString(body.state);
    if (!authCode || !state) return json(response, 400, { message: 'authCode and state are required.' });
    return json(response, 200, await completeDingTalkLogin({ loginSessionId, authCode, state }));
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/dingtalk/callback') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (!code || !state) return html(response, 400, '<!doctype html><html><body><p>Missing DingTalk authorization code.</p></body></html>');
    await completeDingTalkLogin({ authCode: code, state });
    return html(response, 200, '<!doctype html><html><body><script>window.close();</script><p>登录成功，可以回到 LuBan Desktop。</p></body></html>');
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/dingtalk/login-session/token') {
    const body = await readJsonOrEmpty(request);
    const deviceCode = getString(body.deviceCode);
    const deviceId = getString(body.deviceId);
    if (!deviceCode) return json(response, 400, { message: 'deviceCode is required.' });
    let session = await consumeApprovedLoginSession(deviceCode, deviceId);
    if (!session) {
      const currentSession = await getLoginSessionByDeviceCode(deviceCode);
      if (!currentSession || currentSession.status === 'approved') return json(response, 404, { status: 'expired' });
      session = currentSession;
    }
    if (session.status === 'pending') return json(response, 200, { status: 'pending' });
    if (session.status === 'expired') return json(response, 200, { status: 'expired' });
    if (session.status === 'failed') return json(response, 200, { status: 'failed', message: session.failureMessage || 'DingTalk login failed.' });
    return json(response, 200, {
      status: 'approved',
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
      expiresIn: 900,
      tokenType: 'Bearer',
      user: session.user,
    });
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/me') {
    const authorization = request.headers.authorization || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice('Bearer '.length) : '';
    const payload = token ? verifyAccessToken(config, token) : undefined;
    if (!payload) return json(response, 401, { message: 'Authentication required.' });
    const user = await getUser(payload.sub);
    if (!user) return json(response, 401, { message: 'User not found.' });
    return json(response, 200, { user });
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/token/refresh') {
    const body = await readJsonOrEmpty(request);
    const refreshToken = getString(body.refreshToken);
    if (!refreshToken) return json(response, 400, { message: 'refreshToken is required.' });
    const tokens = await rotateRefreshToken(config, refreshToken, getUser);
    if (!tokens) return json(response, 401, { message: 'Invalid refresh token.' });
    return json(response, 200, tokens);
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
    const body = await readJsonOrEmpty(request);
    const refreshToken = getString(body.refreshToken);
    if (!refreshToken) return json(response, 400, { message: 'refreshToken is required.' });
    await revokeRefreshToken(config, refreshToken);
    return json(response, 200, { status: 'ok' });
  }

  return json(response, 404, { message: 'Not found.' });
}

const server = createServer((request, response) => {
  route(request, response).catch((error) => {
    json(response, 500, { message: error instanceof Error ? error.message : 'Internal server error.' });
  });
});

const config = getConfig();
server.listen(config.PORT, () => {
  console.log(`LuBan auth-server listening on ${config.AUTH_SERVER_BASE_URL}`);
});
