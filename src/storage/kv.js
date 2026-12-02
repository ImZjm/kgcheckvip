// Cloudflare KV 实现
//
// 账号用单 key 数组存储（`userinfo`），保持与已有线上数据兼容：
//   [ { userid, token, nickname, source, createdAt, updatedAt, lastCheckin, lastLuxury, password } ]
// 会话 / 管理员凭据 / 二维码各用一个独立 key。
const USERS_KEY = 'userinfo';
const ADMIN_CRED_KEY = 'admin:cred';
const SESSION_PREFIX = 'sess:';
const QR_PREFIX = 'qr:';

/**
 * @param {KVNamespace} kv
 */
export function createKvStorage(kv) {
	// 读取全部账号，内部使用，包含 token
	async function readUsers() {
		const raw = await kv.get(USERS_KEY);
		if (!raw) return [];
		try {
			const list = JSON.parse(raw);
			return Array.isArray(list) ? list.filter((item) => item && item.userid) : [];
		} catch {
			return [];
		}
	}

	// 写回全部账号
	function writeUsers(users) {
		return kv.put(USERS_KEY, JSON.stringify(users));
	}

	// 按 userid 读取单个账号
	async function getAccount(userid) {
		if (!userid) return null;
		const users = await readUsers();
		return users.find((item) => String(item.userid) === String(userid)) || null;
	}

	// 按 userid 新增或更新账号
	async function upsertAccount({ userid, token, nickname, source = 'qr' }) {
		const users = await readUsers();
		const id = String(userid);
		const index = users.findIndex((item) => String(item.userid) === id);
		const now = Date.now();

		let record;
		if (index >= 0) {
			record = {
				...users[index],
				token,
				// 登录接口偶发不返回昵称，避免把已有昵称覆盖成空
				nickname: String(nickname || users[index].nickname || '').trim(),
				updatedAt: now,
			};
			users[index] = record;
		} else {
			record = {
				userid: id,
				token,
				nickname: String(nickname || '').trim(),
				source,
				createdAt: now,
				updatedAt: now,
				lastCheckin: null,
			};
			users.push(record);
		}

		await writeUsers(users);
		return record;
	}

	// 局部更新账号字段
	async function updateAccount(userid, patch) {
		const users = await readUsers();
		const index = users.findIndex((item) => String(item.userid) === String(userid));
		if (index < 0) return null;

		users[index] = { ...users[index], ...patch, updatedAt: Date.now() };
		await writeUsers(users);
		return users[index];
	}

	// 删除账号，返回是否真的删到了
	async function removeAccount(userid) {
		const users = await readUsers();
		const next = users.filter((item) => String(item.userid) !== String(userid));
		if (next.length === users.length) return false;
		await writeUsers(next);
		return true;
	}

	// 分页列出账号，自动剔除敏感字段
	async function listAccounts({ page = 1, pageSize = 20 } = {}) {
		const users = await readUsers();
		const size = Math.max(1, Number(pageSize) || 20);
		const current = Math.max(1, Number(page) || 1);
		const start = (current - 1) * size;

		return {
			accounts: users.slice(start, start + size).map(stripSecrets),
			total: users.length,
			page: current,
			pageSize: size,
			hasMore: start + size < users.length,
		};
	}

	// 读取会话
	async function getSession(token) {
		if (!token) return null;
		return (await kv.get(`${SESSION_PREFIX}${token}`, 'json')) || null;
	}

	// 写入会话并设置过期时间
	async function createSession(token, data, ttlSeconds) {
		await kv.put(`${SESSION_PREFIX}${token}`, JSON.stringify({ ...data, createdAt: Date.now() }), {
			expirationTtl: ttlSeconds,
		});
	}

	// 删除会话
	function deleteSession(token) {
		if (!token) return Promise.resolve();
		return kv.delete(`${SESSION_PREFIX}${token}`);
	}

	// 读取管理员凭据
	async function getAdminCred() {
		return (await kv.get(ADMIN_CRED_KEY, 'json')) || null;
	}

	// 保存管理员凭据
	function setAdminCred(cred) {
		return kv.put(ADMIN_CRED_KEY, JSON.stringify(cred));
	}

	// 记录二维码并设置过期时间
	function putQr(key, ttlSeconds) {
		return kv.put(`${QR_PREFIX}${key}`, JSON.stringify({ createdAt: Date.now() }), {
			expirationTtl: ttlSeconds,
		});
	}

	// 读取二维码记录
	async function getQr(key) {
		return (await kv.get(`${QR_PREFIX}${key}`, 'json')) || null;
	}

	// 删除二维码记录
	function deleteQr(key) {
		return kv.delete(`${QR_PREFIX}${key}`);
	}

	return {
		getAccount,
		upsertAccount,
		updateAccount,
		removeAccount,
		listAccounts,
		getSession,
		createSession,
		deleteSession,
		getAdminCred,
		setAdminCred,
		putQr,
		getQr,
		deleteQr,
	};
}

// 对外展示时剔除 token 与密码哈希
export function stripSecrets({ token, password, ...account }) {
	return account;
}
