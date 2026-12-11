/**
 * 夢幻星辰禮贈選品：訂單收單後台（Google Apps Script）
 *
 * 用法：
 *   1. 開一個新的 Google 試算表 →「擴充功能」→「Apps Script」
 *   2. 把這整個檔案貼進 Code.gs（取代原本內容）→ 儲存
 *   3.「部署」→「新增部署作業」→ 類型選「網頁應用程式」
 *        執行身分：我 ／ 誰可以存取：所有人 → 部署 → 授權
 *   4. 複製「網頁應用程式網址」（.../exec 結尾），貼到 index.html 的 GAS_WEB_APP_URL
 *
 * 之後改了這個程式，要「部署」→「管理部署作業」→ 編輯（鉛筆）→ 版本選「新版本」→ 部署，
 * 網址不變，網站才會用到新程式。
 */

// ===== 設定 =====

// 商品價格以這裡為準（不相信網頁傳來的價格，避免被改價）。改價時，index.html 的 PRODUCTS 也要一起改。
const PRODUCTS = {
  'SM-CUP-001':  { name: '火球公主優雅骨瓷咖啡杯', price: 880 },
  'SM-CUP-002':  { name: '星光三劍客星辰陶瓷杯', price: 790 },
  'SM-MAG-001':  { name: '行星守護主題立體磁鐵組', price: 450 },
  'SM-GIFT-001': { name: '幻之銀水晶香氛擴香禮盒', price: 1380 },
  'SM-DISH-001': { name: '雙貓星月陶瓷點心盤', price: 520 },
  'SM-LTD-001':  { name: '新月權杖黃銅書籤禮盒', price: 490 },
};

const FREE_SHIPPING_THRESHOLD = 1200;
const SHIPPING_FEE = { '7-11店到店': 60, '全家店到店': 60, '宅配': 100 };

// 有新訂單時寄 Email 通知試算表擁有者（你自己）。不想收信改成 false。
const NOTIFY_OWNER = true;

const ORDER_SHEET = '訂單';
const ITEM_SHEET = '訂單明細';
const ORDER_HEADERS = ['訂單編號', '建立時間', '狀態', '收件人', '手機', 'Email', '配送方式', '地址／門市',
  '金流通道', '發票載具／統編', '商品摘要', '商品小計', '運費', '應付總額'];
const ITEM_HEADERS = ['訂單編號', 'SKU', '品名', '單價', '數量', '小計'];

// ===== 收單 =====

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const data = JSON.parse(e.postData.contents);
    if (data.action !== 'CREATE_ORDER') throw new Error('不支援的動作');
    const order = buildOrder_(data);
    saveOrder_(order);
    if (NOTIFY_OWNER) notifyOwner_(order);
    return json_({ status: 'success', orderId: order.id, total: order.total });
  } catch (err) {
    return json_({ status: 'error', message: err.message });
  } finally {
    lock.releaseLock();
  }
}

// 直接用瀏覽器打開網址時顯示，方便確認有部署成功
function doGet() {
  return json_({ status: 'ok', message: '訂單後台運作中' });
}

function buildOrder_(d) {
  const required = { customerName: '收件人姓名', phone: '手機號碼', email: '電子信箱', address: '收件地址或門市' };
  Object.keys(required).forEach(k => {
    if (!String(d[k] || '').trim()) throw new Error('缺少' + required[k]);
  });
  if (!SHIPPING_FEE.hasOwnProperty(d.deliveryMethod)) throw new Error('配送方式不正確');
  if (!Array.isArray(d.items) || d.items.length === 0) throw new Error('購物車是空的');

  const items = d.items.map(i => {
    const p = PRODUCTS[i.sku];
    if (!p) throw new Error('找不到商品：' + i.sku);
    const qty = Math.floor(Number(i.qty));
    if (!(qty >= 1 && qty <= 99)) throw new Error('數量不正確：' + p.name);
    return { sku: i.sku, name: p.name, price: p.price, qty: qty, amount: p.price * qty };
  });

  const subtotal = items.reduce((s, i) => s + i.amount, 0);
  const shipping = subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FEE[d.deliveryMethod];
  const now = new Date();

  return {
    id: newOrderId_(now),
    createdAt: now,
    customerName: clean_(d.customerName),
    phone: clean_(d.phone),
    email: clean_(d.email),
    deliveryMethod: d.deliveryMethod,
    address: clean_(d.address),
    gateway: clean_(d.gateway),
    invoice: clean_(d.invoice),
    items: items,
    subtotal: subtotal,
    shipping: shipping,
    total: subtotal + shipping,
  };
}

function saveOrder_(o) {
  const orders = sheet_(ORDER_SHEET, ORDER_HEADERS);
  const itemSheet = sheet_(ITEM_SHEET, ITEM_HEADERS);
  const summary = o.items.map(i => i.name + ' ×' + i.qty).join('、');
  // 手機、統編前面加 '，不然開頭的 0 會被試算表吃掉
  orders.appendRow([o.id, o.createdAt, '待付款', o.customerName, asText_(o.phone), o.email, o.deliveryMethod,
    o.address, o.gateway, asText_(o.invoice), summary, o.subtotal, o.shipping, o.total]);
  o.items.forEach(i => itemSheet.appendRow([o.id, i.sku, i.name, i.price, i.qty, i.amount]));
}

function notifyOwner_(o) {
  const owner = Session.getEffectiveUser().getEmail();
  if (!owner) return;
  const lines = o.items.map(i => '・' + i.name + ' ×' + i.qty + '　NT$' + i.amount);
  const body = [
    '訂單編號：' + o.id,
    '收件人：' + o.customerName + '　' + o.phone,
    'Email：' + o.email,
    '配送：' + o.deliveryMethod + '　' + o.address,
    '',
    lines.join('\n'),
    '',
    '小計 NT$' + o.subtotal + '　運費 NT$' + o.shipping + '　總額 NT$' + o.total,
    '',
    '試算表：' + SpreadsheetApp.getActiveSpreadsheet().getUrl(),
  ].join('\n');
  MailApp.sendEmail(owner, '【新訂單】' + o.id + '　NT$' + o.total, body);
}

// ===== 小工具 =====

// 訂單編號：SM + 日期 + 當天流水號，例如 SM20261212-003
function newOrderId_(now) {
  const day = Utilities.formatDate(now, 'Asia/Taipei', 'yyyyMMdd');
  const props = PropertiesService.getScriptProperties();
  const key = 'seq_' + day;
  const seq = Number(props.getProperty(key) || 0) + 1;
  props.setProperty(key, String(seq));
  return 'SM' + day + '-' + String(seq).padStart(3, '0');
}

function sheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }
  return sh;
}

// 去掉前後空白、限制長度；開頭是 = + - @ 的話加上 '，避免被試算表當成公式執行
function clean_(v) {
  let s = String(v == null ? '' : v).trim().slice(0, 200);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function asText_(s) {
  return s && s[0] !== "'" ? "'" + s : s;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// 第一次可以在編輯器選這個函式按「執行」，完成授權並建立兩個分頁
function setup() {
  sheet_(ORDER_SHEET, ORDER_HEADERS);
  sheet_(ITEM_SHEET, ITEM_HEADERS);
}
