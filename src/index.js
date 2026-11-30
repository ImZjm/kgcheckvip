// 酷狗 VIP 助手 —— Worker 入口
//
// 当前阶段只提供「扫码添加账号」：
//   POST /api/qr/create        生成登录二维码（返回 SVG）
//   GET  /api/qr/status?key=   轮询扫码状态，成功后把账号写入 KV
import { qrKey, qrCheck, userDetail } from './kugou/endpoints.js';
import { upsertAccount } from './store.js';
import { toSvg } from './qr-render.js';
import { json } from './http.js';
import { changePassword, login, logout, me } from './auth.js';
import { handleAccountCheckin, handleAccountDelete, handleAccountList, handleAccountLuxury, handleAccountPassword } from './accounts.js';

const QR_TTL = 120; // 二维码记录在 KV 中的存活时间（秒）
const QR_LOGIN_URL = 'https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=';

export default {
	async fetch(request, env) {
		const url = new URL(request.url);

		try {
			if (url.pathname === '/api/qr/create') return await handleQrCreate(request, env);
			if (url.pathname === '/api/qr/status') return await handleQrStatus(request, env);
			if (url.pathname === '/api/auth/login') return await login(request, env);
			if (url.pathname === '/api/auth/logout') return await logout(request, env);
			if (url.pathname === '/api/auth/me') return await me(request, env);
			if (url.pathname === '/api/auth/password') return await changePassword(request, env);
			if (url.pathname === '/api/accounts') return await handleAccountList(request, env);

			const passwordMatch = url.pathname.match(/^\/api\/accounts\/([^/]+)\/password$/);
			if (passwordMatch) return await handleAccountPassword(request, env, passwordMatch[1]);

			const checkinMatch = url.pathname.match(/^\/api\/accounts\/([^/]+)\/checkin$/);
			if (checkinMatch) return await handleAccountCheckin(request, env, checkinMatch[1]);

			const luxuryMatch = url.pathname.match(/^\/api\/accounts\/([^/]+)\/luxury$/);
			if (luxuryMatch) return await handleAccountLuxury(request, env, luxuryMatch[1]);

			const accountMatch = url.pathname.match(/^\/api\/accounts\/([^/]+)$/);
			if (accountMatch) return await handleAccountDelete(request, env, accountMatch[1]);

			if (url.pathname === '/api/health') return json({ ok: true });
			if (url.pathname.startsWith('/api/')) return json({ ok: false, error: '🏀' }, 404);

			// 其余请求交给静态资源（public/）
			if (env.ASSETS) return env.ASSETS.fetch(request);
			return json({ ok: false, error: 'Not Found' }, 404);
		} catch (e) {
			return json({ ok: false, error: errorMessage(e) }, 500);
		}
	},

	// 自动签到将在后续步骤实现，先保留定时触发的占位
	async scheduled() {},
};

/* ─────────────── 扫码登录 ─────────────── */

async function handleQrCreate(request, env) {
	if (request.method !== 'POST') return json({ ok: false, error: 'Method Not Allowed' }, 405);

	let body;
	try {
		body = await qrKey();
	} catch (e) {
		return json({ ok: false, error: errorMessage(e) }, 502);
	}

	const key = body?.body?.data?.qrcode;
	if (!key) {
		return json({ ok: false, error: `获取二维码失败：${summarize(body?.body)}` }, 502);
	}

	const svg = await toSvg(`${QR_LOGIN_URL}${key}`);

	// 记录二维码归属，防止轮询不存在的 key
	await env.KG_CHECK_VIP.put(`qr:${key}`, JSON.stringify({ createdAt: Date.now() }), {
		expirationTtl: QR_TTL,
	});

	return json({ ok: true, key, svg, expiresIn: QR_TTL });
}

async function handleQrStatus(request, env) {
	const key = new URL(request.url).searchParams.get('key');
	if (!key) return json({ ok: false, status: -1, error: '缺少二维码 key' }, 400);

	const record = await env.KG_CHECK_VIP.get(`qr:${key}`);
	if (!record) return json({ ok: true, status: 0, message: '二维码已过期' });

	let res;
	try {
		res = await qrCheck(key);
	} catch (e) {
		return json({ ok: false, status: -1, error: errorMessage(e) });
	}

	const data = res?.body?.data || {};
	const status = Number(data.status ?? 1);

	if (status === 4) {
		const { userid, token } = data;
		if (!userid || !token) {
			return json({ ok: false, status: -1, error: '登录成功但未获取到账号凭据' });
		}

		let nickname = String(data.nickname || '').trim();
		if (!nickname) nickname = await fetchNickname(userid, token);

		await upsertAccount(env.KG_CHECK_VIP, { userid, token, nickname, source: 'qr' });
		await env.KG_CHECK_VIP.delete(`qr:${key}`); // 一次性

		return json({ ok: true, status: 4, account: { userid: String(userid), nickname } });
	}

	if (status === 0) await env.KG_CHECK_VIP.delete(`qr:${key}`);
	return json({ ok: true, status });
}

/** 扫码响应缺少昵称时，补查一次用户详情；失败不影响添加账号 */
async function fetchNickname(userid, token) {
	try {
		const detail = await userDetail({ userid, token });
		return String(detail?.body?.data?.nickname || '').trim();
	} catch {
		return '';
	}
}

/* ─────────────── 工具 ─────────────── */

function summarize(body) {
	if (!body || typeof body !== 'object') return String(body ?? '未知错误').slice(0, 200);
	return (body.msg || body.message || body.error || JSON.stringify(body)).slice(0, 200);
}

function errorMessage(e) {
	return summarize(e?.body) || e?.message || '请求失败';
}
