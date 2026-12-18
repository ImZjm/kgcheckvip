// 缺表自愈：直接读取 migrations/init.sql 执行建表，保证唯一数据源

const SQL_URL = new URL('../../migrations/init.sql', import.meta.url);

let cachedStatements = null;

// 去注释并按分号拆成独立语句（保留单引号字符串内的 ; 与 --），兼容 D1 batch 与 node:sqlite
export function parseSqlStatements(sql) {
	const statements = [];
	let current = '';
	let inQuote = false;

	for (let i = 0; i < sql.length; i++) {
		const ch = sql[i];
		if (inQuote) {
			current += ch;
			if (ch === "'" && sql[i + 1] === "'") current += sql[++i];
			else if (ch === "'") inQuote = false;
			continue;
		}
		if (ch === '-' && sql[i + 1] === '-') {
			while (i < sql.length && sql[i] !== '\n') i++;
			continue;
		}
		if (ch === "'") {
			inQuote = true;
			current += ch;
			continue;
		}
		if (ch === ';') {
			const trimmed = current.trim();
			if (trimmed) statements.push(trimmed);
			current = '';
			continue;
		}
		current += ch;
	}

	const tail = current.trim();
	if (tail) statements.push(tail);
	return statements;
}

async function loadInitSql() {
	try {
		const mod = await import('../../migrations/init.sql');
		return mod.default;
	} catch {
		const { readFileSync } = await import('node:fs');
		return readFileSync(SQL_URL, 'utf8');
	}
}

async function getSchemaStatements() {
	if (!cachedStatements) {
		cachedStatements = parseSqlStatements(await loadInitSql());
	}
	return cachedStatements;
}

// 同一 db 实例并发触发建表时复用同一个 Promise，避免重复执行 DDL
const inflight = new WeakMap();

export function isMissingTableError(error) {
	const message = `${error?.message || ''} ${error?.cause?.message || ''}`;
	return /no such table/i.test(message);
}

export function ensureSchema(db) {
	const running = inflight.get(db);
	if (running) return running;

	const task = (async () => {
		const statements = await getSchemaStatements();
		if (typeof db.batch === 'function') {
			await db.batch(statements.map((sql) => db.prepare(sql)));
			return;
		}
		for (const sql of statements) {
			await db.prepare(sql).run();
		}
	})().finally(() => {
		inflight.delete(db);
	});

	inflight.set(db, task);
	return task;
}
