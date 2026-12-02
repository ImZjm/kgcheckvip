// 北京时间日期工具，结果与服务器所在时区无关

// 返回北京时间 yyyy-MM-dd
export function beijingDate(date = new Date()) {
	const t = new Date(date.getTime() + 8 * 60 * 60 * 1000);
	const yyyy = t.getUTCFullYear();
	const MM = String(t.getUTCMonth() + 1).padStart(2, '0');
	const DD = String(t.getUTCDate()).padStart(2, '0');
	return `${yyyy}-${MM}-${DD}`;
}
