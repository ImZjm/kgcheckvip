-- 酷狗账号，密码哈希拆成独立字段，便于校验和排查
CREATE TABLE IF NOT EXISTS accounts (
	userid              TEXT PRIMARY KEY,
	token               TEXT NOT NULL,
	nickname            TEXT NOT NULL DEFAULT '',
	source              TEXT NOT NULL DEFAULT 'qr',
	password_alg        TEXT,
	password_iterations INTEGER,
	password_salt       TEXT,
	password_hash       TEXT,
	password_updated_at INTEGER,
	created_at          INTEGER NOT NULL,
	updated_at          INTEGER NOT NULL
);

-- 签到历史，每次签到追加一行，展示时取最近一条
CREATE TABLE IF NOT EXISTS checkins (
	id            INTEGER PRIMARY KEY AUTOINCREMENT,
	userid        TEXT NOT NULL,
	kind          TEXT NOT NULL, -- concept / luxury
	beijing_date  TEXT NOT NULL, -- 北京时间 yyyy-MM-dd
	status        TEXT NOT NULL,
	level         TEXT NOT NULL DEFAULT 'info', -- success / warn / error
	listen        TEXT,                         -- 概念：听歌领取结果
	ads_claimed   INTEGER,                      -- 概念：广告领取成功次数
	ads_attempted INTEGER,                      -- 概念：广告尝试次数
	vip_expiry    TEXT,                         -- 概念：VIP 到期时间
	done          INTEGER,                      -- 豪华：已完成档数
	max_done      INTEGER,                      -- 豪华：总档数
	coins         INTEGER,                      -- 豪华：本次获得金币
	order_no      TEXT,                         -- 豪华：兑换订单号
	error         TEXT,
	created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_checkins_latest ON checkins (userid, kind, id DESC);
CREATE INDEX IF NOT EXISTS idx_checkins_time ON checkins (created_at DESC);

-- 登录会话
CREATE TABLE IF NOT EXISTS sessions (
	token      TEXT PRIMARY KEY,
	role       TEXT NOT NULL,
	userid     TEXT,
	username   TEXT,
	created_at INTEGER NOT NULL,
	expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

-- 管理员凭据，只保留一行，没改过密码时回退到环境变量
CREATE TABLE IF NOT EXISTS admin_cred (
	id         INTEGER PRIMARY KEY CHECK (id = 1),
	alg        TEXT NOT NULL,
	iterations INTEGER NOT NULL,
	salt       TEXT NOT NULL,
	hash       TEXT NOT NULL,
	updated_at INTEGER NOT NULL
);
