// 存储层入口 —— 按运行环境选择实现
//
// 业务代码只依赖这里约定的 Storage 接口，不关心底层是 Cloudflare KV、
// D1（SQLite）还是本地 SQLite 文件。将来接新平台只需再加一个 adapter。
//
// Storage 接口：
//   账号
//     getAccount(userid)                        → 记录 | null（含 token，仅服务端用）
//     listAccounts({ page, pageSize })          → { accounts, total, page, pageSize, hasMore }（不含敏感字段）
//     upsertAccount({ userid, token, nickname, source }) → 记录
//     updateAccount(userid, patch)              → 记录 | null
//     removeAccount(userid)                     → boolean
//   会话
//     getSession(token)                         → { role, userid?, username?, createdAt } | null
//     createSession(token, data, ttlSeconds)    → void
//     deleteSession(token)                      → void
//   管理员凭据（存的是 PBKDF2 哈希，环境变量只作初始值）
//     getAdminCred()                            → { password: {...}, updatedAt } | null
//     setAdminCred(cred)                        → void
//   扫码登录二维码
//     putQr(key, ttlSeconds)                    → void
//     getQr(key)                                → { createdAt } | null
//     deleteQr(key)                             → void
import { createKvStorage } from './kv.js';

/**
 * 根据 worker 运行环境创建存储实例。
 * 目前只支持 Cloudflare KV；接入 D1 / 本地 SQLite 时在此按绑定顺序判断。
 * @param {Record<string, any>} env
 */
export function createStorage(env) {
	if (env?.KG_CHECK_VIP) return createKvStorage(env.KG_CHECK_VIP);

	throw new Error('未找到存储绑定：请在 wrangler.jsonc 中配置 KV 绑定 KG_CHECK_VIP');
}
