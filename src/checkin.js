// 概念版 VIP 每日领取（单个账号）
//
// 流程（移植自 cf-kg / develop202 kgcheckin）：
//   1. 校验 token，必要时用 login_by_token 刷新
//   2. /youth/v2/report/listen_song 听歌领 1 天
//   3. /youth/v1/ad/play_report 广告领取，最多 8 次（30002 = 今日次数用完）
//   4. /v1/get_union_vip 查询 VIP 到期时间
import { loginByToken, userDetail, userVipDetail, youthListenSong, youthVip } from './kugou/endpoints.js';

const MAX_ADS = 8;
// 广告领取间隔，单位毫秒，默认 30 秒
const AD_DELAY_MS = 30 * 1000;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 北京时间日期 yyyy-MM-dd */
export function beijingDate(date = new Date()) {
	const t = new Date(date.getTime() + 8 * 60 * 60 * 1000);
	const yyyy = t.getUTCFullYear();
	const MM = String(t.getUTCMonth() + 1).padStart(2, '0');
	const DD = String(t.getUTCDate()).padStart(2, '0');
	return `${yyyy}-${MM}-${DD}`;
}

/**
 * 执行单账号概念版签到
 * @param {{userid: string, token: string, nickname?: string}} account
 * @param {{adDelayMs?: number, onLog?: (entry: {level: string, msg: string, t: number}) => void}} [options]
 */
export async function runConceptCheckin(account, { adDelayMs = AD_DELAY_MS, onLog } = {}) {
	/** @type {Array<{level: 'info'|'success'|'warn'|'error', msg: string, t: number}>} */
	const logs = [];
	const log = (level, msg) => {
		const entry = { level, msg, t: Date.now() };
		logs.push(entry);
		try {
			onLog?.(entry);
		} catch {
			// 前端已断开时忽略
		}
	};

	let user = { userid: String(account.userid), token: account.token };
	let nickname = String(account.nickname || '');
	let tokenUpdated = false;

	// 1. 校验 token，失败时尝试刷新
	let detail = await safeRequest(() => userDetail(user), log, 'token 校验');
	if (!detail?.body?.data?.nickname) {
		log('warn', 'token 可能已过期，尝试刷新…');
		const refreshed = await safeRequest(() => loginByToken(user), log, 'token 刷新');
		const nextToken = refreshed?.body?.data?.token;
		if (nextToken) {
			user = { ...user, token: nextToken };
			tokenUpdated = nextToken !== account.token;
			log('success', 'token 刷新成功');
			detail = await safeRequest(() => userDetail(user), log, 'token 复核');
		} else {
			log('warn', 'token 刷新未返回新 token');
		}
	}

	const detailData = detail?.body?.data;
	if (!detailData?.nickname) {
		log('error', 'token 已失效，请重新扫码添加账号');
		return {
			ok: false,
			fatal: true,
			kind: 'concept',
			level: 'error',
			status: '失败',
			error: 'token 已失效，请重新扫码添加账号',
			date: beijingDate(),
			nickname,
			token: user.token,
			tokenUpdated,
			listen: '未执行',
			ads: { claimed: 0, attempted: 0, max: MAX_ADS, reason: 'token 失效' },
			vipExpiry: '',
			logs,
		};
	}

	nickname = detailData.nickname;
	log('info', `账号 ${nickname} 开始领取概念 VIP`);

	// 2. 听歌领取
	let listen = '失败';
	try {
		const res = await youthListenSong(user);
		if (res?.body?.status === 1) {
			listen = '成功';
			log('success', '听歌领取成功');
		} else {
			log('error', `听歌领取失败：${summarize(res?.body)}`);
		}
	} catch (e) {
		if (e?.body?.error_code === 130012) {
			listen = '今日已领取';
			log('info', '听歌奖励今日已领取');
		} else {
			log('error', `听歌领取异常：${summarize(e?.body) || e?.message}`);
		}
	}

	// 3. 广告领取
	let claimed = 0;
	let attempted = 0;
	let adError = '';
	for (let i = 1; i <= MAX_ADS; i++) {
		attempted = i;
		try {
			const res = await youthVip(user);
			if (res?.body?.status === 1) {
				claimed += 1;
				log('success', `第 ${i} 次广告领取成功`);
				if (i < MAX_ADS) await delay(adDelayMs);
				continue;
			}
			log('error', `第 ${i} 次广告领取失败：${summarize(res?.body)}`);
			adError = '广告领取失败';
			break;
		} catch (e) {
			if (e?.body?.error_code === 30002) {
				log('info', '今日广告次数已用完');
				break;
			}
			adError = '广告领取异常';
			log('error', `第 ${i} 次广告领取异常：${summarize(e?.body) || e?.message}`);
			break;
		}
	}

	// 4. 查询 VIP 到期时间
	let vipExpiry = '';
	let vipDetailFailed = false;
	try {
		const res = await userVipDetail(user);
		const busiVip = res?.body?.data?.busi_vip;
		if (res?.body?.status === 1 && Array.isArray(busiVip) && busiVip.length > 0) {
			vipExpiry = formatVipExpiry(busiVip[0].vip_end_time);
			log('info', `VIP 到期时间：${vipExpiry || '未知'}`);
		} else {
			vipDetailFailed = true;
			log('warn', '获取 VIP 详情失败');
		}
	} catch (e) {
		vipDetailFailed = true;
		log('error', `获取 VIP 详情异常：${summarize(e?.body) || e?.message}`);
	}

	const hasError = listen === '失败' || Boolean(adError) || vipDetailFailed;
	const gained = listen === '成功' || listen === '今日已领取' || claimed > 0;
	const status = hasError ? (gained ? '部分失败' : '失败') : '成功';
	const firstError = logs.find((item) => item.level === 'error')?.msg || '';

	const level = status === '成功' ? 'success' : status === '部分失败' ? 'warn' : 'error';
	return {
		ok: status !== '失败',
		fatal: false,
		kind: 'concept',
		level,
		status,
		error: hasError ? firstError || '签到未完全成功' : '',
		date: beijingDate(),
		nickname,
		token: user.token,
		tokenUpdated,
		listen,
		ads: { claimed, attempted, max: MAX_ADS, reason: adError || (attempted >= MAX_ADS ? '' : '今日次数已用完') },
		vipExpiry,
		logs,
	};
}

async function safeRequest(fn, log, label) {
	try {
		return await fn();
	} catch (e) {
		log('warn', `${label}请求失败：${summarize(e?.body) || e?.message}`);
		return null;
	}
}

function summarize(body) {
	if (!body || typeof body !== 'object') return String(body ?? '').slice(0, 140);
	const parts = [];
	if (body.status !== undefined) parts.push(`status=${body.status}`);
	const code = body.error_code ?? body.errcode;
	if (code) parts.push(`code=${code}`);
	const message = body.error || body.msg || body.message;
	if (message) parts.push(message);
	return parts.join(' ') || JSON.stringify(body).slice(0, 140);
}

function formatVipExpiry(value) {
	if (value === null || value === undefined || value === '') return '';
	if (typeof value === 'number' || /^\d+$/.test(String(value))) {
		let seconds = Number(value);
		if (seconds > 1e12) seconds = Math.floor(seconds / 1000);
		const date = new Date((seconds + 8 * 60 * 60) * 1000);
		if (!Number.isNaN(date.getTime())) {
			const pad = (n) => String(n).padStart(2, '0');
			return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(
				date.getUTCHours(),
			)}:${pad(date.getUTCMinutes())}`;
		}
	}
	return String(value);
}
