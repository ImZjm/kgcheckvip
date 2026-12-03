// 存储层入口
//
// 业务代码只依赖这里约定的 Storage 接口，底层统一是 SQLite：
// Cloudflare 传 D1 绑定，自建部署传 node:sqlite 适配器。
//
// Storage 接口：
//   账号
//     getAccount(userid)                        → 记录 | null（含 token，仅服务端用）
//     listAccounts({ page, pageSize })          → { accounts, total, page, pageSize, hasMore }（不含敏感字段）
//     upsertAccount({ userid, token, nickname, source }) → 记录
//     updateAccount(userid, patch)              → 记录 | null
//     removeAccount(userid)                     → boolean
//     saveCheckin(userid, result)               → void（追加一条签到记录）
//   会话
//     getSession(token)                         → { role, userid?, username?, createdAt } | null
//     createSession(token, data, ttlSeconds)    → void
//     deleteSession(token)                      → void
//   管理员凭据（存的是 PBKDF2 哈希，环境变量只作初始值）
//     getAdminCred()                            → { password: {...}, updatedAt } | null
//     setAdminCred(cred)                        → void
import { createSqlStorage } from './sql.js';

/**
 * 用数据库句柄创建存储实例。
 * @param {{prepare: (sql: string) => any}} db D1 绑定或 node:sqlite 适配器
 */
export function createStorage(db) {
	if (!db || typeof db.prepare !== 'function') {
		throw new Error('未找到数据库：Cloudflare 需绑定 KG_CHECK_VIP_DB，自建部署请检查 SQLITE_PATH');
	}

	return createSqlStorage(db);
}
