// 豪华 VIP（酷狗音乐）每日领取 —— 单账号
//
// 流程：
//   1. /task/info    查今日进度与兑换状态
//   2. /gift/detail  查礼品所需金币与周/日/账号限制
//   3. /task/submit  逐档完成进度，每档增加 unitCoins
//   4. /gift/detail  复查兑换条件
//   5. /gift/excharge 兑换 1 天豪华 VIP
//   6. /task/info    复查订单号
import { loginByToken } from '../kugou/endpoints.js';
import {
	deriveDevice,
	limitText,
	parseExchange,
	parseGiftDetail,
	parseSubmit,
	parseTaskInfo,
	svipExchange,
	svipGiftDetail,
	svipSubmit,
	svipTaskInfo,
} from '../kugou/svip.js';
import { beijingDate } from '../time.js';

// 各阶段的等待区间，单位毫秒。分散在多个账号并发时容易触发风控，保持随机抖动
const DEFAULTS = {
	warmupMinMs: 1200,
	warmupMaxMs: 3000,
	stepMinMs: 4000,
	stepMaxMs: 8000,
	exchangeMinMs: 2500,
	exchangeMaxMs: 7000,
};

// 固定等待指定毫秒
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// 在 [min, max) 区间内随机等待
const sleep = (min, max) => delay(min + Math.random() * Math.max(0, max - min));

/**
 * 执行单账号豪华 VIP 领取。
 * @param {{userid: string, token: string, nickname?: string}} account
 * @param {{
 *   onLog?: (entry: {level: string, msg: string, t: number}) => void,
 *   warmupMinMs?: number, warmupMaxMs?: number,
 *   stepMinMs?: number, stepMaxMs?: number,
 *   exchangeMinMs?: number, exchangeMaxMs?: number
 * }} [options]
 */
export async function runLuxuryCheckin(account, options = {}) {
	const opts = { ...DEFAULTS, ...options };
	const onLog = options.onLog;
	// @type {Array<{level: 'info'|'success'|'warn'|'error', msg: string, t: number}>}
	const logs = [];
	// 记录一条日志并实时推送给前端
	const log = (level, msg) => {
		const entry = { level, msg, t: Date.now() };
		logs.push(entry);
		try {
			onLog?.(entry);
		} catch {
			// 前端断开时忽略推送失败
		}
	};

	let user = { userid: String(account.userid), token: account.token };
	let tokenUpdated = false;
	let nickname = String(account.nickname || '');
	let device = deriveDevice(user);

	// 所有失败分支都以它为底，只覆盖需要变化的字段
	const base = {
		ok: false,
		level: 'error',
		kind: 'luxury',
		status: '失败',
		error: '',
		beijingDate: beijingDate(),
		nickname,
		token: user.token,
		tokenUpdated: false,
		done: 0,
		max: 5,
		unitCoins: 0,
		coins: 0,
		gift: '1天豪华VIP',
		orderNo: '',
		logs,
	};

	try {
		log('info', '开始检查今日豪华 VIP 状态');
		await sleep(opts.warmupMinMs, opts.warmupMaxMs);

		let infoBody = await svipTaskInfo(user, device);
		let code = errcodeOf(infoBody);

		if (code === 11002) {
			log('warn', '登录态失效，尝试刷新 token');
			const refreshed = await loginByToken(user).catch((e) => {
				log('warn', `token 刷新失败：${e?.body?.msg || e?.message || e}`);
				return null;
			});
			const fresh = refreshed?.body?.data?.token;
			if (refreshed?.body?.status === 1 && fresh && fresh !== user.token) {
				user = { ...user, token: fresh };
				device = deriveDevice(user);
				tokenUpdated = true;
				log('success', 'token 刷新成功');
				infoBody = await svipTaskInfo(user, device);
				code = errcodeOf(infoBody);
			}
		}

		const info = parseTaskInfo(infoBody);
		if (!info.ok) {
			const message = describeError({ errcode: info.errcode, error: info.error }, infoBody);
			log('error', message);
			return {
				...base,
				status: code === 11005 ? '无资格' : '失败',
				level: code === 11005 ? 'warn' : 'error',
				error: message,
				token: user.token,
				tokenUpdated,
			};
		}

		log('info', `今日进度 ${info.done}/${info.max}，单档 ${info.unitCoins} 币，礼品 ${info.giftId}`);

		if (!info.eligible) {
			log('warn', '该账号暂无豪华 VIP 领取资格');
			return {
				...base,
				status: '无资格',
				level: 'warn',
				error: '暂无领取资格',
				done: info.done,
				max: info.max,
				unitCoins: info.unitCoins,
				token: user.token,
				tokenUpdated,
			};
		}

		if (info.exchangeStatus === 2) {
			log('success', '今天已经领取过豪华 VIP，无需重复领取');
			return {
				...base,
				ok: true,
				status: '已领取过',
				level: 'success',
				done: info.done,
				max: info.max,
				unitCoins: info.unitCoins,
				orderNo: info.orderNo,
				token: user.token,
				tokenUpdated,
			};
		}

		// 先确认礼品当前是否可兑换，避免白跑一遍任务
		let detail = parseGiftDetail(await svipGiftDetail(user, device, info.giftId));
		if (!detail.ok) {
			const message = describeError({ errcode: detail.errcode, error: detail.error });
			log('error', `礼品详情查询失败：${message}`);
			return {
				...base,
				status: '失败',
				error: message,
				done: info.done,
				max: info.max,
				unitCoins: info.unitCoins,
				token: user.token,
				tokenUpdated,
			};
		}
		if (limitHit(detail)) {
			const message = `当前不可领取（${limitText(detail)}）`;
			log('warn', message);
			return {
				...base,
				status: '跳过',
				level: 'warn',
				error: message,
				done: info.done,
				max: info.max,
				unitCoins: info.unitCoins,
				token: user.token,
				tokenUpdated,
			};
		}

		let done = info.done;
		let coins = 0;

		for (let i = done; i < info.max; i += 1) {
			await sleep(opts.stepMinMs, opts.stepMaxMs);
			const got = parseSubmit(await svipSubmit(user, device, info.unitCoins));
			if (!got.ok || got.coins <= 0) {
				const message = `第 ${i + 1} 档执行失败：${describeError({ errcode: got.errcode, error: got.error })}`;
				log('error', message);
				return {
					...base,
					status: '失败',
					error: message,
					done: i,
					max: info.max,
					unitCoins: info.unitCoins,
					coins,
					token: user.token,
					tokenUpdated,
				};
			}
			coins += got.coins;
			done += 1;
			log('success', `第 ${done}/${info.max} 档完成，+${got.coins} 币（本次累计 ${coins}）`);
		}

		await sleep(opts.exchangeMinMs, opts.exchangeMaxMs);
		detail = parseGiftDetail(await svipGiftDetail(user, device, info.giftId));
		if (!detail.ok) {
			const message = describeError({ errcode: detail.errcode, error: detail.error });
			log('error', `兑换前复查失败：${message}`);
			return {
				...base,
				status: '失败',
				error: message,
				done,
				max: info.max,
				unitCoins: info.unitCoins,
				coins,
				token: user.token,
				tokenUpdated,
			};
		}
		if (!detail.canExchange) {
			const message = `当前不可领取（${limitText(detail)}）`;
			log('warn', message);
			return {
				...base,
				status: '未达标',
				level: 'warn',
				error: message,
				done,
				max: info.max,
				unitCoins: info.unitCoins,
				coins,
				token: user.token,
				tokenUpdated,
			};
		}

		log('info', `正在兑换 1 天豪华 VIP（需要 ${detail.coins} 币）`);
		const exchange = parseExchange(await svipExchange(user, device, detail.coins, info.giftId));

		if (!exchange.ok) {
			if (exchange.alreadyClaimed) {
				log('success', exchange.message);
				return {
					...base,
					ok: true,
					status: '已领取过',
					level: 'success',
					done,
					max: info.max,
					unitCoins: info.unitCoins,
					coins,
					orderNo: exchange.orderNo,
					token: user.token,
					tokenUpdated,
				};
			}
			log('error', exchange.message);
			return {
				...base,
				status: '失败',
				error: exchange.message,
				done,
				max: info.max,
				unitCoins: info.unitCoins,
				coins,
				token: user.token,
				tokenUpdated,
			};
		}

		let orderNo = exchange.orderNo;
		try {
			const after = parseTaskInfo(await svipTaskInfo(user, device));
			if (after.ok && after.orderNo) orderNo = after.orderNo;
			if (after.ok) done = Math.max(done, after.done);
		} catch {
			// 订单号查询失败不影响领取结果
		}

		log('success', `已领取 1 天豪华 VIP${orderNo ? `，订单号 ${orderNo}` : ''}`);
		return {
			...base,
			ok: true,
			status: '已领取',
			level: 'success',
			done,
			max: info.max,
			unitCoins: info.unitCoins,
			coins,
			orderNo,
			token: user.token,
			tokenUpdated,
		};
	} catch (e) {
		const message = e?.body?.msg || e?.message || String(e);
		log('error', `流程异常：${message}`);
		return {
			...base,
			status: '失败',
			error: message,
			token: user.token,
			tokenUpdated,
		};
	}
}

// 取错误码，兼容 errcode 与 error_code
function errcodeOf(body) {
	return Number(body?.errcode || body?.error_code || 0);
}

// 把错误码翻译成易懂的提示文案
function describeError(parsed, body) {
	const code = Number(parsed?.errcode || errcodeOf(body));
	if (code === 11005) return '该账号暂无豪华 VIP 领取资格';
	if (code === 11002) return '登录态已失效，请重新扫码';
	const message = parsed?.error || body?.error || body?.msg || '';
	return message || `请求失败${code ? `（${code}）` : ''}`;
}

// 判断是否命中周/日/账号/兑换间隔限制
function limitHit(detail) {
	return detail.weekExceeded || detail.dayLimitHit || detail.userLimitHit || detail.intervalExceeded;
}
