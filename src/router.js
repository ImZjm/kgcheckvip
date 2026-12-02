// 路由表 —— 与运行平台无关
//
// ctx 结构：
//   storage  存储实现（见 ./storage/index.js）
//   env      环境变量：ADMIN_USERNAME / ADMIN_PASSWORD / CHECKIN_AD_DELAY_MS / LUXURY_DELAY_MS / AUTO_MAX_ACCOUNTS
//   assets   静态资源；Cloudflare 传 env.ASSETS，Node 版可实现同样的 fetch 接口
import { json } from './http.js';
import { changePassword, login, logout, me } from './auth/index.js';
import { handleAccountDelete, handleAccountList, handleAccountPassword } from './accounts/index.js';
import { handleAccountCheckin, handleAccountLuxury } from './accounts/checkin.js';
import { handleQrCreate, handleQrStatus } from './qr.js';

/**
 * @param {Request} request
 * @param {{storage: any, env?: Record<string, any>, assets?: {fetch: (request: Request) => Promise<Response>} | null}} ctx
 * @returns {Promise<Response>}
 */
export async function handleRequest(request, ctx) {
	const path = new URL(request.url).pathname;

	try {
		if (path === '/api/qr/create') return await handleQrCreate(request, ctx);
		if (path === '/api/qr/status') return await handleQrStatus(request, ctx);

		if (path === '/api/auth/login') return await login(request, ctx);
		if (path === '/api/auth/logout') return await logout(request, ctx);
		if (path === '/api/auth/me') return await me(request, ctx);
		if (path === '/api/auth/password') return await changePassword(request, ctx);

		if (path === '/api/accounts') return await handleAccountList(request, ctx);

		const passwordMatch = path.match(/^\/api\/accounts\/([^/]+)\/password$/);
		if (passwordMatch) return await handleAccountPassword(request, ctx, passwordMatch[1]);

		const checkinMatch = path.match(/^\/api\/accounts\/([^/]+)\/checkin$/);
		if (checkinMatch) return await handleAccountCheckin(request, ctx, checkinMatch[1]);

		const luxuryMatch = path.match(/^\/api\/accounts\/([^/]+)\/luxury$/);
		if (luxuryMatch) return await handleAccountLuxury(request, ctx, luxuryMatch[1]);

		const accountMatch = path.match(/^\/api\/accounts\/([^/]+)$/);
		if (accountMatch) return await handleAccountDelete(request, ctx, accountMatch[1]);

		if (path === '/api/health') return json({ ok: true });
		if (path.startsWith('/api/')) return json({ ok: false, error: '接口不存在' }, 404);

		if (ctx.assets) return ctx.assets.fetch(request);
		return json({ ok: false, error: 'Not Found' }, 404);
	} catch (e) {
		return json({ ok: false, error: e?.message || '服务器错误' }, 500);
	}
}
