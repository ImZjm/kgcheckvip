// 后台登录 / 会话
//
// 账号规则：
//   - 普通用户：账号 = 酷狗 ID，初始密码 = 酷狗 ID（首次登录时写入 PBKDF2 哈希）
//   - 管理员：账号 = ADMIN_USERNAME（默认 admin），密码 = ADMIN_PASSWORD（环境变量 / Secret）
//
// 会话：随机 token 存 KV（sess:<token>，7 天），浏览器只持有 HttpOnly Cookie
import { json, sameOrigin } from './http.js';
import { getAccount, updateAccount } from './store.js';

const PBKDF2_ITERATIONS = 30000;
const SESSION_COOKIE = 'kgv_session';
const SESSION_TTL = 7 * 24 * 60 * 60; // 7 天

const encoder = new TextEncoder();

/* ─────────────── 路由处理 ─────────────── */

export async function login(request, env) {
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

	const kv = env.KG_CHECK_VIP;
	const adminUsername = String(env.ADMIN_USERNAME || 'admin');

	// 管理员账号
	if (username === adminUsername) {
		const cred = await kv.get('admin:cred', 'json');
		let ok = false;
		if (cred?.password) ok = await verifyPassword(password, cred.password);
		else if (env.ADMIN_PASSWORD) ok = safeStringEqual(password, String(env.ADMIN_PASSWORD));

		if (!cred?.password && !env.ADMIN_PASSWORD) return json({ ok: false, error: '管理员账号未配置' }, 503);
		if (!ok) return json({ ok: false, error: '账号或密码错误' }, 401);

		await destroyCurrentSession(request, kv);
		const sessionToken = await createSession(kv, { role: 'admin', username: adminUsername });
		return sessionResponse({ role: 'admin', username: adminUsername }, sessionToken, request);
	}

	// 普通用户：账号即酷狗 ID
	const account = await getAccount(kv, username);
	if (!account) return json({ ok: false, error: '账号或密码错误' }, 401);

	if (!(await verifyAccountPassword(account, password))) {
		return json({ ok: false, error: '账号或密码错误' }, 401);
	}
	if (!account.password) {
		// 初始密码登录成功后，把酷狗 ID 转成哈希落库
		await updateAccount(kv, account.userid, { password: await hashPassword(password) });
	}

	await destroyCurrentSession(request, kv);
	const sessionToken = await createSession(kv, { role: 'user', userid: account.userid });
	return sessionResponse({ role: 'user', userid: account.userid, nickname: account.nickname }, sessionToken, request);
}

export async function logout(request, env) {
	if (request.method !== 'POST') return methodNotAllowed();
	if (!sameOrigin(request)) return json({ ok: false, error: '请求来源不合法' }, 403);

	await destroyCurrentSession(request, env.KG_CHECK_VIP);
	return json({ ok: true }, 200, clearSessionCookieHeaders(request));
}

export async function me(request, env) {
	if (request.method !== 'GET') return methodNotAllowed();

	const identity = await getIdentity(request, env);
	if (!identity) return json({ ok: false, error: '未登录' }, 401);
	return json(identityPayload(identity));
}

/** 修改当前登录账号的密码（普通用户 / 管理员） */
export async function changePassword(request, env) {
	if (request.method !== 'POST') return methodNotAllowed();
	if (!sameOrigin(request)) return json({ ok: false, error: '请求来源不合法' }, 403);

	const identity = await getIdentity(request, env);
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

	const kv = env.KG_CHECK_VIP;
	if (identity.role === 'user') {
		const account = await getAccount(kv, identity.userid);
		if (!account) return json({ ok: false, error: '账号不存在' }, 404);
		if (!(await verifyAccountPassword(account, oldPassword))) {
			return json({ ok: false, error: '当前密码不正确' }, 401);
		}
		await updateAccount(kv, account.userid, { password: await hashPassword(newPassword) });
	} else {
		const cred = await kv.get('admin:cred', 'json');
		let ok = false;
		if (cred?.password) ok = await verifyPassword(oldPassword, cred.password);
		else if (env.ADMIN_PASSWORD) ok = safeStringEqual(oldPassword, String(env.ADMIN_PASSWORD));

		if (!ok) return json({ ok: false, error: '当前密码不正确' }, 401);
		await kv.put('admin:cred', JSON.stringify({ password: await hashPassword(newPassword), updatedAt: Date.now() }));
	}

	return json({ ok: true });
}

/** 读取当前登录身份；未登录 / 账号已被删除时返回 null（供后续管理接口复用） */
export async function getIdentity(request, env) {
	const token = getSessionToken(request);
	if (!token) return null;

	const session = await env.KG_CHECK_VIP.get(`sess:${token}`, 'json');
	if (!session) return null;

	if (session.role === 'user') {
		const account = await getAccount(env.KG_CHECK_VIP, session.userid);
		if (!account) return null; // 账号已被删除，会话作废
		return { role: 'user', userid: account.userid, nickname: account.nickname };
	}
	if (session.role === 'admin') {
		return { role: 'admin', username: String(session.username || '') };
	}
	return null;
}

/* ─────────────── 密码 ─────────────── */

export async function hashPassword(password) {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
	return {
		alg: 'PBKDF2-SHA256',
		iterations: PBKDF2_ITERATIONS,
		salt: toBase64Url(salt),
		hash: toBase64Url(hash),
		updatedAt: Date.now(),
	};
}

export async function verifyPassword(password, record) {
	if (!record?.salt || !record?.hash) return false;
	const iterations = Number(record.iterations) || PBKDF2_ITERATIONS;
	const actual = await pbkdf2(password, fromBase64Url(record.salt), iterations);
	return timingSafeEqual(actual, fromBase64Url(record.hash));
}

/** 校验账号密码；尚未设置哈希时按「初始密码 = 酷狗 ID」处理 */
export async function verifyAccountPassword(account, password) {
	if (!account) return false;
	if (account.password) return verifyPassword(password, account.password);
	return safeStringEqual(String(password), String(account.userid || ''));
}

/** 新密码规则：6-64 位 */
export function isValidNewPassword(password) {
	return typeof password === 'string' && password.length >= 6 && password.length <= 64;
}

async function pbkdf2(password, salt, iterations) {
	const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
	const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
	return new Uint8Array(bits);
}

/* ─────────────── 会话 ─────────────── */

async function createSession(kv, data) {
	const token = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
	await kv.put(`sess:${token}`, JSON.stringify({ ...data, createdAt: Date.now() }), {
		expirationTtl: SESSION_TTL,
	});
	return token;
}

async function destroyCurrentSession(request, kv) {
	const token = getSessionToken(request);
	if (token) await kv.delete(`sess:${token}`);
}

function sessionResponse(identity, token, request) {
	return json(identityPayload(identity), 200, { 'set-cookie': sessionCookie(token, SESSION_TTL, isSecureRequest(request)) });
}

function identityPayload(identity) {
	if (identity.role === 'admin') {
		return { ok: true, role: 'admin', admin: { username: identity.username } };
	}
	return {
		ok: true,
		role: 'user',
		user: { userid: identity.userid, nickname: identity.nickname || '' },
	};
}

function getSessionToken(request) {
	return parseCookies(request.headers.get('cookie'))[SESSION_COOKIE] || '';
}

function sessionCookie(value, maxAge, secure) {
	return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

/** 清除会话 Cookie 的响应头（删除自己账号 / 退出登录时使用） */
export function clearSessionCookieHeaders(request) {
	return { 'set-cookie': sessionCookie('', 0, isSecureRequest(request)) };
}

function parseCookies(header) {
	/** @type {Record<string, string>} */
	const cookies = {};
	for (const part of String(header || '').split(';')) {
		const index = part.indexOf('=');
		if (index < 0) continue;
		const name = part.slice(0, index).trim();
		if (name && !(name in cookies)) cookies[name] = part.slice(index + 1).trim();
	}
	return cookies;
}

/* ─────────────── 工具 ─────────────── */

function isSecureRequest(request) {
	return new URL(request.url).protocol === 'https:';
}

function methodNotAllowed() {
	return json({ ok: false, error: 'Method Not Allowed' }, 405);
}

function toBase64Url(bytes) {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value) {
	const base64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
	const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

function timingSafeEqual(a, b) {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
	return diff === 0;
}

function safeStringEqual(a, b) {
	return timingSafeEqual(encoder.encode(a), encoder.encode(b));
}
