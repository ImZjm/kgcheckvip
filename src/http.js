// HTTP 响应与请求校验的通用工具

/**
 * 返回 JSON 响应并禁止缓存。
 * headers 用于附加额外响应头，例如 Set-Cookie。
 */
export function json(data, status = 200, headers = {}) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			'content-type': 'application/json; charset=utf-8',
			'cache-control': 'no-store',
			...headers,
		},
	});
}

// 只接受同源请求，避免其他站点冒用登录态提交表单（CSRF）
export function sameOrigin(request) {
	const origin = request.headers.get('origin');
	if (!origin) return true;
	try {
		return origin === new URL(request.url).origin;
	} catch {
		return false;
	}
}
