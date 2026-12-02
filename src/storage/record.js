// 账号记录的公共处理

// 对外展示时剔除 token 与密码哈希
export function stripSecrets({ token, password, ...account }) {
	return account;
}

// 密码哈希对象拆成数据库列，顺序与 SQL 里的占位符一致
export function passwordToColumns(record) {
	if (!record?.hash) return [null, null, null, null, null];
	return [
		record.alg || 'PBKDF2-SHA256',
		Number(record.iterations) || null,
		record.salt || null,
		record.hash,
		Number(record.updatedAt) || null,
	];
}

// 数据库列拼回密码哈希对象；没设置过密码时返回 null
export function passwordFromColumns(row) {
	if (!row?.password_hash) return null;
	return {
		alg: row.password_alg,
		iterations: row.password_iterations,
		salt: row.password_salt,
		hash: row.password_hash,
		updatedAt: row.password_updated_at,
	};
}
