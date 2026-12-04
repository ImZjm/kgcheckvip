// Node 自建部署用的 HTTP 适配：node:http 的请求转成 Fetch API，并托管 public/
//
// 只在 Node 下被 src/index.js 的启动分支使用，Cloudflare 走 env.ASSETS。
// 业务层统一处理标准 Request / Response，所以 router 以下完全共用。
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';

// 常见静态资源的 Content-Type
const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2',
	'.txt': 'text/plain; charset=utf-8',
};

// IncomingMessage 转成标准 Request；有请求体时以流的方式透传
export function toRequest(req) {
	const headers = new Headers();
	for (const [name, value] of Object.entries(req.headers)) {
		if (Array.isArray(value)) for (const item of value) headers.append(name, item);
		else if (value !== undefined) headers.set(name, value);
	}

	const method = req.method || 'GET';
	const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
		.split(',')[0]
		.trim()
		.toLowerCase();
	const proto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : req.socket?.encrypted ? 'https' : 'http';
	const forwardedHost = String(req.headers['x-forwarded-host'] || '')
		.split(',')[0]
		.trim();
	const host = forwardedHost || req.headers.host || 'localhost';
	const url = `${proto}://${host}${req.url}`;
	const hasBody = method !== 'GET' && method !== 'HEAD';

	return new Request(url, {
		method,
		headers,
		body: hasBody ? Readable.toWeb(req) : undefined,
		// Node 的 Request 读流式请求体时必须声明
		duplex: hasBody ? 'half' : undefined,
	});
}

// 把标准 Response 写回 ServerResponse，流式响应边产生边推送
export async function writeResponse(res, response) {
	res.statusCode = response.status;
	// Set-Cookie 可能有多个，用 forEach 合并会丢，单独处理
	const cookies = response.headers.getSetCookie?.() || [];
	response.headers.forEach((value, key) => {
		if (key.toLowerCase() !== 'set-cookie') res.setHeader(key, value);
	});
	if (cookies.length) res.setHeader('set-cookie', cookies);

	if (!response.body) {
		res.end();
		return;
	}

	// 客户端提前断开时停止读取，避免往已关闭的连接写数据报错
	try {
		for await (const chunk of response.body) res.write(Buffer.from(chunk));
		res.end();
	} catch {
		res.destroy();
	}
}

// 静态文件服务，返回与 ctx.assets 同形状的对象
export function createStaticAssets(root) {
	const base = resolve(root);

	return {
		// 按路径读取文件，找不到就返回 404
		async fetch(request) {
			const { pathname } = new URL(request.url);
			// 解码后再 normalize，挡住 ../ 跳出目录
			const decoded = decodeURIComponent(pathname);
			const relative = normalize(decoded).replace(/^[/\\]+/, '');
			const filePath = join(base, relative || 'index.html');

			if (filePath !== base && !filePath.startsWith(base + sep)) {
				return new Response('Forbidden', { status: 403 });
			}

			const target = await resolveFile(filePath);
			if (!target) return new Response('Not Found', { status: 404 });

			const type = MIME[extname(target).toLowerCase()] || 'application/octet-stream';
			return new Response(Readable.toWeb(createReadStream(target)), {
				headers: {
					'content-type': type,
					// 页面本身不缓存，其它静态资源短缓存
					'cache-control': target.endsWith('.html') ? 'no-cache' : 'public, max-age=3600',
				},
			});
		},
	};
}

// 目录或不存在时回退到 index.html；返回真正要读的文件路径
async function resolveFile(filePath) {
	const info = await stat(filePath).catch(() => null);
	if (info?.isFile()) return filePath;
	if (info?.isDirectory()) {
		const index = join(filePath, 'index.html');
		const nested = await stat(index).catch(() => null);
		return nested?.isFile() ? index : null;
	}
	return null;
}
