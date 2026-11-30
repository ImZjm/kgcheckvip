// 酷狗音乐「金币任务中心」接口
//
// 与豪华 VIP 走同一个网关（/mstc/musicsymbol/v1），复用 svip.js 的 request()：
//   /task/submit      → 领取任务奖励（服务端不校验真实播放/广告行为）
//   /task/signon      → 金币签到（连续 7 天：100/120/150/200/250/300/450）
//   /lottery/info     → 抽奖次数
//   /lottery/exchange → 用「看广告」换抽奖次数（way=ad）
//   /task/info        → 单个任务进度（宝箱冷却、餐补时段、已领次数）
//   /user/info        → 金币余额
//   /gift/detail      → 礼品兑换条件
//   /gift/excharge    → 兑换豪华 VIP
//
// 实测要点：
//   - /task/submit 必须带「完整 body」：taskid/show_coins/show_miles/user_label/
//     is_vip/extra/framework/appver/ticket；只传 taskid 会返回 50054 校验未通过。
//   - 餐补（1108）需要额外传 meal_id（早餐 1 / 午餐 2 / 晚餐 3 / 宵夜 4）。
//   - ticket = md5(userid + taskid + 秒级时间 + t6us8yan^mEtWj7P)。
//   - 服务端不校验真实行为，但会按任务上限返回 50003 / 11005，据此停手即可。
import { cryptoMd5 } from './crypto.js';
import { request, TICKET_SALT } from './svip.js';

/** 领奖：POST /task/submit */
export function coinSubmit(user, device, taskid, opts = {}) {
  const ts = Math.floor(Date.now() / 1000);
  const body = {
    taskid: Number(taskid),
    show_coins: Math.floor(opts.showCoins || 0),
    show_miles: 0,
    user_label: opts.userLabel || {},
    is_vip: 0,
    extra: opts.extra || {},
    framework: 'hp',
    appver: 1069,
    ticket: cryptoMd5(`${user.userid || ''}${taskid}${ts}${TICKET_SALT}`),
  };
  if (opts.mealId != null) body.meal_id = Number(opts.mealId);
  return request(user, device, '/task/submit', {
    ts,
    params: { source: '5', clienttime: String(ts) },
    body,
  });
}

/** 金币签到：POST /task/signon（code 为北京日期 yyyyMMdd） */
export function coinSignon(user, device, code) {
  const ts = Math.floor(Date.now() / 1000);
  return request(user, device, '/task/signon', {
    ts,
    params: { source: '5', clienttime: String(ts) },
    body: { code: String(code) },
  });
}

/** 抽奖次数：GET /lottery/info */
export function coinLotteryInfo(user, device) {
  return request(user, device, '/lottery/info', { params: { source: '5' } });
}

/** 看广告换 1 次抽奖：POST /lottery/exchange */
export function coinLotteryExchange(user, device) {
  return request(user, device, '/lottery/exchange', {
    params: { source: '5' },
    body: { way: 'ad' },
  });
}

/** 单个任务进度：GET /task/info?taskid=xxx&source=5 */
export function coinTaskInfo(user, device, taskid) {
  return request(user, device, '/task/info', {
    params: { taskid: String(taskid), source: '5' },
  });
}

/** 金币余额：GET /user/info */
export function coinUserInfo(user, device) {
  return request(user, device, '/user/info');
}

/** 礼品详情：GET /gift/detail?gift_id=xxx */
export function coinGiftDetail(user, device, giftId) {
  return request(user, device, '/gift/detail', { params: { gift_id: String(giftId) } });
}

/** 兑换礼品：POST /gift/excharge */
export function coinExcharge(user, device, { giftId, coins, taskid = 2238 }) {
  return request(user, device, '/gift/excharge', {
    params: { source: '71', appver: '1070' },
    body: {
      gift_id: Number(giftId),
      coins: Math.floor(coins) || 0,
      ad_claim: 1,
      taskid: Number(taskid),
    },
  });
}

/* ─────────────── 响应解析 ─────────────── */

function errcodeOf(body) {
  return Number(body?.errcode || body?.error_code || 0);
}

/** 解析 /task/submit */
export function parseCoinSubmit(body) {
  const code = errcodeOf(body);
  const awards = body?.data?.awards || {};
  return {
    ok: body?.status === 1 && !code,
    errcode: code,
    error: body?.error || '',
    coins: Math.floor(Number(awards.coins || 0)) || 0,
    done: Number(body?.data?.state?.done_count ?? 0),
    max: Number(body?.data?.state?.max_done_count ?? 0),
  };
}

/** 解析 /task/signon */
export function parseCoinSignon(body) {
  const code = errcodeOf(body);
  return {
    ok: body?.status === 1 && !code,
    errcode: code,
    error: body?.error || '',
    coins: Math.floor(Number(body?.data?.awards?.coins || 0)) || 0,
  };
}

/** 解析 /user/info */
export function parseCoinAccount(body) {
  const account = body?.data?.account || {};
  return {
    ok: body?.status === 1 && !errcodeOf(body),
    balance: Math.floor(Number(account.balance_coins || 0)) || 0,
    total: Math.floor(Number(account.total_coins || 0)) || 0,
    cash: Number(account.cash || 0) || 0,
  };
}

/** 解析 /task/info 的 state / profile */
export function parseCoinTaskInfo(body) {
  const d = body?.data || {};
  return {
    ok: body?.status === 1 && !errcodeOf(body),
    errcode: errcodeOf(body),
    error: body?.error || '',
    state: d.state || {},
    profile: d.profile || {},
  };
}

/** 解析 /gift/detail 的兑换条件 */
export function parseCoinGift(body) {
  const d = body?.data || {};
  return {
    ok: body?.status === 1 && !errcodeOf(body),
    errcode: errcodeOf(body),
    error: body?.error || '',
    coins: Math.floor(Number(d.coins || 0)) || 0,
    name: String(d.name || ''),
    canExchange: d.can_excharge !== false,
    weekExceeded: d.week_limit_exceeded === true,
    monthExceeded: d.month_limit_exceeded === true,
    intervalExceeded: d.exchange_interval_exceeded === true,
    dayLimit: Number(d.day_user_limit || 0),
    dayUsed: Number(d.user_day_exchange_c || 0),
  };
}

/** 解析 /gift/excharge（61016 = 次数/周期限制） */
export function parseCoinExchange(body) {
  const code = errcodeOf(body);
  return {
    ok: body?.status === 1 && !code,
    errcode: code,
    error: body?.error || '',
    limited: code === 61016,
    orderNo: String(body?.data?.order_no || ''),
  };
}
