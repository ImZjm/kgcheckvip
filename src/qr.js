// 扫码添加账号
//
//   POST /api/qr/create       生成登录二维码，返回 SVG
//   GET  /api/qr/status?key=  轮询扫码状态，成功后把账号写入存储
import QRCode from 'qrcode';
import { qrCheck, qrKey, userDetail } from './kugou/endpoints.js';
import { json } from './http.js';

const QR_TTL = 120;
const QR_LOGIN_URL = 'https://h5.kugou.com/apps/loginQRCode/html/index.html?qrcode=';

// 生成登录二维码并返回 SVG
export async function handleQrCreate(request, ctx) {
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

	const svg = await renderQrSvg(`${QR_LOGIN_URL}${key}`);

	// 记一笔，避免轮询不存在的 key
	await ctx.storage.putQr(key, QR_TTL);

	return json({ ok: true, key, svg, expiresIn: QR_TTL });
}

// 轮询扫码状态，成功后写入账号
export async function handleQrStatus(request, ctx) {
	const key = new URL(request.url).searchParams.get('key');
	if (!key) return json({ ok: false, status: -1, error: '缺少二维码 key' }, 400);

	const record = await ctx.storage.getQr(key);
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

		await ctx.storage.upsertAccount({ userid, token, nickname, source: 'qr' });
		await ctx.storage.deleteQr(key); // 一次性

		return json({ ok: true, status: 4, account: { userid: String(userid), nickname } });
	}

	if (status === 0) await ctx.storage.deleteQr(key);
	return json({ ok: true, status });
}

// 生成 SVG 二维码，浏览器可直接内联展示
function renderQrSvg(text) {
	return QRCode.toString(text, {
		type: 'svg',
		margin: 1,
		width: 260,
		errorCorrectionLevel: 'M',
		color: { dark: '#111827', light: '#ffffff' },
	});
}

// 扫码响应缺少昵称时补查一次用户详情，失败也不影响添加账号
async function fetchNickname(userid, token) {
	try {
		const detail = await userDetail({ userid, token });
		return String(detail?.body?.data?.nickname || '').trim();
	} catch {
		return '';
	}
}

// 把接口响应压缩成一行文本，便于返回错误信息
function summarize(body) {
	if (!body || typeof body !== 'object') return String(body ?? '未知错误').slice(0, 200);
	return (body.msg || body.message || body.error || JSON.stringify(body)).slice(0, 200);
}

// 从异常里取一条可读的错误描述
function errorMessage(e) {
	return summarize(e?.body) || e?.message || '请求失败';
}
