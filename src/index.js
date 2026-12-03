// 入口：Cloudflare Workers 与 Node 自建部署共用这一个文件
//
// Workers 走默认导出的 fetch / scheduled；Node 下由文件末尾的启动分支
// 创建 HTTP 服务。两者构造同样的 ctx，交给同一套 router 和签到逻辑。
import { pathToFileURL } from 'node:url';
import { runScheduledCheckin } from './accounts/checkin.js';
import { handleRequest } from './router.js';
import { createStorage } from './storage/index.js';

// 定时任务与cron表达式的对应关系，必须与wrangler.jsonc一致
const CRON_TASKS = {
	'10 17 * * *': 'concept',	// 北京时间 01:10，概念签到
	'20 17 * * *': 'luxury',	// 北京时间 01:20，豪华签到
};

export default {
	// HTTP 入口：组装 ctx 后交给 router
	async fetch(request, env) {
		return handleRequest(request, {
			storage: createStorage(env.KG_CHECK_VIP_DB),
			env,
			assets: env.ASSETS || null,
		});
	},

	// 定时入口：controller.cron 是本次触发的表达式，用它决定跑概念还是豪华
	async scheduled(controller, env) {
		const kind = CRON_TASKS[String(controller?.cron || '').trim()];
		if (!kind) {
			console.warn(`[cron] 未识别的触发表达式：${controller?.cron}`);
			return;
		}

		await runScheduledCheckin(kind, { storage: createStorage(env.KG_CHECK_VIP_DB), env });
	},
};

// 以下是 Node 自建部署的启动逻辑，Workers 运行时不会走到。
// 环境变量：PORT / HOST / SQLITE_PATH / ADMIN_USERNAME / ADMIN_PASSWORD

// 每 20 秒对一次表，cron 精度只到分钟，同一任务同一分钟只跑一次
const CRON_TICK_MS = 20 * 1000;

// 用 node:sqlite 打开数据库并建表，建表语句与 Cloudflare 共用同一份迁移文件
async function startNodeServer() {
	const { createServer } = await import('node:http');
	const { mkdirSync, readFileSync } = await import('node:fs');
	const { dirname, join, resolve } = await import('node:path');
	const { fileURLToPath } = await import('node:url');
	const { openSqlite } = await import('./storage/node-sqlite.js');
	const { createStaticAssets, toRequest, writeResponse } = await import('./node-http.js');

	const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
	const port = Number(process.env.PORT) || 3000;
	const host = process.env.HOST || '0.0.0.0';
	const dbPath = process.env.SQLITE_PATH || join(root, 'data', 'kgcheckvip.db');

	mkdirSync(dirname(dbPath), { recursive: true });
	const db = openSqlite(dbPath);
	db.exec(readFileSync(join(root, 'migrations', 'init.sql'), 'utf8'));

	const ctx = {
		storage: createStorage(db),
		env: process.env,
		assets: createStaticAssets(join(root, 'public')),
	};

	const server = createServer(async (req, res) => {
		try {
			await writeResponse(res, await handleRequest(toRequest(req), ctx));
		} catch (e) {
			console.error('[http] 请求处理失败：', e);
			if (!res.headersSent) res.statusCode = 500;
			res.end(JSON.stringify({ ok: false, error: '服务器错误' }));
		}
	});

	// cron 表达式只支持「分 时 * * *」，与 wrangler.jsonc 的写法一致
	const cronMatches = (cron, now) => {
		const [minute, hour] = String(cron).split(' ');
		return now.getUTCMinutes() === Number(minute) && now.getUTCHours() === Number(hour);
	};

	const fired = new Map();
	const timer = setInterval(() => {
		const now = new Date();
		const stamp = now.toISOString().slice(0, 16); // yyyy-MM-ddTHH:mm，UTC

		for (const [cron, kind] of Object.entries(CRON_TASKS)) {
			if (!cronMatches(cron, now) || fired.get(kind) === stamp) continue;
			fired.set(kind, stamp);

			runScheduledCheckin(kind, ctx).catch((e) => console.error(`[cron:${kind}] 执行失败：${e?.message || e}`));
		}
	}, CRON_TICK_MS);
	timer.unref();

	server.listen(port, host, () => {
		console.log(`酷狗签到已启动：http://${host}:${port}`);
		console.log(`数据库：${dbPath}`);
		if (!process.env.ADMIN_PASSWORD) console.warn('未设置 ADMIN_PASSWORD，管理员暂时无法登录');
	});

	// 收到退出信号时先停止接新请求，再关闭数据库
	const shutdown = (signal) => {
		console.log(`收到 ${signal}，正在退出`);
		clearInterval(timer);
		server.close(() => {
			db.close();
			process.exit(0);
		});
		// 有长连接卡住时兜底退出
		setTimeout(() => process.exit(0), 5000).unref();
	};
	process.on('SIGINT', () => shutdown('SIGINT'));
	process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// 只有被 node 直接执行时才启动服务；被 import 或跑在 Workers 时跳过
const entry = process.argv?.[1];
if (entry && import.meta.url === pathToFileURL(entry).href) await startNodeServer();
