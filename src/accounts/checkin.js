// 签到接口（概念 / 豪华）
//
//   POST /api/accounts/:userid/checkin  概念版 VIP
//   POST /api/accounts/:userid/luxury   豪华 VIP
//
// 两个接口都用 NDJSON 流式返回：每行一个 JSON 事件，前端边跑边显示日志。
import { json, sameOrigin } from '../http.js';
import { getIdentity } from '../auth/session.js';
import { runConceptCheckin } from './concept.js';
import { runLuxuryCheckin } from './luxury.js';

// 正在签到的账号，避免同一 isolate 内重复触发；跨 isolate 由存储层幂等兜底
const running = new Set();

// 概念版 VIP 签到接口
export async function handleAccountCheckin(request, ctx, rawUserid) {
	const prepared = await prepare(request, ctx, rawUserid);
	if (prepared.response) return prepared.response;
	const { userid, account } = prepared;

	// 没配置就不传，沿用 concept.js 里的默认间隔
	const adDelayMs = ctx.env?.CHECKIN_AD_DELAY_MS !== undefined ? Number(ctx.env.CHECKIN_AD_DELAY_MS) : undefined;

	return stream(ctx, userid, account, (acc, send) =>
		runConceptCheckin(acc, { adDelayMs, onLog: (entry) => send({ type: 'log', ...entry }) }),
	);
}

// 豪华 VIP 签到接口
export async function handleAccountLuxury(request, ctx, rawUserid) {
	const prepared = await prepare(request, ctx, rawUserid);
	if (prepared.response) return prepared.response;
	const { userid, account } = prepared;

	return stream(ctx, userid, account, (acc, send) =>
		runLuxuryCheckin(acc, { ...delayOptions(ctx.env), onLog: (entry) => send({ type: 'log', ...entry }) }),
	);
}

// LUXURY_DELAY_MS 统一覆盖各阶段等待，主要用于调试
function delayOptions(env) {
	const fixed = env?.LUXURY_DELAY_MS !== undefined ? Number(env.LUXURY_DELAY_MS) : null;
	if (fixed === null || !Number.isFinite(fixed)) return {};
	return {
		warmupMinMs: fixed,
		warmupMaxMs: fixed,
		stepMinMs: fixed,
		stepMaxMs: fixed,
		exchangeMinMs: fixed,
		exchangeMaxMs: fixed,
	};
}

// 校验方法、来源、登录态与权限，返回账号或错误响应
async function prepare(request, ctx, rawUserid) {
	if (request.method !== 'POST') return { response: methodNotAllowed() };
	if (!sameOrigin(request)) return { response: json({ ok: false, error: '请求来源不合法' }, 403) };

	const identity = await getIdentity(request, ctx);
	if (!identity) return { response: json({ ok: false, error: '请先登录' }, 401) };

	const userid = decodeURIComponent(String(rawUserid || ''));
	if (!userid) return { response: json({ ok: false, error: '缺少账号 ID' }, 400) };
	if (identity.role === 'user' && identity.userid !== userid) {
		return { response: json({ ok: false, error: '无权操作该账号' }, 403) };
	}
	if (running.has(userid)) return { response: json({ ok: false, error: '该账号正在签到中，请稍候' }, 409) };

	const account = await ctx.storage.getAccount(userid);
	if (!account) return { response: json({ ok: false, error: '账号不存在' }, 404) };
	return { userid, account };
}

// 把签到过程包装成流：先推一条 start，之后是日志，最后一条 result
function stream(ctx, userid, account, run) {
	running.add(userid);
	const encoder = new TextEncoder();
	let closed = false;

	const body = new ReadableStream({
		start(controller) {
			// 向前端推送一条 NDJSON 事件
			const send = (payload) => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
				} catch {
					closed = true;
				}
			};

			(async () => {
				try {
					send({ type: 'start', account: { userid, nickname: account.nickname || '' } });
					const result = await run(account, send);
					await saveResult(ctx, userid, account, result);

					// token 与完整日志不返回前端
					const { token, logs, ...safe } = result;
					send({ type: 'result', ok: Boolean(safe.ok), result: safe });
				} catch (e) {
					send({ type: 'result', ok: false, error: e?.message || '签到失败' });
				} finally {
					running.delete(userid);
					try {
						controller.close();
					} catch {
						// 客户端已断开
					}
				}
			})();
		},
		cancel() {
			closed = true;
		},
	});

	return new Response(body, {
		headers: {
			'content-type': 'application/x-ndjson; charset=utf-8',
			'cache-control': 'no-store',
			'x-accel-buffering': 'no',
		},
	});
}

// 落库：昵称、刷新后的 token，以及本次签到摘要
async function saveResult(ctx, userid, account, result) {
	const patch = { nickname: result.nickname || account.nickname };

	if (result.kind === 'luxury') {
		patch.lastLuxury = {
			date: result.date,
			status: result.status,
			level: result.level,
			done: result.done,
			max: result.max,
			coins: result.coins,
			gift: result.gift,
			orderNo: result.orderNo,
			at: Date.now(),
		};
	} else {
		patch.lastCheckin = {
			date: result.date,
			status: result.status,
			message: result.error || (result.status === '成功' ? '签到完成' : ''),
			listen: result.listen,
			ads: result.ads,
			vipExpiry: result.vipExpiry,
			at: Date.now(),
		};
	}

	if (result.token && result.token !== account.token) patch.token = result.token;
	await ctx.storage.updateAccount(userid, patch);
}

// 统一的 405 响应
function methodNotAllowed() {
	return json({ ok: false, error: 'Method Not Allowed' }, 405);
}
