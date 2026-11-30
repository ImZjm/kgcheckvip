/** 统一的 JSON 响应；可附加额外响应头（如 Set-Cookie） */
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

/** 仅允许同源的表单式请求（防 CSRF） */
export function sameOrigin(request) {
	const origin = request.headers.get('origin');
	if (!origin) return true;
	try {
		return origin === new URL(request.url).origin;
	} catch {
		return false;
	}
}
