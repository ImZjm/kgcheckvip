// Node 运行时的 SQLite 适配层
//
// node:sqlite 的语法和 D1 一致，只是返回结构不同，这里抹平成 D1 的形状：
//   first() → 单行对象 | null
//   all()   → { results: [...] }
//   run()   → { success: true, meta: { changes } }
// 这样 ./sql.js 里的 SQL 与业务逻辑一个字都不用改。
import { DatabaseSync } from 'node:sqlite';

// 打开数据库文件，返回 D1 风格的句柄
export function openSqlite(path) {
	const db = new DatabaseSync(path);

	// WAL 让读写不互相阻塞，进程被 kill 时也不易损坏
	db.exec('PRAGMA journal_mode = WAL');
	db.exec('PRAGMA busy_timeout = 5000');

	// D1 不接受 undefined，统一换成 null
	const normalize = (values) => values.map((value) => (value === undefined ? null : value));
	// node:sqlite 返回 null 原型对象，转成普通对象才与 D1 完全一致
	const plain = (row) => (row ? { ...row } : null);

	// 把一条 SQL 包装成 D1 的链式语句
	const statement = (sql, params) => ({
		bind: (...values) => statement(sql, normalize(values)),
		first: () => plain(db.prepare(sql).get(...params)),
		all: () => ({
			results: db
				.prepare(sql)
				.all(...params)
				.map(plain),
		}),
		run: () => {
			const info = db.prepare(sql).run(...params);
			return { success: true, meta: { changes: Number(info.changes) } };
		},
	});

	return {
		prepare: (sql) => statement(sql, []),
		exec: (sql) => db.exec(sql),
		close: () => db.close(),
	};
}
