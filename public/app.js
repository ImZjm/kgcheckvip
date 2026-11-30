const $ = (selector) => document.querySelector(selector);

const overlay = $('#overlay');
const sheet = $('.sheet');
const sheetTitle = $('#sheetTitle');
const sheetDesc = $('#sheetDesc');
const qrView = $('#qrView');
const successView = $('#successView');
const loginView = $('#loginView');
const dashboardView = $('#dashboardView');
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
const dashNote = $('#dashNote');
const dashLogout = $('#dashLogout');

/** @type {{key: string|null, deadline: number, pollTimer: number|null, tickTimer: number|null, done: boolean, seq: number}} */
const qr = { key: null, deadline: 0, pollTimer: null, tickTimer: null, done: false, seq: 0 };

let toastTimer = null;
let toastHideTimer = null;
let closeTimer = null;
let addedUserid = '';
/** @type {null | {role: 'user'|'admin', user?: any, admin?: any}} */
let auth = null;

/* ── 首页交互 ── */

$('#addBtn').addEventListener('click', openAdd);
$('#adminBtn').addEventListener('click', openAdmin);
$('#closeBtn').addEventListener('click', closeOverlay);
$('#doneBtn').addEventListener('click', closeOverlay);
$('#refreshBtn').addEventListener('click', startQr);
$('#dashLogout').addEventListener('click', logout);
loginForm.addEventListener('submit', submitLogin);

loginUser.addEventListener('input', hideLoginError);
loginPass.addEventListener('input', hideLoginError);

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

/* ── 弹层 ── */

function openSheet() {
	clearTimeout(closeTimer);
	overlay.hidden = false;
	document.body.style.overflow = 'hidden';
	requestAnimationFrame(() => overlay.classList.add('is-open'));
}

function closeOverlay() {
	// 让仍在进行中的二维码请求 / 轮询失效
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

function hidePanels() {
	qrView.hidden = true;
	successView.hidden = true;
	loginView.hidden = true;
	dashboardView.hidden = true;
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
	openSheet();
	sheet.classList.add('is-admin');
	sheet.classList.remove('is-success');
	setSheet('后台管理', '使用酷狗 ID 或管理员账号登录。');

	// 停掉可能还在跑的二维码轮询
	qr.seq++;
	qr.done = true;
	qr.key = null;
	stopTimers();

	hidePanels();
	showLogin();
	loginSubmit.disabled = true;
	loginSubmit.textContent = '检查中…';

	try {
		const res = await fetch('/api/auth/me');
		if (overlay.hidden) return;
		if (res.ok) {
			auth = await res.json();
			showDashboard();
		} else {
			showLogin();
		}
	} catch {
		if (!overlay.hidden) showLogin();
	}
}

function showLogin() {
	hidePanels();
	loginView.hidden = false;
	loginError.hidden = true;
	loginSubmit.disabled = false;
	loginSubmit.textContent = '登录';
	if (!loginUser.value && addedUserid) loginUser.value = addedUserid;
	loginPass.value = '';
}

function showDashboard() {
	hidePanels();
	dashboardView.hidden = false;

	if (auth?.role === 'admin') {
		const username = auth.admin?.username || 'admin';
		dashAvatar.textContent = username.slice(0, 1).toUpperCase();
		dashName.textContent = '管理员';
		dashMeta.textContent = `管理员账号 · ${username}`;
		dashNote.textContent = '全部酷狗账号的查看、签到与删除功能将在下一步接入。';
		setSheet('后台管理', '管理员已登录。');
	} else {
		const nickname = auth?.user?.nickname || '酷狗用户';
		dashAvatar.textContent = nickname.slice(0, 1).toUpperCase();
		dashName.textContent = nickname;
		dashMeta.textContent = `酷狗 ID · ${auth?.user?.userid || ''}`;
		dashNote.textContent = '签到、删除账号等功能将在下一步接入。';
		setSheet('后台管理', '账号已登录。');
	}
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
		if (overlay.hidden) return;

		if (!res.ok || !data.ok) {
			showLoginError(data.error || '登录失败');
			return;
		}

		auth = data;
		loginPass.value = '';
		showDashboard();
	} catch {
		if (!overlay.hidden) showLoginError('网络异常，请稍后重试');
	} finally {
		setLoginBusy(false);
	}
}

async function logout() {
	const username = auth?.role === 'admin' ? auth.admin?.username : auth?.user?.userid;
	dashLogout.disabled = true;
	try {
		await fetch('/api/auth/logout', { method: 'POST' });
	} catch {
		// 即使请求失败也回到登录界面
	}
	dashLogout.disabled = false;
	auth = null;
	showLogin();
	if (username) loginUser.value = username;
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

/* ── 二维码 ── */

async function startQr() {
	const seq = ++qr.seq;
	stopTimers();
	qr.done = false;
	qr.key = null;

	sheet.classList.remove('is-admin', 'is-success');
	setSheet('添加账号', '使用酷狗 App 扫码，账号即完成绑定。');
	hidePanels();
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
	hidePanels();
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
