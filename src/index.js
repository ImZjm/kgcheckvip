// Cloudflare Workers 入口
//
// 只做平台适配：把 env 组装成 ctx 后交给 router，业务逻辑一律不在这里。
// 将来跑在 Node 上，只需写一个等价的入口，构造同样的 ctx 即可。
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
			storage: createStorage(env),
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

		await runScheduledCheckin(kind, { storage: createStorage(env), env });
	},
};
