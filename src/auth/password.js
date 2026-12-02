// 密码哈希与校验
//
// 使用 PBKDF2-SHA256（30000 轮 + 16 字节随机盐），只保存派生结果，
// 数据库里不会出现明文密码。迭代次数刻意偏高，用于放大暴力破解成本。
const PBKDF2_ITERATIONS = 30000;
const encoder = new TextEncoder();

// 生成密码哈希记录，写入账号或管理员凭据
export async function hashPassword(password) {
	const salt = crypto.getRandomValues(new Uint8Array(16));
	const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
	return {
		alg: 'PBKDF2-SHA256',
		iterations: PBKDF2_ITERATIONS,
		salt: toBase64Url(salt),
		hash: toBase64Url(hash),
		updatedAt: Date.now(),
	};
}

// 按记录里的参数重新派生并比对
export async function verifyPassword(password, record) {
	if (!record?.salt || !record?.hash) return false;
	const iterations = Number(record.iterations) || PBKDF2_ITERATIONS;
	const actual = await pbkdf2(password, fromBase64Url(record.salt), iterations);
	return timingEqual(actual, fromBase64Url(record.hash));
}

// 校验酷狗账号的登录密码；还没设置过哈希时，初始密码就是酷狗 ID
export async function verifyAccountPassword(account, password) {
	if (!account) return false;
	if (account.password) return verifyPassword(password, account.password);
	return equalText(String(password), String(account.userid || ''));
}

/**
 * 校验管理员密码：优先用存储里的哈希，没改过密码时回退到环境变量。
 * 返回 missing 表示管理员还没配置任何密码。
 */
export async function verifyAdminPassword(ctx, password) {
	const cred = await ctx.storage.getAdminCred();
	if (cred?.password) return { ok: await verifyPassword(password, cred.password), missing: false };

	const envPassword = ctx.env?.ADMIN_PASSWORD;
	if (!envPassword) return { ok: false, missing: true };
	return { ok: equalText(password, String(envPassword)), missing: false };
}

// 新密码规则：6-64 位
export function isValidNewPassword(password) {
	return typeof password === 'string' && password.length >= 6 && password.length <= 64;
}

// 按 PBKDF2-SHA256 派生 256 位密钥
async function pbkdf2(password, salt, iterations) {
	const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
	const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
	return new Uint8Array(bits);
}

// 字节数组转 base64url，可直接放进 Cookie
export function toBase64Url(bytes) {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// base64url 还原成字节数组
export function fromBase64Url(value) {
	const base64 = String(value).replace(/-/g, '+').replace(/_/g, '/');
	const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

// 恒定时间比较，避免靠耗时差异猜出内容
function timingEqual(a, b) {
	const length = Math.max(a.length, b.length);
	let diff = a.length ^ b.length;
	for (let i = 0; i < length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
	return diff === 0;
}

// 长度不同也走完整比较，不通过提前返回泄露长度信息
function equalText(a, b) {
	return timingEqual(encoder.encode(a), encoder.encode(b));
}
