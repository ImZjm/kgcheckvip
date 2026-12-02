// 存储层入口
//
// 业务代码只依赖这里约定的 Storage 接口，底层统一使用 D1（SQLite）。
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
import { createD1Storage } from './d1.js';

/**
 * 根据运行环境创建存储实例。
 * @param {Record<string, any>} env
 */
export function createStorage(env) {
	const db = env?.KG_CHECK_VIP_DB;
	if (!db) throw new Error('未找到 D1 绑定：请在 wrangler.jsonc 中把 d1_databases 的 binding 设为 KG_CHECK_VIP_DB');

	return createD1Storage(db);
}
