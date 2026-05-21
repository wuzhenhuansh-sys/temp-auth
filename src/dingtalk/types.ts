export type DingTalkTokenResponse = {
  accessToken?: string;
  expireIn?: number;
  refreshToken?: string;
  corpId?: string;
  corp_id?: string;
  [key: string]: unknown;
};

export type DingTalkUserResponse = {
  nick?: string;
  name?: string;
  avatarUrl?: string;
  avatar?: string;
  openId?: string;
  openid?: string;
  unionId?: string;
  unionid?: string;
  userId?: string;
  userid?: string;
  corpId?: string;
  corp_id?: string;
  result?: Record<string, unknown>;
  [key: string]: unknown;
};
