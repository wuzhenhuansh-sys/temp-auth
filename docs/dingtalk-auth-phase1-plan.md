# Auth Server 第一阶段开发计划：钉钉网页登录与 LuBan Desktop 对接

## 1. 结论先行

第一阶段采用更适合“remote auth-server + packaged desktop-app”的方案：

```text
auth-server 托管钉钉登录页和内嵌二维码
钉钉 redirect_uri 指向 auth-server 同源 callback
auth-server 完成 authCode -> 钉钉 token -> 钉钉用户信息 -> LuBan token
desktop-app 只打开 auth-server 登录页，并通过 loginSession/deviceCode 轮询登录结果
```

不采用“desktop-app 内嵌钉钉二维码”的方案作为第一阶段主方案。

原因：钉钉官方文档明确要求：

```text
嵌入二维码的页面必须和 redirect_uri 参数所指定的页面同源。
```

如果二维码嵌在 `desktop-app` 本地页面里，`redirect_uri` 就必须是 `desktop-app` 本地同源地址。这会把钉钉登录链路的一部分绑定到客户本地端口，不适合作为 remote auth-server 的标准产品化方案。

因此更合理的边界是：

- 钉钉 SDK、登录页、二维码、redirect_uri、callback 都属于 `auth-server`。
- `desktop-app` 不直接接触钉钉 SDK、`authCode`、钉钉 token API。
- `desktop-app` 只接触 LuBan 自己的登录会话和 LuBan token。

## 2. 依据：钉钉官方文档事实

钉钉官方“网页方式登录应用”给了两种方式：

1. 构造钉钉登录链接，跳转到钉钉页面完成授权。
2. 在页面中引入钉钉扫码登录 JS SDK，通过 `window.DTFrameLogin` 内嵌二维码完成授权。

官方内嵌二维码 SDK 需要这些参数：

```ts
type IDTLoginLoginParams = {
  redirect_uri: string;
  response_type: string; // 固定 code
  client_id: string;
  scope: string;
  prompt: string;        // consent
  state?: string;
  org_type?: string;
  corpId?: string;
  exclusiveLogin?: string;
  exclusiveCorpId?: string;
};
```

扫码成功后 SDK 返回：

```ts
type IDTLoginSuccess = {
  redirectUrl: string;
  authCode: string;
  state?: string;
};
```

官方还说明：授权后 URL 上的 `code` 和 SDK 返回的 `authCode` 一致，取任一即可。

最关键的限制：

```text
嵌入二维码的页面必须和 redirect_uri 参数所指定的页面同源。
```

所以如果我们想让 `redirect_uri` 指向 remote auth-server，那么二维码页面也应该由 remote auth-server 托管。

## 3. 为什么不让 desktop-app 内嵌二维码

`desktop-app` 内嵌二维码技术上可行，但不适合作为分离式 auth-server 的主链路。

它的问题是：

- 钉钉要求二维码页面和 `redirect_uri` 同源。
- `desktop-app` 页面通常运行在客户本地，例如 `http://localhost:3000`。
- 这样钉钉后台就要配置本地地址作为 redirect URI。
- 如果客户端口、host、协议变化，redirect URI 配置会变复杂。
- OAuth 登录链路会被拆到客户本地页面里，不利于 remote auth-server 统一控制。

更重要的是，LuBan 的目标是：

```text
凭证、登录、callback、token exchange 都集中在 remote auth-server。
```

所以第一阶段应让 auth-server 托管登录页和二维码。

## 4. 推荐链路

### 4.1 总览

```text
1. desktop-app 向 auth-server 创建登录会话
2. auth-server 返回 loginSessionId、deviceCode、loginUrl
3. desktop-app 打开 loginUrl
4. auth-server 登录页加载钉钉 DTFrameLogin SDK 并展示二维码
5. 用户扫码授权
6. 钉钉 SDK 在 auth-server 登录页拿到 authCode
7. auth-server 用 authCode + Client Secret 换钉钉用户 token
8. auth-server 用钉钉用户 token 获取用户信息
9. auth-server 创建或更新 LuBan 用户
10. auth-server 把 loginSession 标记为 approved
11. desktop-app 轮询 auth-server 登录结果
12. auth-server 返回 LuBan accessToken / refreshToken
13. desktop-app 保存 LuBan token，进入已登录状态
```

### 4.2 谁调用谁

```text
desktop-app -> auth-server
创建 LuBan 登录会话，获取 loginUrl。

desktop-app -> system browser / embedded browser
打开 auth-server 托管的登录页。

auth-server login page -> DingTalk SDK
展示钉钉二维码。

DingTalk SDK -> auth-server login page
扫码成功后返回 authCode、redirectUrl、state。

auth-server -> DingTalk API
用 authCode + Client Secret 换钉钉用户 token。

auth-server -> DingTalk API
用钉钉用户 token 获取用户信息。

desktop-app -> auth-server
轮询 loginSession 是否成功。

auth-server -> desktop-app
返回 LuBan token。
```

## 5. redirect_uri 应该是什么

第一阶段推荐：

```text
redirect_uri = auth-server 同源 callback 地址
```

例如开发环境：

```text
http://localhost:3000/api/auth/dingtalk/callback
```

生产环境：

```text
https://auth.luban.example.com/api/auth/dingtalk/callback
```

前提是：钉钉二维码页面也由同一个 auth-server origin 托管，例如：

```text
https://auth.luban.example.com/login/dingtalk?session=ls_123
```

这样符合钉钉官方同源要求：

```text
二维码页面 origin = https://auth.luban.example.com
redirect_uri origin = https://auth.luban.example.com
```

## 6. authCode 是什么

`authCode` 是钉钉在用户授权成功后返回的一次性授权码。

特点：

- 短期有效。
- 一次性使用。
- 不是 `Client Secret`。
- 不是最终登录 token。
- 需要由服务端使用 `Client Secret` 换取钉钉用户 token。

在推荐方案中，`authCode` 只出现在 auth-server 托管的登录页和 auth-server 后端之间，不经过 `desktop-app`。

## 7. Client Secret 用在哪里

`DINGTALK_CLIENT_SECRET` 只在 auth-server 后端使用。

```http
POST https://api.dingtalk.com/v1.0/oauth2/userAccessToken
Content-Type: application/json
```

请求体：

```json
{
  "clientId": "DINGTALK_CLIENT_ID",
  "clientSecret": "DINGTALK_CLIENT_SECRET",
  "code": "authCode_from_dingtalk",
  "grantType": "authorization_code"
}
```

不需要 `Client Secret` 的环节：

- desktop-app 创建登录会话。
- desktop-app 打开登录页。
- auth-server 登录页展示二维码。
- 用户扫码。
- desktop-app 轮询登录结果。
- desktop-app 保存 LuBan token。

## 8. 第一阶段环境变量

这些变量只存在于 auth-server，不进入 desktop-app 包：

```env
DINGTALK_CLIENT_ID=<dingtalk-client-id>
DINGTALK_CLIENT_SECRET=<dingtalk-client-secret>
DINGTALK_REDIRECT_URI=https://auth.luban.example.com/api/auth/dingtalk/callback
DINGTALK_SCOPE=openid
LUBAN_AUTH_SECRET=<server-side-token-signing-secret>
```

开发环境可以使用本地 auth-server 地址：

```env
DINGTALK_REDIRECT_URI=http://localhost:3000/api/auth/dingtalk/callback
```

此时登录页也必须由同一个本地 auth-server origin 托管。

## 9. API 设计

### 9.1 创建登录会话

`POST /api/auth/dingtalk/login-session`

由 `desktop-app` 调用。

请求：

```json
{
  "deviceId": "dev_123",
  "clientVersion": "1.0.0"
}
```

响应：

```json
{
  "loginSessionId": "ls_123",
  "deviceCode": "dc_123",
  "loginUrl": "https://auth.luban.example.com/login/dingtalk?session=ls_123",
  "expiresIn": 600,
  "pollInterval": 2
}
```

说明：

- `loginSessionId` 用于服务端关联登录页、state 和最终用户。
- `deviceCode` 用于 desktop-app 轮询登录结果。
- `loginUrl` 是 auth-server 托管的网页，不是 desktop-app 页面。

### 9.2 登录页

`GET /login/dingtalk?session=ls_123`

由浏览器打开，页面由 auth-server 托管。

页面职责：

1. 校验 `loginSessionId` 存在且未过期。
2. 生成或读取该 session 绑定的 `state`。
3. 引入钉钉官方 JS SDK：

```html
<script src="https://g.alicdn.com/dingding/h5-dingtalk-login/0.21.0/ddlogin.js"></script>
```

4. 调用 `window.DTFrameLogin`：

```ts
window.DTFrameLogin(
  {
    id: 'dingtalk-login-frame',
    width: 300,
    height: 300,
  },
  {
    redirect_uri: encodeURIComponent('https://auth.luban.example.com/api/auth/dingtalk/callback'),
    client_id: 'dingxxxx',
    scope: 'openid',
    response_type: 'code',
    state: 'signed-state',
    prompt: 'consent',
  },
  async ({ authCode, state }) => {
    await fetch('/api/auth/dingtalk/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginSessionId: 'ls_123', authCode, state }),
    });
    showSuccessMessage();
  },
  (errorMsg) => {
    showErrorMessage(errorMsg);
  },
);
```

说明：这里的 `client_id`、`redirect_uri`、`scope` 是公开参数；`client_secret` 不进入页面。

### 9.3 钉钉 callback

`GET /api/auth/dingtalk/callback?code=<code>&state=<state>`

该 callback 属于 auth-server，同源满足钉钉内嵌二维码要求。

处理方式有两种，二选一：

1. 如果 SDK success callback 已经拿到 `authCode` 并调用 `/complete`，callback 可以只返回一个简单页面。
2. 如果浏览器真的跳转到了 callback，则 callback 也可以读取 `code/state` 并完成 `/complete` 同样的逻辑。

为了鲁棒性，建议 callback 和 `/complete` 复用同一个服务端函数：

```text
completeDingTalkLogin(loginSessionId, authCodeOrCode, state)
```

### 9.4 完成钉钉登录

`POST /api/auth/dingtalk/complete`

由 auth-server 登录页调用，不由 desktop-app 调用。

请求：

```json
{
  "loginSessionId": "ls_123",
  "authCode": "auth_code_from_dingtalk_sdk",
  "state": "signed-state"
}
```

处理：

1. 校验 `loginSessionId` 存在且未过期。
2. 校验 `state` 签名、过期时间、session 绑定关系。
3. 防止同一 session 或 state 重放。
4. 用 `authCode + DINGTALK_CLIENT_SECRET` 调钉钉 token API。
5. 用钉钉用户 token 调用户信息 API。
6. 创建或更新 LuBan 用户。
7. 签发 LuBan access token / refresh token。
8. 将 token 结果绑定到 `deviceCode`。
9. 标记 loginSession 为 `approved`。

响应给登录页：

```json
{
  "status": "approved"
}
```

注意：登录页不需要把 LuBan token 暴露在 URL 中。

### 9.5 desktop-app 轮询登录结果

`POST /api/auth/dingtalk/login-session/token`

由 `desktop-app` 调用。

请求：

```json
{
  "deviceCode": "dc_123",
  "deviceId": "dev_123"
}
```

登录中：

```json
{
  "status": "pending"
}
```

成功：

```json
{
  "status": "approved",
  "accessToken": "luban_access_token",
  "refreshToken": "luban_refresh_token",
  "expiresIn": 900,
  "tokenType": "Bearer",
  "user": {
    "id": "user_123",
    "provider": "dingtalk",
    "name": "张三",
    "avatar": "https://example.com/avatar.png"
  }
}
```

过期：

```json
{
  "status": "expired"
}
```

失败：

```json
{
  "status": "failed",
  "message": "DingTalk login failed."
}
```

### 9.6 当前用户

`GET /api/auth/me`

请求头：

```http
Authorization: Bearer <luban_access_token>
```

响应：

```json
{
  "user": {
    "id": "user_123",
    "provider": "dingtalk",
    "name": "张三",
    "avatar": "https://example.com/avatar.png",
    "openId": "openid_xxx",
    "unionId": "unionid_xxx",
    "corpId": "corp_xxx"
  }
}
```

### 9.7 刷新 token

`POST /api/auth/token/refresh`

请求：

```json
{
  "refreshToken": "luban_refresh_token"
}
```

响应：

```json
{
  "accessToken": "new_luban_access_token",
  "refreshToken": "new_luban_refresh_token",
  "expiresIn": 900,
  "tokenType": "Bearer"
}
```

### 9.8 退出登录

`POST /api/auth/logout`

请求：

```json
{
  "refreshToken": "luban_refresh_token"
}
```

处理：撤销 refresh token，desktop-app 清理本地 token。

## 10. 钉钉服务端接口

### 10.1 获取用户 token

`auth-server` 调用：

```http
POST https://api.dingtalk.com/v1.0/oauth2/userAccessToken
Content-Type: application/json
```

请求体：

```json
{
  "clientId": "DINGTALK_CLIENT_ID",
  "clientSecret": "DINGTALK_CLIENT_SECRET",
  "code": "authCode_from_dingtalk",
  "grantType": "authorization_code"
}
```

第一阶段不长期保存钉钉 access token 或 refresh token。

### 10.2 获取授权用户个人信息

`auth-server` 调用：

```http
GET https://api.dingtalk.com/v1.0/contact/users/me
x-acs-dingtalk-access-token: <dingtalk_access_token>
```

建议第一阶段存储：

```ts
type AuthUser = {
  id: string;
  provider: 'dingtalk';
  name?: string;
  avatar?: string;
  openId?: string;
  unionId?: string;
  corpId?: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string;
};
```

`id` 生成规则：

```text
unionId || userId || openId
```

手机号、邮箱、部门、职位等字段依赖钉钉权限点和接口授权，第一阶段不强依赖。

## 11. auth-server 模块计划

第一阶段建议结构：

```text
src/
  config/
    env.ts                    # 读取钉钉和 LuBan token 环境变量
  dingtalk/
    client.ts                 # userAccessToken 和 users/me 调用
    types.ts                  # 钉钉响应类型
  login-session/
    store.ts                  # loginSession/deviceCode 状态
    state.ts                  # signed state 生成、校验、一次性使用
  token/
    issue.ts                  # LuBan access/refresh token 签发
    refresh.ts                # refresh token 轮换与撤销
  users/
    store.ts                  # 第一阶段用户存储
    normalize-dingtalk.ts     # 钉钉用户 -> LuBan 用户
  routes/
    dingtalk.ts               # 登录会话、登录页、callback、complete、轮询
    me.ts                     # 当前用户
    token.ts                  # refresh/logout
  server.ts
```

## 12. desktop-app 改造点

第一阶段 `desktop-app` 只需要做远端登录客户端：

1. 点击登录时调用：

```http
POST <AUTH_SERVER>/api/auth/dingtalk/login-session
```

2. 打开返回的 `loginUrl`。

可以用系统浏览器，也可以用 app 内 webview。第一阶段建议优先系统浏览器，链路更接近官方网页登录。

3. 按 `pollInterval` 轮询：

```http
POST <AUTH_SERVER>/api/auth/dingtalk/login-session/token
```

4. 收到 LuBan token 后保存：

- access token：内存。
- refresh token：系统安全存储。

5. 后续调用：

```http
GET <AUTH_SERVER>/api/auth/me
Authorization: Bearer <accessToken>
```

`desktop-app` 不需要：

- 引入钉钉 `ddlogin.js`。
- 调用 `DTFrameLogin`。
- 保存钉钉 Client ID / Client Secret。
- 接收钉钉 `authCode`。
- 调钉钉 token API。

## 13. 安全要求

- `DINGTALK_CLIENT_SECRET` 只存在于 auth-server。
- `LUBAN_AUTH_SECRET` 只存在于 auth-server。
- LuBan token 不放在 URL query 中。
- `state` 必须签名、带过期时间、绑定 `loginSessionId`，并一次性使用。
- `deviceCode` 必须随机、不可预测、带过期时间。
- `loginSession` 完成后必须立即失效，防重放。
- 不在日志中打印 client secret、钉钉 access token、LuBan refresh token。
- refresh token 服务端只存 hash。
- access token 短有效期，例如 15 分钟。
- refresh token 支持撤销和轮换。

## 14. 第一阶段完成标准

- auth-server 能读取钉钉 Client ID、Client Secret、Redirect URI、Scope。
- auth-server 能创建 loginSession 并返回 loginUrl/deviceCode。
- auth-server 能托管钉钉登录页并展示内嵌二维码。
- 钉钉 redirect_uri 与 auth-server 登录页同源。
- 用户扫码后 auth-server 能拿到 authCode。
- auth-server 能用 authCode 调钉钉 userAccessToken 接口。
- auth-server 能用钉钉用户 token 获取用户信息。
- auth-server 能创建或更新 LuBan 用户。
- auth-server 能签发 LuBan access token / refresh token。
- desktop-app 能打开 loginUrl 并轮询拿到 LuBan token。
- desktop-app 能用 LuBan token 调 `/api/auth/me`。
- desktop-app 包内不包含 DingTalk Client Secret 和 LuBan Auth Secret。

## 15. 后续阶段

第二阶段再考虑：

- tenant / corpId 映射。
- workspace register。
- workspace membership。
- permission check。
- license。
- audit。
- 离线授权策略。
