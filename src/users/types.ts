export type AuthUser = {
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
