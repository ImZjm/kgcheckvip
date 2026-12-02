const $ = (selector) => document.querySelector(selector);

const overlay = $('#overlay');
const sheet = $('.sheet');
const sheetTitle = $('#sheetTitle');
const sheetDesc = $('#sheetDesc');
const guestView = $('#guestView');
const workspaceView = $('#workspaceView');
const workspaceSub = $('#workspaceSub');
const qrView = $('#qrView');
const successView = $('#successView');
const loginView = $('#loginView');
const passwordView = $('#passwordView');
const deleteView = $('#deleteView');
const checkinView = $('#checkinView');
const qrImage = $('#qrImage');
const qrSkeleton = $('#qrSkeleton');
const statusText = $('#statusText');
const qrDot = $('#qrDot');
const qrCountdown = $('#qrCountdown');
const refreshBtn = $('#refreshBtn');
const toastEl = $('#toast');
const successName = $('#successName');
const successId = $('#successId');
const loginForm = $('#loginForm');
const loginUser = $('#loginUser');
const loginPass = $('#loginPass');
const loginError = $('#loginError');
const loginSubmit = $('#loginSubmit');
const dashAvatar = $('#dashAvatar');
const dashName = $('#dashName');
const dashMeta = $('#dashMeta');
const dashHead = $('.dash-head');
const dashLogout = $('#dashLogout');
const adminPasswordBtn = $('#adminPasswordBtn');
const listHead = $('#listHead');
const listCount = $('#listCount');
const accountList = $('#accountList');
const pager = $('#pager');
const pageInfo = $('#pageInfo');
const prevPage = $('#prevPage');
const nextPage = $('#nextPage');
const passwordForm = $('#passwordForm');
const passwordLead = $('#passwordLead');
const oldPasswordField = $('#oldPasswordField');
const oldPassword = $('#oldPassword');
const newPassword = $('#newPassword');
const confirmPassword = $('#confirmPassword');
const passwordError = $('#passwordError');
const passwordSubmit = $('#passwordSubmit');
const passwordCancel = $('#passwordCancel');
const deleteText = $('#deleteText');
const deleteConfirm = $('#deleteConfirm');
const deleteCancel = $('#deleteCancel');
const checkinLead = $('#checkinLead');
const checkinSpinner = $('#checkinSpinner');
const checkinStatusText = $('#checkinStatusText');
const checkinLogs = $('#checkinLogs');
const checkinSummary = $('#checkinSummary');
const summaryLabel1 = $('#summaryLabel1');
const summaryLabel2 = $('#summaryLabel2');
const summaryLabel3 = $('#summaryLabel3');
const resultListen = $('#resultListen');
const resultAds = $('#resultAds');
const resultExpiry = $('#resultExpiry');
const checkinError = $('#checkinError');
const checkinDone = $('#checkinDone');

const PAGE_SIZE = 8;

/** @type {{key: string|null, deadline: number, pollTimer: number|null, tickTimer: number|null, done: boolean, seq: number}} */
const qr = { key: null, deadline: 0, pollTimer: null, tickTimer: null, done: false, seq: 0 };

let toastTimer = null;
let toastHideTimer = null;
let closeTimer = null;
let addedUserid = '';
/** @type {null | {role: 'user'|'admin', user?: any, admin?: any}} */
let auth = null;
let accountsPage = 1;
let accountsTotal = 0;
let accountsHasMore = false;
let activeCheckinSeq = 0;
/** @type {null | {kind: 'self'|'account', userid?: string, nickname?: string}} */
let passwordTarget = null;
/** @type {null | {userid: string, nickname?: string, self: boolean}} */
let deleteTarget = null;

/* ── 导航与入口 ── */

$('#addBtn').addEventListener('click', openAdd);
$('#adminBtn').addEventListener('click', onAdminButton);
$('#closeBtn').addEventListener('click', closeOverlay);
$('#doneBtn').addEventListener('click', closeOverlay);
$('#refreshBtn').addEventListener('click', startQr);
$('#dashLogout').addEventListener('click', logout);
$('#adminPasswordBtn').addEventListener('click', () => openPassword({ kind: 'self' }));
$('#prevPage').addEventListener('click', () => loadAccounts(accountsPage - 1));
$('#nextPage').addEventListener('click', () => loadAccounts(accountsPage + 1));
loginForm.addEventListener('submit', submitLogin);
passwordForm.addEventListener('submit', submitPassword);
passwordCancel.addEventListener('click', cancelSubView);
deleteCancel.addEventListener('click', cancelSubView);
deleteConfirm.addEventListener('click', confirmDelete);
checkinDone.addEventListener('click', closeOverlay);

loginUser.addEventListener('input', hideLoginError);
loginPass.addEventListener('input', hideLoginError);
oldPassword.addEventListener('input', hidePasswordError);
newPassword.addEventListener('input', hidePasswordError);
confirmPassword.addEventListener('input', hidePasswordError);

document.querySelectorAll('.seg').forEach((tab) => {
	tab.addEventListener('click', () => {
		if (tab.dataset.view !== 'qr') toast('手机号登录即将开放');
	});
});

overlay.addEventListener('click', (event) => {
	if (event.target === overlay) closeOverlay();
});

document.addEventListener('keydown', (event) => {
	if (event.key === 'Escape' && !overlay.hidden) closeOverlay();
});

/* ── 视图切换 ── */

function onAdminButton() {
	if (!workspaceView.hidden) {
		showHome();
		return;
	}
	openAdmin();
}

function showHome() {
	workspaceView.hidden = true;
	guestView.hidden = false;
	$('#adminBtn').textContent = '后台管理';
	passwordTarget = null;
	deleteTarget = null;
}

async function showWorkspace() {
	closeOverlay();
	guestView.hidden = true;
	workspaceView.hidden = false;
	$('#adminBtn').textContent = '返回首页';
	renderWorkspaceHead();
	await loadAccounts(auth?.role === 'admin' ? accountsPage : 1);
}

function renderWorkspaceHead() {
	const isAdmin = auth?.role === 'admin';
	workspaceSub.textContent = isAdmin ? '管理全部已绑定的酷狗账号' : '管理当前绑定的酷狗账号';

	if (isAdmin) {
		const username = auth.admin?.username || 'admin';
		dashHead.hidden = false;
		dashAvatar.textContent = username.slice(0, 1).toUpperCase();
		dashName.textContent = '管理员';
		dashMeta.textContent = `管理员账号 · ${username}`;
		adminPasswordBtn.hidden = false;
		listHead.hidden = false;
	} else {
		const nickname = auth?.user?.nickname || '酷狗用户';
		dashHead.hidden = true;
		dashAvatar.textContent = nickname.slice(0, 1).toUpperCase();
		dashName.textContent = nickname;
		dashMeta.textContent = `酷狗 ID · ${auth?.user?.userid || ''}`;
		adminPasswordBtn.hidden = true;
		listHead.hidden = true;
		pager.hidden = true;
	}
}

/* ── 弹层（添加账号 / 登录） ── */

function openSheet() {
	clearTimeout(closeTimer);
	overlay.hidden = false;
	document.body.style.overflow = 'hidden';
	sheet.scrollTop = 0;
	requestAnimationFrame(() => {
		overlay.classList.add('is-open');
		sheet.scrollTop = 0;
	});
}

function closeOverlay() {
	// 让仍在进行中的二维码请求 / 签到日志失效
	activeCheckinSeq++;
	qr.seq++;
	qr.done = true;
	qr.key = null;
	stopTimers();
	overlay.classList.remove('is-open');
	document.body.style.overflow = '';
	clearTimeout(closeTimer);
	closeTimer = setTimeout(() => {
		overlay.hidden = true;
	}, 220);
}

function setSheet(title, desc) {
	sheetTitle.textContent = title;
	sheetDesc.textContent = desc;
}

function hideOverlayPanels() {
	qrView.hidden = true;
	successView.hidden = true;
	loginView.hidden = true;
	passwordView.hidden = true;
	deleteView.hidden = true;
	checkinView.hidden = true;
}

/* ── 添加账号 ── */

function openAdd() {
	openSheet();
	sheet.classList.remove('is-admin', 'is-success');
	setSheet('添加账号', '使用酷狗 App 扫码，账号即完成绑定。');
	startQr();
}

/* ── 后台登录 ── */

async function openAdmin() {
	if (auth) {
		await showWorkspace();
		return;
	}

	try {
		const res = await fetch('/api/auth/me');
		if (res.ok) {
			auth = await res.json();
			accountsPage = 1;
			await showWorkspace();
			return;
		}
	} catch {
		// 网络异常时退回登录弹层
	}

	openLoginModal();
}

function openLoginModal() {
	openSheet();
	sheet.classList.add('is-admin');
	sheet.classList.remove('is-success');
	setSheet('后台管理', '使用酷狗 ID 或管理员账号登录。');

	qr.seq++;
	qr.done = true;
	qr.key = null;
	stopTimers();

	hideOverlayPanels();
	showLogin();
}

function showLogin() {
	hideOverlayPanels();
	loginView.hidden = false;
	loginError.hidden = true;
	loginSubmit.disabled = false;
	loginSubmit.textContent = '登录';
	if (!loginUser.value && addedUserid) loginUser.value = addedUserid;
	loginPass.value = '';
}

async function submitLogin(event) {
	event.preventDefault();
	hideLoginError();

	const username = loginUser.value.trim();
	const password = loginPass.value;
	if (!username || !password) {
		showLoginError('请输入账号和密码');
		return;
	}

	setLoginBusy(true);
	try {
		const res = await fetch('/api/auth/login', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ username, password }),
		});
		const data = await res.json().catch(() => ({ ok: false, error: '响应异常，请稍后重试' }));

		if (!res.ok || !data.ok) {
			showLoginError(data.error || '登录失败');
			return;
		}

		auth = data;
		accountsPage = 1;
		loginPass.value = '';
		await showWorkspace();
	} catch {
		showLoginError('网络异常，请稍后重试');
	} finally {
		setLoginBusy(false);
	}
}

async function logout() {
	dashLogout.disabled = true;
	try {
		await fetch('/api/auth/logout', { method: 'POST' });
	} catch {
		// 即使请求失败也回到首页
	}
	dashLogout.disabled = false;
	auth = null;
	accountsPage = 1;
	showHome();
	toast('已退出登录');
}

function setLoginBusy(busy) {
	loginSubmit.disabled = busy;
	loginSubmit.textContent = busy ? '登录中…' : '登录';
}

function showLoginError(message) {
	loginError.textContent = message;
	loginError.hidden = false;
}

function hideLoginError() {
	loginError.hidden = true;
}

/* ── 账号列表 ── */

async function loadAccounts(page = 1) {
	accountsPage = Math.max(1, page);
	accountList.replaceChildren(createEmpty('加载中…'));

	try {
		const isAdmin = auth?.role === 'admin';
		const query = isAdmin ? `?page=${accountsPage}&pageSize=${PAGE_SIZE}` : '';
		const res = await fetch(`/api/accounts${query}`);
		if (res.status === 401) {
			auth = null;
			showHome();
			openLoginModal();
			toast('登录已过期，请重新登录');
			return;
		}
		const data = await res.json().catch(() => ({ ok: false, error: '加载失败' }));
		if (!data.ok) throw new Error(data.error || '加载失败');
		if (workspaceView.hidden) return;

		if (isAdmin) {
			accountsTotal = Number(data.total) || 0;
			accountsHasMore = Boolean(data.hasMore);
			if (data.accounts.length === 0 && accountsTotal > 0 && accountsPage > 1) {
				return loadAccounts(accountsPage - 1);
			}
			listCount.textContent = `${accountsTotal} 个`;
			pager.hidden = false;
			const pages = Math.max(1, Math.ceil(accountsTotal / PAGE_SIZE));
			pageInfo.textContent = `第 ${accountsPage} / ${pages} 页`;
			prevPage.disabled = accountsPage <= 1;
			nextPage.disabled = !accountsHasMore;
		}

		renderAccounts(data.accounts || []);
	} catch (error) {
		accountList.replaceChildren(createEmpty(error?.message || '加载失败'));
	}
}

function renderAccounts(accounts) {
	accountList.replaceChildren();
	if (!accounts.length) {
		accountList.appendChild(createEmpty('暂无账号'));
		return;
	}
	for (const account of accounts) accountList.appendChild(buildAccountItem(account));
}

function buildAccountItem(account) {
	const isAdmin = auth?.role === 'admin';
	const item = document.createElement('div');
	item.className = 'account-item';

	const main = document.createElement('div');
	main.className = 'account-main';

	const avatar = document.createElement('div');
	avatar.className = 'account-avatar';
	avatar.textContent = (account.nickname || 'K').slice(0, 1).toUpperCase();

	const info = document.createElement('div');
	info.className = 'account-info';
	const name = document.createElement('strong');
	name.textContent = account.nickname || `酷狗用户 ${account.userid}`;
	const meta = document.createElement('p');
	meta.textContent = accountMeta(account);
	info.append(name, meta);
	main.append(avatar, info);

	const actions = document.createElement('div');
	actions.className = 'account-actions';
	actions.append(
		miniButton('概念签到', 'accent', () => startCheckin(account, 'concept')),
		miniButton('豪华签到', 'accent', () => startCheckin(account, 'luxury')),
		miniButton('修改密码', '', () =>
			openPassword(isAdmin ? { kind: 'account', userid: account.userid, nickname: account.nickname } : { kind: 'self' }),
		),
		miniButton('删除', 'danger-text', () => openDelete(account)),
	);

	item.append(main, actions);
	return item;
}

function miniButton(label, variant, onClick) {
	const button = document.createElement('button');
	button.type = 'button';
	button.className = `mini${variant ? ` ${variant}` : ''}`;
	button.textContent = label;
	button.addEventListener('click', onClick);
	return button;
}

function createEmpty(text) {
	const div = document.createElement('div');
	div.className = 'account-empty';
	div.textContent = text;
	return div;
}

function accountMeta(account) {
	const parts = [`酷狗 ID · ${account.userid}`, account.source === 'phone' ? '手机号添加' : '扫码添加'];
	if (account.createdAt) parts.push(formatDate(account.createdAt));
	if (account.lastCheckin?.beijingDate) parts.push(`概念 ${account.lastCheckin.beijingDate} ${account.lastCheckin.status}`);
	if (account.lastLuxury?.beijingDate) parts.push(`豪华 ${account.lastLuxury.beijingDate} ${account.lastLuxury.status}`);
	return parts.join(' · ');
}

function formatDate(timestamp) {
	const date = new Date(timestamp);
	if (Number.isNaN(date.getTime())) return '';
	const pad = (value) => String(value).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/* ── 修改密码 ── */

function openPassword(target) {
	passwordTarget = target;
	openSheet();
	sheet.classList.add('is-admin');
	sheet.classList.remove('is-success');
	setSheet('修改密码', '');
	hideOverlayPanels();
	passwordView.hidden = false;
	passwordForm.reset();
	passwordError.hidden = true;
	passwordSubmit.disabled = false;
	passwordSubmit.textContent = '保存';

	const isAccountReset = target.kind === 'account';
	oldPasswordField.hidden = isAccountReset;
	oldPassword.required = !isAccountReset;

	if (isAccountReset) {
		passwordLead.textContent = `为「${target.nickname || target.userid}」（酷狗 ID：${target.userid}）设置新的登录密码。`;
	} else if (auth?.role === 'admin') {
		passwordLead.textContent = '修改管理员账号的登录密码。';
	} else {
		passwordLead.textContent = '修改当前账号的登录密码。';
	}

	requestAnimationFrame(() => (isAccountReset ? newPassword : oldPassword).focus());
}

async function submitPassword(event) {
	event.preventDefault();
	if (!passwordTarget) return;
	hidePasswordError();

	const next = newPassword.value;
	if (next.length < 6) return showPasswordError('新密码至少 6 位');
	if (next !== confirmPassword.value) return showPasswordError('两次输入的新密码不一致');

	const target = passwordTarget;
	passwordSubmit.disabled = true;
	passwordSubmit.textContent = '保存中…';
	try {
		const isAccountReset = target.kind === 'account';
		const res = await fetch(isAccountReset ? `/api/accounts/${encodeURIComponent(target.userid)}/password` : '/api/auth/password', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(isAccountReset ? { newPassword: next } : { oldPassword: oldPassword.value, newPassword: next }),
		});
		const data = await res.json().catch(() => ({ ok: false, error: '修改失败' }));
		if (!res.ok || !data.ok) {
			showPasswordError(data.error || '修改失败');
			return;
		}

		toast('密码已修改');
		passwordTarget = null;
		closeOverlay();
		await showWorkspace();
	} catch {
		showPasswordError('网络异常，请稍后重试');
	} finally {
		passwordSubmit.disabled = false;
		passwordSubmit.textContent = '保存';
	}
}

function showPasswordError(message) {
	passwordError.textContent = message;
	passwordError.hidden = false;
}

function hidePasswordError() {
	passwordError.hidden = true;
}

/* ── 删除账号 ── */

function openDelete(account) {
	deleteTarget = {
		userid: account.userid,
		nickname: account.nickname,
		self: auth?.role === 'user' && String(account.userid) === String(auth.user?.userid),
	};
	openSheet();
	sheet.classList.add('is-admin');
	sheet.classList.remove('is-success');
	setSheet('删除账号', '');
	hideOverlayPanels();
	deleteView.hidden = false;
	deleteText.textContent = `确定删除账号「${account.nickname || account.userid}」（酷狗 ID：${account.userid}）吗？删除后该账号的登录信息也会一并移除。`;
	deleteConfirm.disabled = false;
	deleteConfirm.textContent = '确认删除';
}

async function confirmDelete() {
	if (!deleteTarget) return;
	const target = deleteTarget;
	deleteConfirm.disabled = true;
	deleteConfirm.textContent = '删除中…';

	try {
		const res = await fetch(`/api/accounts/${encodeURIComponent(target.userid)}`, { method: 'DELETE' });
		const data = await res.json().catch(() => ({ ok: false, error: '删除失败' }));
		if (!res.ok || !data.ok) {
			toast(data.error || '删除失败');
			deleteConfirm.disabled = false;
			deleteConfirm.textContent = '确认删除';
			return;
		}

		deleteTarget = null;
		if (target.self) {
			auth = null;
			loginUser.value = '';
			closeOverlay();
			showHome();
			toast('账号已删除');
		} else {
			closeOverlay();
			toast('已删除');
			await showWorkspace();
		}
	} catch {
		toast('网络异常，请稍后重试');
		deleteConfirm.disabled = false;
		deleteConfirm.textContent = '确认删除';
	}
}

function cancelSubView() {
	passwordTarget = null;
	deleteTarget = null;
	closeOverlay();
}

/* ── 概念签到 ── */

function startCheckin(account, kind = 'concept') {
	const seq = ++activeCheckinSeq;
	openSheet();
	sheet.classList.add('is-admin');
	sheet.classList.remove('is-success');
	setSheet(kind === 'luxury' ? '豪华签到' : '概念签到', '');
	hideOverlayPanels();
	checkinView.hidden = false;

	checkinLead.textContent = `「${account.nickname || account.userid}」 · 酷狗 ID ${account.userid}`;
	checkinLogs.replaceChildren();
	checkinSummary.hidden = true;
	checkinError.hidden = true;
	checkinError.className = 'form-error';
	checkinDone.hidden = true;
	checkinSpinner.hidden = false;
	checkinStatusText.parentElement.classList.remove('is-error', 'is-success', 'is-warn');
	checkinStatusText.textContent = '正在签到…';

	if (kind === 'luxury') {
		summaryLabel1.textContent = '今日进度';
		summaryLabel2.textContent = '本次金币';
		summaryLabel3.textContent = '订单号';
	} else {
		summaryLabel1.textContent = '听歌领取';
		summaryLabel2.textContent = '广告领取';
		summaryLabel3.textContent = 'VIP 到期';
	}
	resultListen.textContent = '-';
	resultAds.textContent = '-';
	resultExpiry.textContent = '-';
	sheet.scrollTop = 0;

	streamCheckin(account, seq, kind);
}

async function streamCheckin(account, seq, kind) {
	try {
		const endpoint = kind === 'luxury' ? 'luxury' : 'checkin';
		const res = await fetch(`/api/accounts/${encodeURIComponent(account.userid)}/${endpoint}`, { method: 'POST' });
		if (!res.ok) {
			const data = await res.json().catch(() => ({ ok: false, error: `签到请求失败（${res.status}）` }));
			finishCheckinError(seq, data.error || `签到请求失败（${res.status}）`);
			return;
		}

		if (!res.body) {
			const text = await res.text();
			for (const line of text.split('\n')) {
				if (line.trim()) handleCheckinLine(seq, line.trim());
			}
			return;
		}

		const reader = res.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';

		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let index;
			while ((index = buffer.indexOf('\n')) >= 0) {
				const line = buffer.slice(0, index).trim();
				buffer = buffer.slice(index + 1);
				if (line) handleCheckinLine(seq, line);
			}
		}

		buffer += decoder.decode();
		if (buffer.trim()) handleCheckinLine(seq, buffer.trim());
	} catch (error) {
		finishCheckinError(seq, error?.message || '网络异常，签到中断');
	}
}

function handleCheckinLine(seq, line) {
	let event;
	try {
		event = JSON.parse(line);
	} catch {
		return;
	}

	const current = seq === activeCheckinSeq;
	if (event.type === 'log' && current) {
		addCheckinLog(event.level, event.msg, event.t);
		return;
	}
	if (event.type === 'start' && current) {
		const name = event.account?.nickname || event.account?.userid || '';
		const userid = event.account?.userid;
		if (name) {
			checkinLead.textContent = userid ? `「${name}」 · 酷狗 ID ${userid}` : `「${name}」`;
		}
		return;
	}
	if (event.type === 'result') {
		if (event.result) {
			if (current) renderCheckinResult(event);
		} else if (current) {
			finishCheckinError(seq, event.error || '签到失败');
		}
		if (!workspaceView.hidden) loadAccounts(accountsPage);
	}
}

function renderCheckinResult(event) {
	const result = event.result;
	const level = result.level || (event.ok ? 'success' : 'error');
	checkinSpinner.hidden = true;
	checkinStatusText.parentElement.classList.remove('is-error', 'is-success', 'is-warn');
	checkinStatusText.parentElement.classList.add(`is-${level}`);
	checkinStatusText.textContent = result.status || (event.ok ? '完成' : '签到失败');

	checkinSummary.hidden = false;
	if (result.kind === 'luxury') {
		resultListen.textContent = `${result.done ?? 0}/${result.max ?? 5}`;
		resultAds.textContent = `${result.coins ?? 0} 币`;
		resultExpiry.textContent = result.orderNo || '—';
	} else {
		resultListen.textContent = result.listen || '-';
		const ads = result.ads || {};
		resultAds.textContent = `${ads.claimed ?? 0} 次${ads.reason ? ` · ${ads.reason}` : ''}`;
		resultExpiry.textContent = result.vipExpiry || '未知';
	}

	checkinError.className = `form-error${level === 'warn' ? ' is-warn' : ''}`;
	checkinError.hidden = !result.error;
	checkinError.textContent = result.error || '';
	checkinDone.hidden = false;

	addCheckinLog(level, `签到结束：${result.status || '完成'}${result.error ? `（${result.error}）` : ''}`);
}

function finishCheckinError(seq, message) {
	if (seq !== activeCheckinSeq) return;
	checkinSpinner.hidden = true;
	checkinStatusText.parentElement.classList.remove('is-success', 'is-warn');
	checkinStatusText.parentElement.classList.add('is-error');
	checkinStatusText.textContent = '签到失败';
	checkinError.className = 'form-error';
	checkinError.hidden = false;
	checkinError.textContent = message;
	checkinDone.hidden = false;
	addCheckinLog('error', message);
}

function addCheckinLog(level, message, timestamp) {
	if (!message) return;
	const line = document.createElement('div');
	line.className = `log-line log-${level || 'info'}`;
	const date = new Date(timestamp || Date.now());
	const pad = (value) => String(value).padStart(2, '0');
	line.textContent = `[${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}] ${message}`;
	checkinLogs.appendChild(line);
	checkinLogs.scrollTop = checkinLogs.scrollHeight;
}

/* ── 二维码 ── */

async function startQr() {
	const seq = ++qr.seq;
	stopTimers();
	qr.done = false;
	qr.key = null;

	sheet.classList.remove('is-admin', 'is-success');
	setSheet('添加账号', '使用酷狗 App 扫码，账号即完成绑定。');
	hideOverlayPanels();
	qrView.hidden = false;
	qrImage.innerHTML = '';
	qrSkeleton.hidden = false;
	qrCountdown.textContent = '';
	setStatus('', '正在生成二维码…');
	refreshBtn.disabled = true;

	try {
		const data = await postJson('/api/qr/create');
		if (seq !== qr.seq) return;
		if (!data.ok || !data.key || !data.svg) throw new Error(data.error || '获取二维码失败');

		qr.key = data.key;
		qr.deadline = Date.now() + (Number(data.expiresIn) || 120) * 1000;
		qrImage.innerHTML = data.svg;
		qrSkeleton.hidden = true;
		refreshBtn.disabled = false;
		setStatus('waiting', '打开酷狗 App 扫一扫');
		startTick();
		schedulePoll(600);
	} catch (error) {
		if (seq !== qr.seq) return;
		refreshBtn.disabled = false;
		setStatus('error', error?.message || '二维码生成失败，请刷新');
	}
}

function schedulePoll(delay) {
	clearTimeout(qr.pollTimer);
	qr.pollTimer = setTimeout(poll, delay);
}

async function poll() {
	const seq = qr.seq;
	if (!qr.key || qr.done) return;
	if (Date.now() >= qr.deadline) return expire();

	try {
		const res = await fetch(`/api/qr/status?key=${encodeURIComponent(qr.key)}`);
		const data = await res.json();
		if (seq !== qr.seq || qr.done) return;

		if (!data.ok) {
			setStatus('error', data.error || '获取扫码状态失败');
			schedulePoll(2500);
			return;
		}

		switch (Number(data.status)) {
			case 4:
				onSuccess(data.account);
				return;
			case 0:
				expire();
				return;
			case 2:
				setStatus('scanned', '已扫码，请在手机上确认');
				break;
			default:
				setStatus('waiting', '打开酷狗 App 扫一扫');
		}
		schedulePoll(1800);
	} catch {
		if (seq !== qr.seq || qr.done) return;
		setStatus('error', '网络波动，正在重试…');
		schedulePoll(3000);
	}
}

function startTick() {
	clearInterval(qr.tickTimer);
	qr.tickTimer = setInterval(() => {
		if (!qr.key || qr.done) return;
		const left = Math.max(0, Math.ceil((qr.deadline - Date.now()) / 1000));
		qrCountdown.textContent = left ? `· ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '';
		if (left <= 0) expire();
	}, 500);
}

function expire() {
	if (qr.done) return;
	qr.done = true;
	stopTimers();
	setStatus('error', '二维码已过期，请刷新');
}

function onSuccess(account) {
	qr.done = true;
	stopTimers();
	hideOverlayPanels();
	successView.hidden = false;
	sheet.classList.add('is-success');
	sheet.classList.remove('is-admin');
	setSheet('添加账号', '使用酷狗 App 扫码，账号即完成绑定。');
	addedUserid = account?.userid || '';
	successName.textContent = account?.nickname || '酷狗用户';
	successId.textContent = account?.userid ? `酷狗 ID · ${account.userid}` : '';
}

function setStatus(kind, text) {
	qrDot.className = `dot${kind ? ` ${kind}` : ''}`;
	statusText.textContent = text;
	if (kind === 'error' || kind === 'ok') qrCountdown.textContent = '';
}

function stopTimers() {
	clearTimeout(qr.pollTimer);
	clearInterval(qr.tickTimer);
	qr.pollTimer = null;
	qr.tickTimer = null;
}

/* ── 工具 ── */

async function postJson(url, body) {
	const init = { method: 'POST' };
	if (body !== undefined) {
		init.headers = { 'content-type': 'application/json' };
		init.body = JSON.stringify(body);
	}
	const res = await fetch(url, init);
	return res.json().catch(() => ({ ok: false, error: '响应异常，请稍后重试' }));
}

function toast(text) {
	toastEl.textContent = text;
	toastEl.hidden = false;
	requestAnimationFrame(() => toastEl.classList.add('is-open'));
	clearTimeout(toastTimer);
	clearTimeout(toastHideTimer);
	toastTimer = setTimeout(() => {
		toastEl.classList.remove('is-open');
		toastHideTimer = setTimeout(() => {
			toastEl.hidden = true;
		}, 220);
	}, 2000);
}
