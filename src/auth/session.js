// 会话管理
//
// 随机 token 交给存储层保管（默认 7 天），浏览器只持有 HttpOnly Cookie，
// 前端脚本读不到，降低 XSS 窃取风险。
import { json } from '../http.js';
import { toBase64Url } from './password.js';

const SESSION_COOKIE = 'kgv_session';
const SESSION_TTL = 7 * 24 * 60 * 60;

// 读取当前登录身份；未登录或账号已被删除时返回 null
export async function getIdentity(request, ctx) {
	const token = getSessionToken(request);
	if (!token) return null;

	const session = await ctx.storage.getSession(token);
	if (!session) return null;

	if (session.role === 'user') {
		const account = await ctx.storage.getAccount(session.userid);
		if (!account) return null; // 账号已被删除，会话立即作废
		return { role: 'user', userid: account.userid, nickname: account.nickname };
	}
	if (session.role === 'admin') {
		return { role: 'admin', username: String(session.username || '') };
	}
	return null;
}

// 新建会话并返回 token
export async function createSession(storage, data) {
	const token = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
	await storage.createSession(token, data, SESSION_TTL);
	return token;
}

// 销毁请求携带的会话
export async function destroySession(request, storage) {
	const token = getSessionToken(request);
	if (token) await storage.deleteSession(token);
}

// 登录成功的响应：身份信息 + 带会话的 Cookie
export function sessionResponse(identity, token, request) {
	return json(identityPayload(identity), 200, {
		'set-cookie': sessionCookie(token, SESSION_TTL, isSecureRequest(request)),
	});
}

// 清除 Cookie 的响应头，用于退出登录和删除自己的账号
export function clearSessionCookieHeaders(request) {
	return { 'set-cookie': sessionCookie('', 0, isSecureRequest(request)) };
}

// 对外返回的身份结构，不含任何敏感字段
export function identityPayload(identity) {
	if (identity.role === 'admin') {
		return { ok: true, role: 'admin', admin: { username: identity.username } };
	}
	return {
		ok: true,
		role: 'user',
		user: { userid: identity.userid, nickname: identity.nickname || '' },
	};
}

// 从 Cookie 中取出会话 token
function getSessionToken(request) {
	return parseCookies(request.headers.get('cookie'))[SESSION_COOKIE] || '';
}

// 拼装会话 Cookie，HTTPS 下附加 Secure
function sessionCookie(value, maxAge, secure) {
	return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

// 把 Cookie 头解析成键值对象，同名只取第一个
function parseCookies(header) {
	// @type {Record<string, string>}
	const cookies = {};
	for (const part of String(header || '').split(';')) {
		const index = part.indexOf('=');
		if (index < 0) continue;
		const name = part.slice(0, index).trim();
		if (name && !(name in cookies)) cookies[name] = part.slice(index + 1).trim();
	}
	return cookies;
}

// 判断请求是否走 HTTPS
function isSecureRequest(request) {
	return new URL(request.url).protocol === 'https:';
}
