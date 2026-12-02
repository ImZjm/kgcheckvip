// 账号管理
//
//   GET    /api/accounts                  普通用户返回自己；管理员分页返回全部
//   DELETE /api/accounts/:userid          用户只能删自己；管理员可删任意账号
//   POST   /api/accounts/:userid/password 管理员重置某账号的登录密码
import { json, sameOrigin } from '../http.js';
import { clearSessionCookieHeaders, getIdentity } from '../auth/session.js';
import { hashPassword, isValidNewPassword } from '../auth/password.js';
import { stripSecrets } from '../storage/record.js';

const DEFAULT_PAGE_SIZE = 8;
const MAX_PAGE_SIZE = 30;

// 账号列表：用户返回自己，管理员分页返回全部
export async function handleAccountList(request, ctx) {
	if (request.method !== 'GET') return methodNotAllowed();

	const identity = await getIdentity(request, ctx);
	if (!identity) return unauthorized();

	if (identity.role === 'user') {
		const account = await ctx.storage.getAccount(identity.userid);
		if (!account) return unauthorized();
		return json({
			ok: true,
			role: 'user',
			accounts: [stripSecrets(account)],
			total: 1,
			page: 1,
			pageSize: 1,
			hasMore: false,
		});
	}

	const url = new URL(request.url);
	const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
	const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(url.searchParams.get('pageSize')) || DEFAULT_PAGE_SIZE));
	const data = await ctx.storage.listAccounts({ page, pageSize });
	return json({ ok: true, role: 'admin', ...data });
}

// 删除账号，用户只能删自己
export async function handleAccountDelete(request, ctx, rawUserid) {
	if (request.method !== 'DELETE') return methodNotAllowed();
	if (!sameOrigin(request)) return json({ ok: false, error: '请求来源不合法' }, 403);

	const identity = await getIdentity(request, ctx);
	if (!identity) return unauthorized();

	const userid = decodeURIComponent(String(rawUserid || ''));
	if (!userid) return json({ ok: false, error: '缺少账号 ID' }, 400);
	if (identity.role === 'user' && identity.userid !== userid) {
		return json({ ok: false, error: '无权操作该账号' }, 403);
	}

	const removed = await ctx.storage.removeAccount(userid);
	if (!removed) return json({ ok: false, error: '账号不存在' }, 404);

	// 删的是自己，顺手把会话一起清掉
	const deletingSelf = identity.role === 'user' && identity.userid === userid;
	return json({ ok: true }, 200, deletingSelf ? clearSessionCookieHeaders(request) : {});
}

// 管理员重置指定账号的登录密码
export async function handleAccountPassword(request, ctx, rawUserid) {
	if (request.method !== 'POST') return methodNotAllowed();
	if (!sameOrigin(request)) return json({ ok: false, error: '请求来源不合法' }, 403);

	const identity = await getIdentity(request, ctx);
	if (!identity) return unauthorized();
	if (identity.role !== 'admin') return json({ ok: false, error: '仅管理员可重置账号密码' }, 403);

	let body;
	try {
		body = await request.json();
	} catch {
		return json({ ok: false, error: '请求格式错误' }, 400);
	}

	const newPassword = String(body?.newPassword ?? '');
	if (!isValidNewPassword(newPassword)) return json({ ok: false, error: '新密码需为 6-64 位' }, 400);

	const userid = decodeURIComponent(String(rawUserid || ''));
	const account = await ctx.storage.getAccount(userid);
	if (!account) return json({ ok: false, error: '账号不存在' }, 404);

	await ctx.storage.updateAccount(userid, { password: await hashPassword(newPassword) });
	return json({ ok: true });
}

// 统一的 401 响应
function unauthorized() {
	return json({ ok: false, error: '请先登录' }, 401);
}

// 统一的 405 响应
function methodNotAllowed() {
	return json({ ok: false, error: 'Method Not Allowed' }, 405);
}
