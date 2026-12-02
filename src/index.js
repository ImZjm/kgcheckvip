// Cloudflare Workers 入口
//
// 只做平台适配：把 env 组装成 ctx 后交给 router，业务逻辑一律不在这里。
// 将来跑在 Node 上，只需写一个等价的入口，构造同样的 ctx 即可。
import { handleRequest } from './router.js';
import { createStorage } from './storage/index.js';

export default {
	// HTTP 入口：组装 ctx 后交给 router
	async fetch(request, env) {
		return handleRequest(request, {
			storage: createStorage(env),
			env,
			assets: env.ASSETS || null,
		});
	},

	// 定时任务占位，自动签到后续实现
	async scheduled() {},
};
