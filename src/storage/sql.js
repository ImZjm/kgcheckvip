// SQLite 实现，Cloudflare D1 与 Node 的 node:sqlite 共用
//
// 只依赖 prepare / bind / first / all / run 五个方法，两个运行时的差异
// 由各自的适配器抹平（D1 绑定本身，Node 见 ./node-sqlite.js）。
// 账号存在 accounts 表，签到结果追加到 checkins 表，展示时取每类最近一条。
import { passwordFromColumns, passwordToColumns, stripSecrets } from './record.js';
import { ensureSchema, isMissingTableError } from './schema.js';

// 账号查询：带出最近一次概念签到和最近一次豪华签到
const ACCOUNT_SELECT = `
SELECT a.userid, a.token, a.nickname, a.source,
       a.password_alg, a.password_iterations, a.password_salt, a.password_hash, a.password_updated_at,
       a.created_at, a.updated_at,
       cc.beijing_date AS concept_beijing_date, cc.status AS concept_status, cc.level AS concept_level,
       cc.listen AS concept_listen, cc.ads_claimed AS concept_ads_claimed,
       cc.ads_attempted AS concept_ads_attempted, cc.vip_expiry AS concept_vip_expiry,
       cc.created_at AS concept_at,
       lc.beijing_date AS luxury_beijing_date, lc.status AS luxury_status, lc.level AS luxury_level,
       lc.done AS luxury_done, lc.max_done AS luxury_max, lc.coins AS luxury_coins,
       lc.order_no AS luxury_order_no, lc.created_at AS luxury_at
FROM accounts a
LEFT JOIN checkins cc
       ON cc.id = (SELECT id FROM checkins WHERE userid = a.userid AND kind = 'concept' ORDER BY id DESC LIMIT 1)
LEFT JOIN checkins lc
       ON lc.id = (SELECT id FROM checkins WHERE userid = a.userid AND kind = 'luxury' ORDER BY id DESC LIMIT 1)
`;

/**
 * @param {{prepare: (sql: string) => any}} db D1 绑定或 node:sqlite 适配器
 */
export function createSqlStorage(db) {
	// 数据库行转成业务对象
	function fromRow(row) {
		return {
			userid: row.userid,
			token: row.token,
			nickname: row.nickname || '',
			source: row.source || 'qr',
			password: passwordFromColumns(row),
			lastCheckin: row.concept_at
				? {
						beijingDate: row.concept_beijing_date,
						status: row.concept_status,
						level: row.concept_level,
						listen: row.concept_listen || '',
						ads: { claimed: row.concept_ads_claimed ?? 0, attempted: row.concept_ads_attempted ?? 0 },
						vipExpiry: row.concept_vip_expiry || '',
						at: row.concept_at,
					}
				: null,
			lastLuxury: row.luxury_at
				? {
						beijingDate: row.luxury_beijing_date,
						status: row.luxury_status,
						level: row.luxury_level,
						done: row.luxury_done ?? 0,
						max: row.luxury_max ?? 0,
						coins: row.luxury_coins ?? 0,
						orderNo: row.luxury_order_no || '',
						at: row.luxury_at,
					}
				: null,
			createdAt: row.created_at,
			updatedAt: row.updated_at,
		};
	}

	// 按 userid 读取单个账号
	async function getAccount(userid) {
		if (!userid) return null;
		const row = await db.prepare(`${ACCOUNT_SELECT} WHERE a.userid = ?`).bind(String(userid)).first();
		return row ? fromRow(row) : null;
	}

	// 按 userid 新增或更新账号
	async function upsertAccount({ userid, token, nickname, source = 'qr' }) {
		const id = String(userid);
		const name = String(nickname || '').trim();
		const now = Date.now();

		// 昵称传空时保留库里已有的值，避免登录接口偶发不返回昵称把它覆盖掉
		await db
			.prepare(
				`INSERT INTO accounts (userid, token, nickname, source, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?)
				 ON CONFLICT(userid) DO UPDATE SET
					token = excluded.token,
					nickname = CASE WHEN excluded.nickname <> '' THEN excluded.nickname ELSE accounts.nickname END,
					updated_at = excluded.updated_at`,
			)
			.bind(id, token, name, source, now, now)
			.run();

		return getAccount(id);
	}

	// 局部更新账号：支持 token / nickname / source / password
	async function updateAccount(userid, patch) {
		const current = await getAccount(userid);
		if (!current) return null;

		const next = { ...current, ...patch };
		const now = Date.now();
		const [alg, iterations, salt, hash, passwordAt] = passwordToColumns(next.password);

		await db
			.prepare(
				`UPDATE accounts
				 SET token = ?, nickname = ?, source = ?,
				     password_alg = ?, password_iterations = ?, password_salt = ?, password_hash = ?, password_updated_at = ?,
				     updated_at = ?
				 WHERE userid = ?`,
			)
			.bind(next.token, String(next.nickname || ''), next.source || 'qr', alg, iterations, salt, hash, passwordAt, now, String(userid))
			.run();

		return { ...next, updatedAt: now };
	}

	// 删除账号，返回是否真的删到了
	async function removeAccount(userid) {
		const id = String(userid);
		await db.prepare('DELETE FROM checkins WHERE userid = ?').bind(id).run();
		const result = await db.prepare('DELETE FROM accounts WHERE userid = ?').bind(id).run();
		return Number(result?.meta?.changes || 0) > 0;
	}

	// 分页列出账号，自动剔除敏感字段
	async function listAccounts({ page = 1, pageSize = 20 } = {}) {
		const size = Math.max(1, Number(pageSize) || 20);
		const current = Math.max(1, Number(page) || 1);
		const offset = (current - 1) * size;

		const totalRow = await db.prepare('SELECT COUNT(*) AS total FROM accounts').first();
		const rows = await db.prepare(`${ACCOUNT_SELECT} ORDER BY a.created_at ASC, a.userid ASC LIMIT ? OFFSET ?`).bind(size, offset).all();

		const total = Number(totalRow?.total || 0);
		return {
			accounts: (rows?.results || []).map((row) => stripSecrets(fromRow(row))),
			total,
			page: current,
			pageSize: size,
			hasMore: offset + size < total,
		};
	}

	// 追加一条签到记录
	async function saveCheckin(userid, result) {
		const luxury = result.kind === 'luxury';
		await db
			.prepare(
				`INSERT INTO checkins
				 (userid, kind, beijing_date, status, level, listen, ads_claimed, ads_attempted, vip_expiry,
				  done, max_done, coins, order_no, error, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.bind(
				String(userid),
				luxury ? 'luxury' : 'concept',
				result.beijingDate || '',
				result.status || '',
				result.level || 'info',
				luxury ? null : result.listen || null,
				luxury ? null : (result.ads?.claimed ?? null),
				luxury ? null : (result.ads?.attempted ?? null),
				luxury ? null : result.vipExpiry || null,
				luxury ? (result.done ?? null) : null,
				luxury ? (result.max ?? null) : null,
				luxury ? (result.coins ?? null) : null,
				luxury ? result.orderNo || null : null,
				result.error || null,
				Date.now(),
			)
			.run();
	}

	// 读取会话，过期的当作不存在
	async function getSession(token) {
		if (!token) return null;
		const row = await db
			.prepare('SELECT role, userid, username, created_at FROM sessions WHERE token = ? AND expires_at > ?')
			.bind(token, Date.now())
			.first();
		if (!row) return null;
		return { role: row.role, userid: row.userid, username: row.username, createdAt: row.created_at };
	}

	// 写入会话并设置过期时间
	async function createSession(token, data, ttlSeconds) {
		const now = Date.now();
		await db
			.prepare(
				`INSERT OR REPLACE INTO sessions (token, role, userid, username, created_at, expires_at)
				 VALUES (?, ?, ?, ?, ?, ?)`,
			)
			.bind(
				token,
				String(data.role),
				data.userid ? String(data.userid) : null,
				data.username ? String(data.username) : null,
				now,
				now + ttlSeconds * 1000,
			)
			.run();
	}

	// 删除会话
	async function deleteSession(token) {
		if (!token) return;
		await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
	}

	// 读取管理员凭据
	async function getAdminCred() {
		const row = await db.prepare('SELECT alg, iterations, salt, hash, updated_at FROM admin_cred WHERE id = 1').first();
		if (!row) return null;
		return {
			password: { alg: row.alg, iterations: row.iterations, salt: row.salt, hash: row.hash },
			updatedAt: row.updated_at,
		};
	}

	// 保存管理员凭据
	async function setAdminCred(cred) {
		const [alg, iterations, salt, hash] = passwordToColumns(cred.password);
		await db
			.prepare(
				`INSERT INTO admin_cred (id, alg, iterations, salt, hash, updated_at) VALUES (1, ?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET
					alg = excluded.alg, iterations = excluded.iterations, salt = excluded.salt,
					hash = excluded.hash, updated_at = excluded.updated_at`,
			)
			.bind(alg, iterations, salt, hash, Number(cred.updatedAt) || Date.now())
			.run();
	}

	// 缺表时直接执行 migrations/init.sql 并重试一次，让全新的 D1 数据库开箱即用
	async function withSchema(fn) {
		try {
			return await fn();
		} catch (error) {
			if (!isMissingTableError(error)) throw error;
			await ensureSchema(db);
			return fn();
		}
	}

	const methods = {
		getAccount,
		upsertAccount,
		updateAccount,
		removeAccount,
		listAccounts,
		saveCheckin,
		getSession,
		createSession,
		deleteSession,
		getAdminCred,
		setAdminCred,
	};

	return Object.fromEntries(Object.entries(methods).map(([name, fn]) => [name, (...args) => withSchema(() => fn(...args))]));
}
