CREATE TABLE IF NOT EXISTS auth_users (
  id text PRIMARY KEY,
  provider text NOT NULL CHECK (provider = 'dingtalk'),
  name text,
  avatar text,
  open_id text,
  union_id text,
  corp_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS auth_users_dingtalk_open_id_idx
  ON auth_users (open_id)
  WHERE open_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS auth_users_dingtalk_union_id_idx
  ON auth_users (union_id)
  WHERE union_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS login_sessions (
  id text PRIMARY KEY,
  device_code text NOT NULL UNIQUE,
  device_id text,
  client_version text,
  state text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'failed', 'expired')),
  user_id text REFERENCES auth_users(id) ON DELETE SET NULL,
  access_token text,
  refresh_token text,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  failure_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS login_sessions_device_code_idx ON login_sessions (device_code);
CREATE INDEX IF NOT EXISTS login_sessions_status_expires_at_idx ON login_sessions (status, expires_at);

CREATE TABLE IF NOT EXISTS used_login_states (
  state_hash text PRIMARY KEY,
  login_session_id text NOT NULL REFERENCES login_sessions(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS used_login_states_expires_at_idx ON used_login_states (expires_at);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  replaced_by_hash text REFERENCES refresh_tokens(token_hash) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS refresh_tokens_user_id_idx ON refresh_tokens (user_id);
CREATE INDEX IF NOT EXISTS refresh_tokens_expires_at_idx ON refresh_tokens (expires_at);
