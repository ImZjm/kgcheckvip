// 签到接口（概念 / 豪华）
//
//   POST /api/accounts/:userid/checkin  概念版 VIP
//   POST /api/accounts/:userid/luxury   豪华 VIP
//
// 两个接口都用 NDJSON 流式返回：每行一个 JSON 事件，前端边跑边显示日志。
import { json, sameOrigin } from '../http.js';
import { getIdentity } from '../auth/session.js';
import { beijingDate } from '../time.js';
import { runConceptCheckin } from './concept.js';
import { runLuxuryCheckin } from './luxury.js';

// 正在签到的账号，避免同一 isolate 内重复触发；跨 isolate 由存储层幂等兜底
const running = new Set();

// 概念版 VIP 签到接口
export async function handleAccountCheckin(request, ctx, rawUserid) {
	const prepared = await prepare(request, ctx, rawUserid);
	if (prepared.response) return prepared.response;
	const { userid, account } = prepared;

	return stream(ctx, userid, account, (acc, send) =>
		runConceptCheckin(acc, { ...conceptOptions(ctx.env), onLog: (entry) => send({ type: 'log', ...entry }) }),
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

// 概念签到：CHECKIN_AD_DELAY_MS 覆盖广告间隔，未配置就不传，沿用 concept.js 的默认值
function conceptOptions(env) {
	const adDelayMs = env?.CHECKIN_AD_DELAY_MS !== undefined ? Number(env.CHECKIN_AD_DELAY_MS) : undefined;
	return { adDelayMs };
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

// 落库：昵称、刷新后的 token，以及本次签到结果
async function saveResult(ctx, userid, account, result) {
	const patch = { nickname: result.nickname || account.nickname };
	if (result.token && result.token !== account.token) patch.token = result.token;

	await ctx.storage.updateAccount(userid, patch);
	await ctx.storage.saveCheckin(userid, result);
}

// 定时任务：把当天还没成功的账号跑一遍，概念并发、豪华串行
export async function runScheduledCheckin(kind, ctx) {
	const today = beijingDate();
	const limit = Math.max(1, Number(ctx.env?.AUTO_MAX_ACCOUNTS) || 3);
	const { accounts } = await ctx.storage.listAccounts({ page: 1, pageSize: 200 });

	// 列表接口剔除了 token，逐条补全；今天已经成功的跳过，省下十几个子请求
	const pending = [];
	for (const item of accounts) {
		const account = await ctx.storage.getAccount(item.userid);
		if (!account) continue;
		const last = kind === 'luxury' ? account.lastLuxury : account.lastCheckin;
		if (last?.beijingDate === today && last.level === 'success') continue;
		pending.push(account);
	}

	// 免费版每次调用只有 50 个子请求，每账号约 14 个，留余量后最多 3 个
	const queue = pending.slice(0, limit);
	if (pending.length > limit) {
		const skipped = pending.slice(limit).map((a) => a.userid);
		console.warn(`[cron:${kind}] 超过单次上限 ${limit}，跳过：${skipped.join(', ')}`);
	}

	const start = Date.now();
	const results =
		kind === 'luxury' ? await runInSeries(kind, queue, ctx) : await Promise.all(queue.map((account) => runForCron(kind, account, ctx)));

	console.log(`[cron:${kind}] 处理 ${results.length} 个，失败 ${results.filter((r) => !r.ok).length} 个，耗时 ${Date.now() - start}ms`);
	return results;
}

// 豪华签到逐账号串行，账号之间留间隔，降低风控概率
async function runInSeries(kind, queue, ctx) {
	const results = [];
	for (const [index, account] of queue.entries()) {
		if (index) await new Promise((resolve) => setTimeout(resolve, 2000 + Math.random() * 3000));
		results.push(await runForCron(kind, account, ctx));
	}
	return results;
}

// 跑单个账号：占用标记、执行、落库，异常收成结果而不是中断整轮
async function runForCron(kind, account, ctx) {
	const userid = String(account.userid);
	if (running.has(userid)) return { userid, ok: false, skipped: '正在签到中' };

	running.add(userid);
	try {
		const result =
			kind === 'luxury'
				? await runLuxuryCheckin(account, delayOptions(ctx.env))
				: await runConceptCheckin(account, conceptOptions(ctx.env));

		await saveResult(ctx, userid, account, result);

		const summary = { userid, ok: Boolean(result.ok), status: result.status };
		if (!summary.ok && result.error) summary.error = result.error;
		console.log(`[cron:${kind}] ${userid} ${result.status}${summary.error ? `：${summary.error}` : ''}`);
		return summary;
	} catch (e) {
		const error = e?.message || '签到失败';
		console.error(`[cron:${kind}] ${userid} 失败：${error}`);
		return { userid, ok: false, error };
	} finally {
		running.delete(userid);
	}
}

// 统一的 405 响应
function methodNotAllowed() {
	return json({ ok: false, error: 'Method Not Allowed' }, 405);
}
