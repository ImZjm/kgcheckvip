// 登录、退出、当前身份、修改密码
//
// 账号规则：
//   普通用户 —— 账号是酷狗 ID，初始密码也是酷狗 ID，首次登录后转成哈希存库
//   管理员   —— 账号是 ADMIN_USERNAME（默认 admin），密码取 ADMIN_PASSWORD，可被改密覆盖
import { json, sameOrigin } from '../http.js';
import { hashPassword, isValidNewPassword, verifyAccountPassword, verifyAdminPassword } from './password.js';
import { clearSessionCookieHeaders, createSession, destroySession, getIdentity, identityPayload, sessionResponse } from './session.js';

// 登录：普通用户走酷狗 ID，管理员走环境变量
export async function login(request, ctx) {
	if (request.method !== 'POST') return methodNotAllowed();
	if (!sameOrigin(request)) return json({ ok: false, error: '请求来源不合法' }, 403);

	let body;
	try {
		body = await request.json();
	} catch {
		return json({ ok: false, error: '请求格式错误' }, 400);
	}

	const username = String(body?.username ?? '').trim();
	const password = String(body?.password ?? '');
	if (!username || !password) return json({ ok: false, error: '请输入账号和密码' }, 400);

	const { storage, env } = ctx;
	const adminUsername = String(env?.ADMIN_USERNAME || 'admin');

	if (username === adminUsername) {
		const check = await verifyAdminPassword(ctx, password);
		if (check.missing) return json({ ok: false, error: '管理员账号未配置' }, 503);
		if (!check.ok) return json({ ok: false, error: '账号或密码错误' }, 401);

		await destroySession(request, storage);
		const token = await createSession(storage, { role: 'admin', username: adminUsername });
		return sessionResponse({ role: 'admin', username: adminUsername }, token, request);
	}

	const account = await storage.getAccount(username);
	if (!account) return json({ ok: false, error: '账号或密码错误' }, 401);
	if (!(await verifyAccountPassword(account, password))) {
		return json({ ok: false, error: '账号或密码错误' }, 401);
	}

	// 首次用初始密码登录成功后，把酷狗 ID 转成哈希落库
	if (!account.password) {
		await storage.updateAccount(account.userid, { password: await hashPassword(password) });
	}

	await destroySession(request, storage);
	const token = await createSession(storage, { role: 'user', userid: account.userid });
	return sessionResponse({ role: 'user', userid: account.userid, nickname: account.nickname }, token, request);
}

// 退出登录：销毁会话并清除 Cookie
export async function logout(request, ctx) {
	if (request.method !== 'POST') return methodNotAllowed();
	if (!sameOrigin(request)) return json({ ok: false, error: '请求来源不合法' }, 403);

	await destroySession(request, ctx.storage);
	return json({ ok: true }, 200, clearSessionCookieHeaders(request));
}

// 返回当前登录身份
export async function me(request, ctx) {
	if (request.method !== 'GET') return methodNotAllowed();

	const identity = await getIdentity(request, ctx);
	if (!identity) return json({ ok: false, error: '未登录' }, 401);
	return json(identityPayload(identity));
}

// 修改当前登录账号的密码
export async function changePassword(request, ctx) {
	if (request.method !== 'POST') return methodNotAllowed();
	if (!sameOrigin(request)) return json({ ok: false, error: '请求来源不合法' }, 403);

	const identity = await getIdentity(request, ctx);
	if (!identity) return json({ ok: false, error: '请先登录' }, 401);

	let body;
	try {
		body = await request.json();
	} catch {
		return json({ ok: false, error: '请求格式错误' }, 400);
	}

	const oldPassword = String(body?.oldPassword ?? '');
	const newPassword = String(body?.newPassword ?? '');
	if (!isValidNewPassword(newPassword)) {
		return json({ ok: false, error: '新密码需为 6-64 位' }, 400);
	}

	const { storage } = ctx;
	if (identity.role === 'user') {
		const account = await storage.getAccount(identity.userid);
		if (!account) return json({ ok: false, error: '账号不存在' }, 404);
		if (!(await verifyAccountPassword(account, oldPassword))) {
			return json({ ok: false, error: '当前密码不正确' }, 401);
		}
		await storage.updateAccount(account.userid, { password: await hashPassword(newPassword) });
	} else {
		const check = await verifyAdminPassword(ctx, oldPassword);
		if (!check.ok) return json({ ok: false, error: '当前密码不正确' }, 401);
		await storage.setAdminCred({ password: await hashPassword(newPassword), updatedAt: Date.now() });
	}

	return json({ ok: true });
}

// 统一的 405 响应
function methodNotAllowed() {
	return json({ ok: false, error: 'Method Not Allowed' }, 405);
}
