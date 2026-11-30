// KV 账号存储层 —— 单 key 设计：所有账号统一放在 `userinfo`
//
// value 是一个数组：
//   [
//     {
//       userid, token, nickname, source: 'qr' | 'phone',
//       createdAt, updatedAt,
//       lastCheckin: null | { date, status, message, at },
//       password?: { alg, iterations, salt, hash, updatedAt }
//     }
//   ]
const USERS_KEY = 'userinfo';

/** 读取全部账号（内部使用，包含 token） */
async function readUsers(kv) {
	const raw = await kv.get(USERS_KEY);
	if (!raw) return [];
	try {
		const list = JSON.parse(raw);
		return Array.isArray(list) ? list.filter((item) => item && item.userid) : [];
	} catch {
		return [];
	}
}

/** 写回全部账号 */
async function writeUsers(kv, users) {
	await kv.put(USERS_KEY, JSON.stringify(users));
}

/** 按 userid 读取单个账号（含 token，仅服务端使用） */
export async function getAccount(kv, userid) {
	if (!userid) return null;
	const users = await readUsers(kv);
	return users.find((item) => String(item.userid) === String(userid)) || null;
}

/** 新建或更新账号（按 userid 去重），返回最新记录 */
export async function upsertAccount(kv, { userid, token, nickname, source = 'qr' }) {
	const users = await readUsers(kv);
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

	await writeUsers(kv, users);
	return record;
}

/** 删除账号，返回是否真的删除了 */
export async function removeAccount(kv, userid) {
	const users = await readUsers(kv);
	const next = users.filter((item) => String(item.userid) !== String(userid));
	if (next.length === users.length) return false;
	await writeUsers(kv, next);
	return true;
}

/** 局部更新账号字段（如密码哈希），返回最新记录 */
export async function updateAccount(kv, userid, patch) {
	const users = await readUsers(kv);
	const index = users.findIndex((item) => String(item.userid) === String(userid));
	if (index < 0) return null;

	users[index] = { ...users[index], ...patch, updatedAt: Date.now() };
	await writeUsers(kv, users);
	return users[index];
}

/**
 * 分页列出账号（不含 token，适合后台展示）
 * @param {{page?: number, pageSize?: number}} [options]
 */
export async function listAccounts(kv, { page = 1, pageSize = 20 } = {}) {
	const users = await readUsers(kv);
	const size = Math.max(1, Number(pageSize) || 20);
	const current = Math.max(1, Number(page) || 1);
	const start = (current - 1) * size;

	return {
		accounts: users.slice(start, start + size).map(({ token, password, ...account }) => account),
		total: users.length,
		page: current,
		pageSize: size,
		hasMore: start + size < users.length,
	};
}
