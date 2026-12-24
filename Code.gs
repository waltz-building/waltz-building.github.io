/**
 * 社區維修與文件網站 — 後端
 *
 * 這支程式住在一份 Google 試算表裡。資料全部存在同一份試算表的各個分頁，
 * 檔案存在同一個帳號的雲端硬碟。網站就算壞了，打開試算表和資料夾還是看得到全部內容。
 *
 * 第一次使用：重新整理試算表 → 上方選單「社區網站」→「初始設定」，再做「設定 Google 登入」。
 * 主委都進不去時：同一個選單 →「指定主委」。
 *
 * 委員用自己的 Google 帳號登入，網站不保存任何密碼，這個檔案可以公開。
 * 住戶通行碼（有設定才有）和登入狀態存在「指令碼屬性」。
 */

var APP_TZ = 'Asia/Taipei';
var STAGES = ['通報', '規格', '詢價', '核定', '施工', '驗收', '結案'];
var MAX_FILE_MB = 10;      // 文件
var MAX_IMAGE_MB = 2;      // 照片（網頁會先壓縮，正常只有 0.3 MB 左右）
var PUBLIC_DAILY = 30;     // 住戶回報每天最多幾件，擋惡意灌爆
var SESSION_DAYS = 90;      // 總幹事登入一次可以用幾天
var ADMIN_SESSION_DAYS = 30; // 主委權限大，登入效期短一點
var MAX_SESSIONS = 6;       // 同一個人最多幾個裝置同時登入，超過就把最舊的登出
var ANON_PER_MIN = 150;     // 沒登入的連線每分鐘最多幾次，擋有人灌爆後台
var MAX_BODY = 16 * 1024 * 1024;

/* 看資料不用登入：住戶和一般委員看到的一樣。要登入的只有兩種人：
   總幹事可以新增與修改；主委再加上核定、刪除、成員與設定。
   畫面上的按鈕只是方便，真正的把關在這裡。 */
var ROLES = {
  admin:  { label: '主委',         perms: ['read', 'comment', 'edit', 'approve', 'admin'] },
  member: { label: '委員、總幹事', perms: ['read', 'comment', 'edit'] }   // 委員和總幹事同一級：都能新增、修改
};

/*
 * 資料表定義。每欄：[代號, 試算表標題, 型別, 旗標]
 * 型別：s 短文字、l 長文字、n 數字、d 日期、b 是否、u 網址
 * 旗標：p = 住戶看得到（沒標的一律只有登入者看得到）；x = 只能由流程寫入，不能直接編輯
 */
var TABLES = {
  cases: { sheet: '維修案件', perm: 'edit', cols: [
    ['id', '系統編號', 's', 'px'], ['no', '案號', 's', 'px'], ['title', '標題', 's', 'p'],
    ['trade', '類別', 's', 'p'], ['place', '位置', 's', 'p'], ['equip', '設備', 's', 'p'],
    ['urgency', '急迫程度', 's', 'p'], ['stage', '階段', 's', 'px'], ['hold', '暫緩或取消', 's', 'px'],
    ['vis', '住戶可見', 'b', 'p'], ['reportDate', '通報日', 'd', 'p'], ['reporter', '通報人', 's', ''], ['src', '來源', 's', 'x'],
    ['desc', '問題描述', 'l', 'p'],
    ['goal', '要修到什麼程度', 'l', 'p'], ['scope', '範圍與數量', 'l', 'p'], ['spec', '規格型號', 'l', 'p'],
    ['cond', '施工條件', 'l', 'p'], ['wantWarranty', '保固要求', 's', 'p'], ['accept', '驗收標準', 'l', 'p'],
    ['histChecked', '已查舊紀錄', 'b', 'p'], ['histNote', '舊紀錄查詢結果', 'l', 'p'],
    ['chosen', '選定報價', 's', 'p'], ['reason', '選定理由', 'l', 'p'],
    ['approvedBy', '核定人', 's', 'px'], ['approvedAt', '核定日', 'd', 'px'],
    ['approvedAmount', '核定金額', 'n', 'px'], ['basis', '核定依據', 's', 'px'],
    ['exception', '例外說明', 'l', 'px'], ['skipped', '跳過的階段', 's', 'px'],
    ['vendorId', '施作廠商', 's', 'p'], ['workDate', '施工日', 'd', 'p'], ['doneDate', '完工日', 'd', 'p'],
    ['actual', '實付金額', 'n', 'p'], ['overrun', '與核定金額不同的原因', 'l', 'p'],
    ['result', '驗收結果', 'l', 'p'], ['noWarranty', '無保固', 'b', 'p'], ['warrantyEnd', '保固到期日', 'd', 'p'],
    ['payDate', '付款日', 'd', 'p'], ['note', '內部備註', 'l', '']
  ] },
  quotes: { sheet: '報價', perm: 'edit', cols: [
    ['id', '系統編號', 's', 'px'], ['caseId', '案件', 's', 'p'], ['kind', '種類', 's', 'p'],
    ['vendorId', '廠商編號', 's', 'p'], ['vendor', '廠商或賣場', 's', 'p'], ['amount', '金額', 'n', 'p'],
    ['tax', '稅', 's', 'p'], ['fit', '符合規格', 's', 'p'], ['includes', '包含內容', 'l', 'p'],
    ['warranty', '保固', 's', 'p'], ['days', '工期', 's', 'p'], ['date', '報價日', 'd', 'p'],
    ['link', '網址', 'u', 'p'], ['note', '備註', 'l', '']
  ] },
  docs: { sheet: '文件', perm: 'edit', cols: [
    ['id', '系統編號', 's', 'px'], ['type', '種類', 's', 'p'], ['ym', '年月', 's', 'p'],
    ['title', '標題', 's', 'p'], ['date', '日期', 'd', 'p'], ['summary', '重點', 'l', 'p'],
    ['decisions', '決議事項', 'l', 'p'], ['link', '網址', 'u', 'p'], ['vis', '住戶可見', 'b', 'p']
  ] },
  rules: { sheet: '長期規則', perm: 'edit', cols: [
    ['id', '系統編號', 's', 'px'], ['cat', '分類', 's', 'p'], ['title', '規則', 'l', 'p'], ['detail', '說明', 'l', 'p'],
    ['src', '出處', 's', 'p'], ['docId', '來源文件', 's', 'p'], ['ended', '已停用', 'b', 'p'], ['vis', '住戶可見', 'b', 'p']
  ] },
  vendors: { sheet: '廠商', perm: 'edit', cols: [
    ['id', '系統編號', 's', 'px'], ['name', '名稱', 's', 'p'], ['trade', '類別', 's', 'p'],
    ['stop', '不再合作', 'b', 'p'], ['note', '內部評語', 'l', '']
  ] },
  contracts: { sheet: '合約', perm: 'edit', cols: [
    ['id', '系統編號', 's', 'px'], ['name', '合約名稱', 's', 'p'], ['trade', '類別', 's', 'p'],
    ['vendorId', '廠商編號', 's', 'p'], ['start', '開始日', 'd', 'p'], ['end', '到期日', 'd', 'p'],
    ['amount', '金額', 'n', 'p'], ['per', '計價方式', 's', 'p'], ['scope', '服務內容', 'l', 'p'],
    ['vis', '住戶可見', 'b', 'p'], ['note', '內部備註', 'l', '']
  ] },
  handover: { sheet: '交接清單', perm: 'edit', cols: [
    ['id', '系統編號', 's', 'x'], ['term', '屆期', 's', ''], ['grp', '分類', 's', ''],
    ['item', '項目', 's', ''], ['detail', '說明', 'l', ''], ['owner', '負責人', 's', ''],
    ['done', '完成', 'b', ''], ['doneBy', '完成者', 's', 'x'], ['doneAt', '完成日', 'd', 'x'],
    ['note', '備註', 'l', '']
  ] },
  tasks: { sheet: '待辦', perm: 'edit', cols: [
    ['id', '系統編號', 's', 'x'], ['no', '編號', 'n', 'x'], ['title', '標題', 's', ''], ['desc', '說明', 'l', ''],
    ['state', '狀態', 's', 'x'], ['by', '建立者', 's', 'x'], ['at', '建立時間', 's', 'x'],
    ['doneBy', '完工者', 's', 'x'], ['doneAt', '完工時間', 's', 'x'], ['doneNote', '完工備註', 'l', 'x'],
    ['repeatId', '重複設定', 's', 'x'], ['src', '來源文件', 's', 'x']
  ] },
  repeats: { sheet: '重複設定', perm: 'edit', cols: [
    ['id', '系統編號', 's', 'x'], ['title', '標題', 's', ''], ['desc', '說明', 'l', ''],
    ['freq', '頻率', 's', ''], ['param', '參數', 's', ''], ['next', '下次出現', 'd', 'x'],
    ['last', '上次產生', 'd', 'x'], ['paused', '停用', 'b', '']
  ] },
  ledger: { sheet: '收支', perm: 'edit', cols: [
    ['id', '系統編號', 's', 'x'], ['ym', '月份', 's', ''], ['grp', '大項', 's', ''], ['item', '項目', 's', ''],
    ['amount', '金額', 'n', ''], ['got', '已收', 'n', ''], ['due', '未收', 'n', ''],
    ['vendorId', '廠商編號', 's', 'x'], ['vendor', '廠商', 's', ''], ['date', '日期', 'd', ''], ['note', '備註', 'l', ''],
    ['by', '登記者', 's', 'x'], ['at', '登記時間', 's', 'x']
  ] },
  // 智生活入帳報表的每一筆繳費。只存戶別和金額，不存姓名；網站只對外提供合計，不提供逐戶資料。
  fees: { sheet: '管理費入帳', perm: null, cols: [
    ['id', '系統編號', 's', 'x'], ['period', '期別', 's', ''], ['unit', '戶別', 's', ''], ['paid', '繳費金額', 'n', ''],
    ['fee', '代收手續費', 'n', ''], ['net', '入帳金額', 'n', ''], ['payDate', '繳費日期', 'd', ''], ['inDate', '入帳日', 'd', ''],
    ['way', '繳費方式', 's', ''], ['sid', '銷帳編號', 's', ''], ['rid', '收據單號', 's', ''],
    ['src', '來源', 's', ''], ['note', '備註', 's', ''],
    ['by', '匯入者', 's', 'x'], ['at', '匯入時間', 's', 'x']
  ] },
  feefix: { sheet: '管理費期別', perm: null, cols: [
    ['id', '系統編號', 's', 'x'], ['period', '期別', 's', ''], ['due', '應收金額', 'n', ''], ['units', '應繳戶數', 'n', ''],
    ['done', '已全部收齊', 'b', ''], ['note', '備註', 's', ''], ['by', '登記者', 's', 'x'], ['at', '登記時間', 's', 'x']
  ] },
  comments: { sheet: '意見', perm: null, cols: [
    ['id', '系統編號', 's', 'x'], ['caseId', '案件', 's', ''], ['byId', '成員編號', 's', 'x'],
    ['by', '誰', 's', 'x'], ['stance', '立場', 's', ''], ['text', '內容', 'l', ''], ['at', '時間', 's', 'x']
  ] },
  files: { sheet: '檔案', perm: null, cols: [
    ['id', '系統編號', 's', 'px'], ['ref', '屬於', 's', 'px'], ['refId', '對象編號', 's', 'px'],
    ['kind', '用途', 's', 'px'], ['name', '檔名', 's', 'px'], ['mime', '格式', 's', 'px'],
    ['drive', '雲端硬碟編號', 's', 'px'], ['pub', '已公開', 'b', 'px'],
    ['by', '上傳者', 's', 'x'], ['at', '時間', 's', 'x']
  ] },
  members: { sheet: '成員', perm: null, cols: [
    ['id', '系統編號', 's', 'x'], ['name', '姓名', 's', ''], ['title', '職稱', 's', ''],
    ['email', 'Google 帳號', 's', ''], ['sub', 'Google 編號', 's', 'x'], ['pending', '待核准', 'b', 'x'],
    ['role', '權限', 's', ''], ['term', '屆期', 's', ''], ['active', '啟用', 'b', ''],
    ['lastLogin', '最後登入', 's', 'x']
  ] },
  logs: { sheet: '操作紀錄', perm: null, cols: [
    ['id', '系統編號', 's', 'x'], ['at', '時間', 's', 'x'], ['who', '誰', 's', 'x'],
    ['act', '動作', 's', 'x'], ['ref', '對象種類', 's', 'x'], ['refId', '對象編號', 's', 'x'],
    ['title', '對象', 's', 'x'], ['text', '內容', 'l', 'x']
  ] }
};
/* 每張表共用的管理欄位 */
var COMMON = [['rev', '版本', 'n', 'x'], ['deleted', '刪除日', 's', 'x']];

var REQUIRED = { cases: 'title', docs: 'title', rules: 'title', vendors: 'name', contracts: 'name', quotes: 'vendor',
                 handover: 'item', tasks: 'title', repeats: 'title', ledger: 'item' };

var DEFAULT_SETTINGS = {
  siteName: '圓舞曲大樓',
  siteUrl: '',
  term: '',
  boardUrl: 'https://linkaihsueh.github.io/task-board/',
  boardApi: 'https://script.google.com/macros/s/AKfycbwcVvhO2TWvPG8QYAA6bbokk9nh4a6josC_gZAFKaYug66ZAYfdbnvIdacuBeYAuERD/exec',
  remindDays: 90,
  /* 詢價門檻，由小到大。upto 空白代表沒有上限。approve：none 不用核定、chair 主委核定、committee 要委員會決議、owners 要區權會決議或授權 */
  /* 依本大樓規約〈財務收支程序〉第二條：5,000 元以內授權主委先行動支、事後報委員會追認；
     未達 10 萬元由管理委員會議決；10 萬元以上要區分所有權人會議授權。幾家報價規約沒有規定，主委指定 1／3／3 家，每一級都要上網比價。 */
  tiers: [
    { upto: 5000,  quotes: 1, online: true, approve: 'chair' },
    { upto: 99999, quotes: 3, online: true, approve: 'committee' },
    { upto: '',    quotes: 3, online: true, approve: 'owners' }
  ]
};

var HANDOVER_TEMPLATE = [
  ['帳號與網站', '社區共用 Google 帳號：改密碼、換兩步驟驗證手機', '試算表、雲端硬碟、網站後端都在這個帳號裡，這一項最重要。改完請下一任當場登入一次確認。'],
  ['帳號與網站', 'GitHub 帳號：改密碼、換驗證方式', '網站畫面放在這裡。帳號信箱應為社區共用信箱。'],
  ['帳號與網站', '本網站：新增下一屆成員，停用卸任成員', '到「管理」頁操作。先確認新的主委能登入，再停用舊的。'],
  ['帳號與網站', '本網站：更換住戶通行碼（有開啟才需要）', ''],
  ['帳號與網站', 'LINE 社群與群組：移交管理員', ''],
  ['財務', '銀行印鑑變更', '各家銀行要求到場的人不同，先逐家打電話確認人員與文件。'],
  ['財務', '公共基金餘額、存摺、定存單點交', '雙方簽名並記下點交日的餘額。'],
  ['財務', '會計憑證、會計帳簿、財務報表點交', ''],
  ['財務', '零用金點交', ''],
  ['法定與文件', '管委會印鑑移交', ''],
  ['法定與文件', '主任委員變更報備', '向區公所或主管機關確認所需文件。'],
  ['法定與文件', '規約、區權會與委員會會議紀錄', '確認「文件」頁已齊全，紙本放在哪裡也要寫下來。'],
  ['法定與文件', '使用執照、竣工圖說、管線圖說', '寫下存放位置。'],
  ['合約', '現行合約逐份點交', '對照「廠商」頁的合約清單，特別說明半年內到期的。'],
  ['合約', '消防、電梯、公共安全申報與保險的到期日', ''],
  ['進行中的事', '未結案的維修逐案說明', '用本頁的「交接報告」一起看。'],
  ['進行中的事', '未完成的待辦逐項說明', ''],
  ['進行中的事', '進行中的爭議、欠費或法律程序', '細節不要寫在這裡，寫「另行口頭說明」即可。'],
  ['實體物品', '鑰匙、門禁卡、遙控器點交', ''],
  ['實體物品', '機房與監視設備的操作方式', '密碼不要寫在這裡。']
];

/* ================= 入口 ================= */

function doGet() { return json_({ ok: true, hint: '後端正常運作中，請從網站開啟。' }); }

function doPost(e) {
  resetMemo_();
  try {
    var body = e && e.postData ? String(e.postData.contents || '') : '';
    if (!body || body.length > MAX_BODY) throw new Error('資料太大或格式不對');
    var q = JSON.parse(body);
    if (!q || typeof q !== 'object' || typeof q.action !== 'string') throw new Error('不認得的動作');
    var me = whoIs_(q.token);
    if (!me && !anonOk_()) return json_({ ok: false, busy: true, error: '現在同時使用的人太多，請一分鐘後再試' });

    if (q.action === 'load') return json_(loadCached_(me, q.rc));
    if (q.action === 'glogin') return json_(glogin_(q));
    if (q.action === 'report') return json_(publicReport_(q));
    if (q.action === 'logout') { if (me) prop_('s_' + sha_(q.token), null); return json_({ ok: true }); }
    if (q.action === 'logoutAll') { if (me) { endSessions_(me.id); log_(me, '登出所有裝置', 'members', me, ''); } return json_({ ok: true }); }
    if (q.action === 'file') return json_(readFile_(q, me));
    if (q.action === 'history') {
      if (!me && !(q.ref === 'tasks' && rcOk_(q.rc))) return json_({ ok: false, needLogin: true, error: '請先登入' });
      return json_({ ok: true, logs: strip_(table_('logs').rows.filter(function (l) { return l.ref === q.ref && l.refId === q.id; }), 'logs', true) });
    }
    if (me && q.action === 'load' && prop_('MAINT') !== today_()) lock_(generateDue_);

    var w = Object.prototype.hasOwnProperty.call(WRITES, q.action) ? WRITES[q.action] : null;
    if (!w) throw new Error('不認得的動作');
    if (!me) return json_({ ok: false, needLogin: true, error: '請先登入' });
    need_(me, w.perm);
    var res = lock_(function () { return w.fn(q, me) || {}; });
    if (w.raw) { res.ok = true; return json_(res); }
    // 網頁說它只要「有變的部分」時，只回這次改到的資料；刪除、還原、設定這類牽涉很廣的才整份重給
    var out = q.part && !FULL_AFTER[q.action] && !DIRTY_.settings && !DIRTY_.props ? part_(me) : load_(me, q.rc);
    if (res.id) out.id = res.id;
    if (res.msg) out.msg = res.msg;
    return json_(out);
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    flush_();
  }
}
var FULL_AFTER = { trash: 1, restore: 1, settings: 1, importData: 1, newTerm: 1, member: 1, reject: 1 };

var WRITES = {
  save:       { perm: 'edit',    fn: function (q, me) { return save_(q, me); } },
  trash:      { perm: 'admin',   fn: function (q, me) { return trash_(q, me); } },
  restore:    { perm: 'admin',   fn: function (q, me) { return restore_(q, me); } },
  advance:    { perm: 'edit',    fn: function (q, me) { return advance_(q, me); } },
  approve:    { perm: 'approve', fn: function (q, me) { return approve_(q, me); } },
  back:       { perm: 'edit',    fn: function (q, me) { return back_(q, me); } },
  jump:       { perm: 'edit',    fn: function (q, me) { return jump_(q, me); } },
  hold:       { perm: 'edit',    fn: function (q, me) { return hold_(q, me); } },
  urgent:     { perm: 'edit',    fn: function (q, me) { return urgent_(q, me); } },
  comment:    { perm: 'comment', fn: function (q, me) { return comment_(q, me); } },
  ledgerAdd:  { perm: 'edit',    fn: function (q, me) { return ledgerAdd_(q, me); } },
  feeImport:  { perm: 'edit',    fn: function (q, me) { return feeImport_(q, me); } },
  feeUnpaid:  { perm: 'edit',    raw: true, fn: function (q) { return feeUnpaid_(q); } },
  feeManual:  { perm: 'edit',    fn: function (q, me) { return feeManual_(q, me); } },
  feeManualDel: { perm: 'admin', fn: function (q, me) { return feeManualDel_(q, me); } },
  feeFix:     { perm: 'edit',    fn: function (q, me) { return feeFix_(q, me); } },
  taskDone:   { perm: 'edit',    fn: function (q, me) { return taskDone_(q, me); } },
  taskReopen: { perm: 'edit',    fn: function (q, me) { return taskReopen_(q, me); } },
  taskNote:   { perm: 'comment', fn: function (q, me) { return taskNote_(q, me); } },
  tasksAdd:   { perm: 'edit',    fn: function (q, me) { return tasksAdd_(q, me); } },
  upload:     { perm: 'edit',    fn: function (q, me) { return upload_(q, me); } },
  delFile:    { perm: 'admin',   fn: function (q, me) { return delFile_(q, me); } },
  tick:       { perm: 'edit',    fn: function (q, me) { return tick_(q, me); } },
  newTerm:    { perm: 'admin',   fn: function (q, me) { return newTerm_(q, me); } },
  member:     { perm: 'admin',   fn: function (q, me) { return member_(q, me); } },
  reject:     { perm: 'admin',   fn: function (q, me) { return reject_(q, me); } },
  settings:   { perm: 'admin',   fn: function (q, me) { return settings_(q, me); } },
  importData: { perm: 'admin',   fn: function (q, me) { return import_(q, me); } },
  exportData: { perm: 'admin',   raw: true, fn: function (q, me) {
    log_(me, '匯出全部資料', 'settings', null, '');
    notify_('有人匯出全部資料', me.name + '（' + me.email + '）剛剛在網站的「管理」匯出了全部資料。\n如果不是您或您知道的人做的，請立刻到「管理」把這個帳號停用。');
    return { data: export_() };
  } }
};

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function can_(me, p) { return !!me && !!ROLES[me.role] && ROLES[me.role].perms.indexOf(p) >= 0; }
function need_(me, p) {
  if (can_(me, p)) return;
  throw new Error(p === 'approve' || p === 'admin' ? '這個動作只有主委可以做' : '請先登入');
}
function lock_(fn) {
  var l = LockService.getScriptLock();
  l.waitLock(25000);
  try { return fn(); } finally { l.releaseLock(); }
}

/* ================= 小工具 ================= */

function now_() { return Utilities.formatDate(new Date(), APP_TZ, 'yyyy-MM-dd HH:mm'); }
function today_() { return now_().slice(0, 10); }
function newId_(p) { return p + new Date().getTime().toString(36) + Math.random().toString(36).slice(2, 7); }
function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
function sha_(s) {
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8));
}
function clip_(s, n) { s = String(s == null ? '' : s).trim(); return s.slice(0, n); }

/** 使用者打的字一律當文字存，避免「=1+1」變公式、「8/18」變日期。 */
function txt_(s) { s = String(s == null ? '' : s); return s ? "'" + s : ''; }

function clean_(v, type, label) {
  if (type === 'b') return v === true || v === 'true' || v === '是';
  if (type === 'n') {
    if (v === '' || v == null) return '';
    var n = Number(String(v).replace(/[,，\s$]/g, ''));
    if (!isFinite(n) || n < 0) throw new Error(label + '要填數字');
    return n;
  }
  if (type === 'd') {
    v = clip_(v, 10);
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(label + '的日期格式不對');
    return v;
  }
  if (type === 'u') {
    v = clip_(v, 1000);
    if (v && !/^https?:\/\//i.test(v)) throw new Error(label + '要以 http 開頭');
    return v;
  }
  return clip_(v, type === 'l' ? 8000 : 200);
}

/* ================= 試算表存取 ================= */

var MEMO_ = {}, PROPS_ = null, DIRTY_ = {}, NEWLOGS_ = [];
var CACHE_OFF = false;       // 測試或除錯時可以關掉快取
var CACHE_SECONDS = 300;     // 整頁資料的快取時間。直接在試算表改資料，最慢這麼久後網站才會跟上
function resetMemo_() { MEMO_ = {}; PROPS_ = null; DIRTY_ = {}; NEWLOGS_ = []; }

/* ---------- 快取：算好的整頁資料先放著，沒有人改就不必每次重讀十幾張工作表 ---------- */
var CHUNK_ = 30000;
function cput_(k, s, ttl) {
  try {
    var c = CacheService.getScriptCache(), n = Math.ceil(s.length / CHUNK_) || 1, m = {};
    for (var i = 0; i < n; i++) m[k + '_' + i] = s.substr(i * CHUNK_, CHUNK_);
    m[k] = String(n);
    c.putAll(m, ttl);
  } catch (e) { /* 放不進去就當作沒有快取 */ }
}
function cget_(k) {
  try {
    var c = CacheService.getScriptCache(), n = Number(c.get(k)), keys = [], s = '';
    if (!n) return null;
    for (var i = 0; i < n; i++) keys.push(k + '_' + i);
    var m = c.getAll(keys);
    for (i = 0; i < n; i++) { if (m[keys[i]] == null) return null; s += m[keys[i]]; }
    return s;
  } catch (e) { return null; }
}
function cdel_(keys) { try { CacheService.getScriptCache().removeAll(keys); } catch (e) { /* 忽略 */ } }
/** 這次連線有改到資料，就把快取清掉，下一個人拿到的一定是新的。 */
function flush_() {
  var d = Object.keys(DIRTY_);
  if (!d.length) return;
  cdel_(['L_pub', 'L_mem', 'L_adm']);
  if (DIRTY_.fees || DIRTY_.feefix) cdel_(['fee_' + today_().slice(0, 7)]);
  if (DIRTY_.members) cdel_(table_('members').rows.map(function (r) { return 'W_' + r.id; }));
}

function props_() {
  if (!PROPS_) PROPS_ = PropertiesService.getScriptProperties().getProperties();
  return PROPS_;
}
function prop_(k, v) {
  var p = PropertiesService.getScriptProperties();
  if (v === undefined) return props_()[k] || '';
  props_();
  if (v === null) { p.deleteProperty(k); delete PROPS_[k]; }
  else { p.setProperty(k, String(v)); PROPS_[k] = String(v); }
  if (k === 'RESIDENT_CODE' || k === 'GOOGLE_CLIENT_ID') DIRTY_.props = 1;
}

function colsOf_(t) { return TABLES[t].cols.concat(COMMON); }

/** 補上缺少的標題欄，回傳完整的標題列。 */
function fixHead_(sh, head, cols) {
  var missing = cols.filter(function (c) { return head.indexOf(c[1]) < 0; }).map(function (c) { return c[1]; });
  if (missing.length) {
    head = head.concat(missing);
    if (sh.getMaxColumns() < head.length) sh.insertColumnsAfter(sh.getMaxColumns(), head.length - sh.getMaxColumns());
    sh.getRange(1, 1, 1, head.length).setValues([head]);
    sh.setFrozenRows(1);
  }
  return head;
}
function trimHead_(row) {
  var head = (row || []).map(String);
  while (head.length && head[head.length - 1] === '') head.pop();
  return head;
}
/** 讀整張表。用標題列對欄位，所以有人在試算表裡搬動欄位、加自己的欄位都不會壞。整張表一次讀回來。 */
function table_(t) {
  if (MEMO_[t]) return MEMO_[t];
  var ss = SpreadsheetApp.getActive(), def = TABLES[t], cols = colsOf_(t);
  var sh = ss.getSheetByName(def.sheet) || ss.insertSheet(def.sheet);
  var all = sh.getDataRange().getValues(), head = fixHead_(sh, trimHead_(all[0]), cols);
  var at = {}, rows = [];
  cols.forEach(function (c) { at[c[0]] = head.indexOf(c[1]); });
  if (all.length > 1) {
    var tz = ss.getSpreadsheetTimeZone() || APP_TZ;
    for (var i = 1; i < all.length; i++) {
      var raw = all[i], o = { _row: i + 1, _raw: raw };
      cols.forEach(function (c) { o[c[0]] = cell_(raw[at[c[0]]], c[2], tz); });
      if (o.id) rows.push(o);
    }
  }
  return (MEMO_[t] = { sh: sh, head: head, at: at, rows: rows, cols: cols });
}
/** 只要在最後加一列時（寫操作紀錄），不必把整張表讀回來，讀標題列就夠了。 */
function headOnly_(t) {
  if (MEMO_[t]) return MEMO_[t];
  if (MEMO_[t + '#h']) return MEMO_[t + '#h'];
  var ss = SpreadsheetApp.getActive(), def = TABLES[t], cols = colsOf_(t);
  var sh = ss.getSheetByName(def.sheet) || ss.insertSheet(def.sheet);
  var head = fixHead_(sh, trimHead_(sh.getRange(1, 1, 1, sh.getMaxColumns()).getValues()[0]), cols), at = {};
  cols.forEach(function (c) { at[c[0]] = head.indexOf(c[1]); });
  return (MEMO_[t + '#h'] = { sh: sh, head: head, at: at, rows: [], cols: cols });
}
function cell_(v, type, tz) {
  if (type === 'b') return v === true || v === '是' || v === 'TRUE';
  if (type === 'n') return v === '' || v == null || isNaN(Number(v)) ? '' : Number(v);
  if (v instanceof Date) return Utilities.formatDate(v, tz, type === 'd' ? 'yyyy-MM-dd' : 'yyyy-MM-dd HH:mm');
  return String(v == null ? '' : v);
}
function write_(t, o) {
  var add = !o._row, T = add && t === 'logs' ? headOnly_(t) : table_(t), raw = (o._raw || T.head.map(function () { return ''; })).slice();
  DIRTY_[t] = 1;
  if (t === 'files' && (o.ref === 'cases' || o.ref === 'quotes')) DIRTY_.cases = 1;   // 案件缺不缺照片會跟著變
  while (raw.length < T.head.length) raw.push('');
  // 沒動到的自訂欄位原樣保留
  T.cols.forEach(function (c) {
    var v = o[c[0]];
    raw[T.at[c[0]]] = c[2] === 'b' ? (v ? '是' : '') : c[2] === 'n' ? (v === '' || v == null ? '' : Number(v)) : txt_(v);
  });
  if (o._row) T.sh.getRange(o._row, 1, 1, raw.length).setValues([raw]);
  else if (t === 'logs') { T.sh.appendRow(raw); NEWLOGS_.push(o); T.rows.push(o); }   // 操作紀錄只會新增，不必回頭查列號
  else { T.sh.appendRow(raw); o._row = T.sh.getLastRow(); T.rows.push(o); }
  o._raw = raw;
}
function insert_(t, o) {
  T_fill_(t, o);
  if (!o.id) o.id = newId_(t.charAt(0));
  o.rev = 1;
  write_(t, o);
  return o;
}
/** 一次寫很多列（匯入管理費入帳用）。一列一列寫太慢，會超過 Google 的執行時間。 */
function insertMany_(t, list) {
  if (!list.length) return;
  DIRTY_[t] = 1;
  var T = table_(t), raws = list.map(function (o) {
    T_fill_(t, o);
    if (!o.id) o.id = newId_(t.charAt(0));
    o.rev = 1;
    var raw = T.head.map(function () { return ''; });
    T.cols.forEach(function (c) {
      var v = o[c[0]];
      raw[T.at[c[0]]] = c[2] === 'b' ? (v ? '是' : '') : c[2] === 'n' ? (v === '' || v == null ? '' : Number(v)) : txt_(v);
    });
    o._raw = raw;
    return raw;
  });
  var last = T.sh.getLastRow(), need = last + raws.length - T.sh.getMaxRows();
  if (need > 0) T.sh.insertRowsAfter(T.sh.getMaxRows(), need);
  T.sh.getRange(last + 1, 1, raws.length, T.head.length).setValues(raws);
  list.forEach(function (o, i) { o._row = last + 1 + i; T.rows.push(o); });
}
function T_fill_(t, o) {
  colsOf_(t).forEach(function (c) { if (o[c[0]] === undefined) o[c[0]] = c[2] === 'b' ? false : ''; });
}
function update_(t, o) { o.rev = (Number(o.rev) || 0) + 1; write_(t, o); }
function find_(t, id, what) {
  var hit = table_(t).rows.filter(function (r) { return r.id === String(id); })[0];
  if (!hit) throw new Error('找不到這筆' + (what || TABLES[t].sheet) + '，可能已經被刪除');
  return hit;
}
function live_(t) { return table_(t).rows.filter(function (r) { return !r.deleted; }); }
function log_(me, act, ref, o, text) {
  insert_('logs', { at: now_(), who: me ? me.name : '系統', act: act, ref: ref, refId: o ? o.id : '',
    title: o ? (o.title || o.name || o.item || o.vendor || '') : '', text: clip_(text, 4000) });
}
/** 寄信通知主委（用社區帳號寄出，每天免費 100 封）。寄不出去不影響原本的動作。 */
function notify_(subject, body) {
  try {
    var to = admins_().map(function (a) { return a.email; }).filter(validEmail_).slice(0, 5), s = getSettings_();
    if (!to.length || MailApp.getRemainingDailyQuota() < to.length) return;
    MailApp.sendEmail(to.join(','), '［' + s.siteName + '］' + subject, body + (s.siteUrl ? '\n\n' + s.siteUrl : ''));
  } catch (e) { /* 沒有寄信權限或額度用完 */ }
}

/* ================= 設定 ================= */

function getSettings_() {
  if (MEMO_.settings) return MEMO_.settings;
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName('設定'), s = {};
  for (var k in DEFAULT_SETTINGS) s[k] = DEFAULT_SETTINGS[k];
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) {
      var key = String(r[0]);
      if (!(key in DEFAULT_SETTINGS)) return;
      if (key === 'tiers') { try { s.tiers = JSON.parse(r[1]); } catch (e) { /* 壞掉就用預設 */ } }
      else if (key === 'remindDays') s.remindDays = Number(r[1]) || DEFAULT_SETTINGS.remindDays;
      else s[key] = String(r[1]);
    });
  }
  return (MEMO_.settings = s);
}
function putSettings_(s) {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName('設定') || ss.insertSheet('設定');
  var out = [['設定', '內容']];
  for (var k in DEFAULT_SETTINGS) out.push([k, k === 'tiers' ? txt_(JSON.stringify(s.tiers)) : txt_(s[k])]);
  sh.getRange(1, 1, out.length, 2).setValues(out);
  MEMO_.settings = null; DIRTY_.settings = 1;
}
function settings_(q, me) {
  var s = getSettings_(), d = q.data || {}, before = JSON.stringify(s.tiers), changed = [];
  ['siteName', 'siteUrl', 'term', 'boardUrl', 'boardApi'].forEach(function (k) {
    if (!(k in d)) return;
    var v = clean_(d[k], /Url$|Api$/.test(k) ? 'u' : 's', '網址');
    if (v !== s[k]) { changed.push(k + '：' + s[k] + ' → ' + v); s[k] = v; }
  });
  if (!s.siteName) throw new Error('網站名稱不能空白');
  if ('remindDays' in d) s.remindDays = Math.min(365, Math.max(7, Number(d.remindDays) || 90));
  if (d.tiers) {
    var prev = 0;
    s.tiers = d.tiers.slice(0, 6).map(function (t, i, all) {
      var up = i === all.length - 1 ? '' : clean_(t.upto, 'n', '門檻金額');
      if (up !== '' && up <= prev) throw new Error('門檻金額要由小到大');
      if (up === '' && i < all.length - 1) throw new Error('只有最後一級可以沒有上限');
      prev = up;
      if (['none', 'chair', 'committee', 'owners'].indexOf(t.approve) < 0) throw new Error('核定層級不正確');
      return { upto: up, quotes: Math.min(5, Math.max(1, Number(t.quotes) || 1)), online: !!t.online, approve: t.approve };
    });
    if (JSON.stringify(s.tiers) !== before) changed.push('詢價門檻已修改（原本：' + before + '）');
  }
  putSettings_(s);
  if ('residentCode' in d) {
    var rc = clip_(d.residentCode, 40);
    if (rc !== prop_('RESIDENT_CODE')) { prop_('RESIDENT_CODE', rc || null); changed.push(rc ? '更換住戶通行碼' : '取消住戶通行碼'); notify_('設定變更：' + (rc ? '更換住戶通行碼' : '取消住戶通行碼'), me.name + ' 剛剛在網站的「管理」→「設定」' + (rc ? '換了一組住戶通行碼。' : '取消了住戶通行碼，現在不用通行碼就看得到。')); }
  }
  if (changed.length) log_(me, '修改設定', 'settings', null, changed.join('\n'));
}

/* ================= 登入 ================= */

function whoIs_(token) {
  if (!token) return null;
  var raw = prop_('s_' + sha_(token));
  if (!raw) return null;
  var s = JSON.parse(raw);
  if (s.e < new Date().getTime()) { prop_('s_' + sha_(token), null); return null; }
  // 登入者是誰也放快取，開網頁時就不必為了查名單去開試算表。名單一有變動就清掉。
  var ck = 'W_' + s.u, cs = CACHE_OFF ? null : cget_(ck), m = null;
  if (cs) { try { m = JSON.parse(cs); } catch (e) { m = null; } }
  if (m) return m.active && ROLES[m.role] ? m : null;
  m = live_('members').filter(function (r) { return r.id === s.u && r.active; })[0];
  if (!m || !ROLES[m.role]) return null;
  if (!CACHE_OFF) cput_(ck, JSON.stringify({ id: m.id, name: m.name, title: m.title, email: m.email, role: m.role, active: m.active, term: m.term }), CACHE_SECONDS);
  return m;
}
function startSession_(m) {
  var all = props_(), t = new Date().getTime();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('s_') === 0 && JSON.parse(all[k]).e < t) prop_(k, null);
  });
  // 同一個人的登入太多，就把最舊的登出
  var mine = Object.keys(props_()).filter(function (k) { return k.indexOf('s_') === 0; })
    .map(function (k) { return { k: k, s: JSON.parse(props_()[k]) }; }).filter(function (x) { return x.s.u === m.id; })
    .sort(function (a, b) { return a.s.e - b.s.e; });
  while (mine.length >= MAX_SESSIONS) prop_(mine.shift().k, null);
  var token = sha_(Utilities.getUuid() + Utilities.getUuid()) + sha_(Utilities.getUuid() + t);
  prop_('s_' + sha_(token), JSON.stringify({ u: m.id, e: t + (m.role === 'admin' ? ADMIN_SESSION_DAYS : SESSION_DAYS) * 864e5 }));
  return token;
}
function endSessions_(uid) {
  var all = props_();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('s_') === 0 && JSON.parse(all[k]).u === uid) prop_(k, null);
  });
}
/** 十分鐘內錯太多次就先擋住，避免有人一直猜。 */
function throttle_(key, limit, fn) {
  var c = CacheService.getScriptCache(), k = 'f_' + sha_(key).slice(0, 20), n = Number(c.get(k) || 0);
  if (n >= limit) { alarm_(key, '十分鐘內錯了 ' + limit + ' 次以上'); throw new Error('錯太多次了，請 10 分鐘後再試'); }
  var ok = fn();
  if (!ok) { c.put(k, String(n + 1), 600); Utilities.sleep(800); }
  return ok;
}
/** 沒登入的連線，每分鐘有上限。超過就先不處理（已登入的委員不受影響），免得有人灌爆後台、把每天的免費額度用光。 */
function anonOk_() {
  try {
    var c = CacheService.getScriptCache(), k = 'an_' + Math.floor(new Date().getTime() / 60000), n = Number(c.get(k) || 0);
    if (n >= ANON_PER_MIN) { alarm_('flood', '沒登入的連線一分鐘超過 ' + ANON_PER_MIN + ' 次'); return false; }
    c.put(k, String(n + 1), 120);
  } catch (e) { /* 快取服務出問題時不擋人 */ }
  return true;
}
/** 發現可疑狀況：記進操作紀錄，寄信給主委。同一種狀況六小時只通知一次。 */
var ALARMS = { resident: '有人一直在猜住戶通行碼', glogin: '有人一直用假的憑證嘗試登入', flood: '有人大量連線到網站後台' };
function alarm_(kind, detail) {
  try {
    var c = CacheService.getScriptCache(), k = 'al_' + kind;
    if (c.get(k)) return;
    c.put(k, '1', 21600);
    var what = ALARMS[kind] || kind;
    lock_(function () { insert_('logs', { at: now_(), who: '系統', act: '安全警示', ref: 'settings', refId: '', title: what, text: detail }); });
    notify_('安全警示：' + what, what + '（' + detail + '）。\n\n系統已經自動擋下，資料沒有外洩。通常不需要處理；如果一直發生，可以到「管理」→「設定」換一組住戶通行碼。');
  } catch (e) { /* 警示失敗不影響原本的動作 */ }
}
/** 先在本機看一眼憑證內容：不是發給本網站的、過期的，直接拒絕，不必去問 Google（省額度，也不佔用猜錯次數）。 */
function jwtLooksOk_(cred, cid) {
  var p;
  try {
    var s = cred.split('.')[1];
    while (s.length % 4) s += '=';
    p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(s)).getDataAsString());
  } catch (e) { return true; }   // 讀不出來就交給 Google 判斷，不在這裡誤擋
  return !!p && p.aud === cid && Number(p.exp) * 1000 > new Date().getTime();
}
/**
 * 委員用自己的 Google 帳號登入，網站不保存任何密碼。
 * 網頁拿到 Google 簽發的憑證後交給這裡，由 Google 的 tokeninfo 服務驗證真偽，
 * 再確認這張憑證是發給本網站的（aud）、還沒過期。
 */
function verifyGoogle_(cred) {
  var cid = prop_('GOOGLE_CLIENT_ID');
  if (!cid) throw new Error('還沒設定 Google 登入。請主委到試算表選單「社區網站」→「設定 Google 登入」');
  cred = String(cred || '');
  var t = {};
  if (cred.length < 4096 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(cred) && jwtLooksOk_(cred, cid)) {
    var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(cred), { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) t = JSON.parse(r.getContentText());
  }
  var good = t.aud === cid && (t.iss === 'accounts.google.com' || t.iss === 'https://accounts.google.com') &&
             Number(t.exp) * 1000 > new Date().getTime() && t.sub && t.email;
  if (!good) throw new Error('Google 登入失敗，請再試一次');
  var email = String(t.email).toLowerCase();
  return { sub: String(t.sub), email: email, name: clip_(t.name || email.split('@')[0], 40),
           // 只有 Gmail 或 Google Workspace 的信箱，Google 才保證這個信箱是本人的
           trusted: String(t.email_verified) === 'true' && (/@(gmail|googlemail)\.com$/.test(email) || !!t.hd) };
}
function glogin_(q) {
  var g, err;
  var ok = throttle_('glogin', 100, function () {
    try { g = verifyGoogle_(q.credential); return true; } catch (e) { err = e; return false; }
  });
  if (!ok) throw err;
  return lock_(function () {
    var all = live_('members');
    var m = all.filter(function (r) { return r.sub === g.sub; })[0] ||
            (g.trusted ? all.filter(function (r) { return !r.sub && r.email.toLowerCase() === g.email; })[0] : null);
    if (!m) {
      // 沒在名單上：送出申請，等主委核准
      if (all.filter(function (r) { return r.pending; }).length >= 30) throw new Error('目前申請的人太多，請直接聯絡主委');
      m = insert_('members', { name: g.name, email: g.email, sub: g.sub, role: 'member', pending: true, active: false,
                               term: getSettings_().term });
      log_(null, '申請加入', 'members', m, g.email);
      notify_('有人申請加入', g.name + '（' + g.email + '）申請使用委員功能。請到網站的「管理」核准或拒絕。');
    } else if (!m.sub) {
      m.sub = g.sub;
      if (!m.name || m.name === m.email) m.name = g.name;
      write_('members', m);
    }
    if (m.pending) return { ok: true, pending: true, name: m.name, email: m.email };
    if (!m.active) return { ok: false, error: '這個帳號已經停用，請聯絡主委' };
    return finishLogin_(m, q.rc);
  });
}
function finishLogin_(m, rc) {
  m.lastLogin = now_();
  write_('members', m);
  var token = startSession_(m), out = load_(m, rc);
  out.token = token;
  return out;
}
function admins_() { return live_('members').filter(function (m) { return m.active && m.role === 'admin'; }); }
function validEmail_(e) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); }
/** 主委新增成員（先填好對方的 Google 帳號）、核准申請、改權限、停用。 */
function member_(q, me) {
  var d = q.data || {}, name = clip_(d.name, 40), role = String(d.role), email = clip_(d.email, 120).toLowerCase();
  if (!name) throw new Error('請填姓名');
  if (!ROLES[role]) throw new Error('請選權限');
  var taken = function (id) {
    return live_('members').some(function (m) { return m.id !== id && m.email.toLowerCase() === email; });
  };
  if (!q.id) {
    if (!validEmail_(email)) throw new Error('請填對方的 Google 帳號（電子信箱）');
    if (taken('')) throw new Error('這個帳號已經在名單裡');
    var n = insert_('members', { name: name, title: clip_(d.title, 40), email: email, role: role, term: clip_(d.term, 40),
                                 active: true, pending: false });
    if (role === 'admin') notify_('權限變更：新增主委 ' + name, me.name + ' 把 ' + name + '（' + email + '）加進名單，並設成主委權限。\n如果不是您做的，請立刻到「管理」把不認識的帳號停用。');
    log_(me, '新增成員', 'members', n, ROLES[role].label + '　' + email);
    return { id: n.id };
  }
  var m = find_('members', q.id, '成員'), active = d.active !== false;
  if (m.role === 'admin' && m.active && (role !== 'admin' || !active)) {
    var others = admins_().filter(function (a) { return a.id !== m.id; });
    if (!others.length) throw new Error('這是唯一的主委帳號，請先把另一位設成主委');
    if (!others.some(function (a) { return a.lastLogin; })) {
      throw new Error('另一位主委還沒登入過。等對方登入成功後再改，避免沒有人進得去');
    }
  }
  var was = m.pending ? '申請中' : ROLES[m.role].label + (m.active ? '' : '（停用）');
  if (!m.sub && email && email !== m.email.toLowerCase()) {
    if (!validEmail_(email)) throw new Error('Google 帳號格式不對');
    if (taken(m.id)) throw new Error('這個帳號已經在名單裡');
    m.email = email;
  }
  m.name = name; m.title = clip_(d.title, 40); m.role = role; m.term = clip_(d.term, 40); m.active = active; m.pending = false;
  update_('members', m);
  if (!active || was.indexOf(ROLES[role].label) !== 0) endSessions_(m.id);   // 停用或換權限：把對方原本的登入全部登出，下次登入才是新權限
  if (role === 'admin' && active && was.indexOf(ROLES.admin.label) !== 0) {
    notify_('權限變更：' + m.name + ' 被設成主委', me.name + ' 把 ' + m.name + '（' + m.email + '）設成主委權限，可以刪除資料、調整權限。\n如果不是您做的，請立刻到「管理」把不認識的帳號停用。');
  }
  log_(me, was === '申請中' ? '核准成員' : active ? '修改成員' : '停用成員', 'members', m,
       was + ' → ' + ROLES[role].label + (active ? '' : '（停用）'));
}
function reject_(q, me) {
  var m = find_('members', q.id, '成員');
  if (!m.pending) throw new Error('只有申請中的可以拒絕，已經是成員的請改成停用');
  m.deleted = now_();
  update_('members', m);
  log_(me, '拒絕申請', 'members', m, m.email);
}

/* ================= 讀取 ================= */

function rcOk_(rc) {
  var saved = prop_('RESIDENT_CODE');
  if (!saved) return true;
  rc = clip_(rc, 40);
  if (!rc) return false;
  if (rc === saved) return true;
  return throttle_('resident', 30, function () { return false; });
}
/* 這三種資料沒有內部欄位，不用登入就能看全部 */
var OPEN_TABLES = { tasks: 1, repeats: 1, handover: 1, ledger: 1 };
function strip_(rows, t, member) {
  var cols = colsOf_(t).filter(function (c) { return member || OPEN_TABLES[t] ? c[0] !== 'deleted' : (c[3] || '').indexOf('p') >= 0; });
  return rows.map(function (r) {
    var o = {};
    cols.forEach(function (c) { o[c[0]] = r[c[0]]; });
    return o;
  });
}
function decided_(c) { return STAGES.indexOf(c.stage) >= 4 && !!c.approvedAt || c.stage === '結案'; }

function meOut_(me) { return { id: me.id, name: me.name, title: me.title, role: me.role, roleLabel: ROLES[me.role].label, perms: ROLES[me.role].perms }; }
/** 開網頁時讀整份資料。同一種身分（住戶、總幹事、主委）看到的內容一樣，所以算好一次就放快取，有人改資料才重算。 */
function loadCached_(me, rc) {
  var pass = !!me || rcOk_(rc);   // 通行碼只驗一次，猜錯的次數才不會被多算
  if (CACHE_OFF || !pass) return load_(me, rc, null, pass ? 1 : -1);
  var k = !me ? 'L_pub' : can_(me, 'admin') ? 'L_adm' : 'L_mem', s = cget_(k), out = null;
  if (s) { try { out = JSON.parse(s); } catch (e) { out = null; } }
  if (!out) {
    out = load_(me, rc, null, 1);
    var mine = out.me;
    delete out.me;
    cput_(k, JSON.stringify(out), CACHE_SECONDS);
    if (mine) out.me = mine;
    return out;
  }
  out.today = today_();
  if (me) out.me = meOut_(me);
  return out;
}
/** 寫入之後只回「這次改到的部分」，網頁自己併回去，不必整份重讀。 */
function part_(me) {
  var D = DIRTY_, only = {}, P = {};
  if (D.cases || D.quotes) only.cases = 1;
  ['quotes', 'files', 'docs', 'rules', 'contracts', 'vendors', 'tasks', 'repeats', 'handover', 'ledger', 'comments', 'members'].forEach(function (k) { if (D[k]) only[k] = 1; });
  if (D.fees || D.feefix) only.fee = 1;
  var full = load_(me, '', only);
  Object.keys(only).forEach(function (k) { if (k in full) P[k] = full[k]; });
  return { ok: true, part: P, logsAdd: strip_(NEWLOGS_, 'logs', true), today: full.today };
}
function feeStatCached_() {
  var k = 'fee_' + today_().slice(0, 7), fresh = CACHE_OFF || DIRTY_.fees || DIRTY_.feefix, s = fresh ? null : cget_(k), out = null;
  if (s) { try { out = JSON.parse(s); } catch (e) { out = null; } }
  if (!out) { out = feeStat_(); if (!CACHE_OFF) cput_(k, JSON.stringify(out), 1800); }
  return out;
}
/** only＝只要哪幾塊（寫入後用）；不給就是整份。沒有要的那幾塊，連工作表都不讀。 */
function load_(me, rc, only, known) {
  var s = getSettings_(), out = { ok: true, today: today_(), stages: STAGES };
  if (known ? known < 0 : (!me && !rcOk_(rc))) {
    return { ok: true, locked: true, settings: { siteName: s.siteName, googleClientId: prop_('GOOGLE_CLIENT_ID') }, badCode: !!clip_(rc, 40) };
  }
  var want = function (k) { return !only || only[k]; };
  out.settings = { siteName: s.siteName, siteUrl: s.siteUrl, googleClientId: prop_('GOOGLE_CLIENT_ID'), term: s.term, boardUrl: s.boardUrl, boardApi: s.boardApi,
                   tiers: s.tiers, remindDays: s.remindDays };
  var member = !!me, cases = [], okCase = {};
  if (want('cases') || want('quotes')) {
    cases = live_('cases').filter(function (c) { return member || (c.vis && c.hold !== '取消'); });
    cases.forEach(function (c) { okCase[c.id] = c; });
  }
  if (want('cases')) {
    out.cases = strip_(cases, 'cases', member);
    if (!member) out.cases.forEach(function (c) { if (!decided_(c)) { c.chosen = ''; c.reason = ''; c.vendorId = ''; } });
    // 不用登入也看得到：流程卡在哪。核定前的報價金額除外。
    out.cases.forEach(function (c) {
      c.gate = gate_(okCase[c.id]); c.tier = tierOf_(okCase[c.id]);
      if (!member && !decided_(okCase[c.id])) c.tier.amount = '';
    });
  }
  // 決標前，報價金額只有登入者看得到，避免廠商互相知道價錢
  if (want('quotes')) out.quotes = strip_(live_('quotes').filter(function (q) { return okCase[q.caseId] && (member || decided_(okCase[q.caseId])); }), 'quotes', member);
  if (want('docs')) out.docs = strip_(live_('docs').filter(function (d) { return member || d.vis; }), 'docs', member);
  if (want('rules')) out.rules = strip_(live_('rules').filter(function (d) { return member || d.vis; }), 'rules', member);
  if (want('contracts')) out.contracts = strip_(live_('contracts').filter(function (d) { return member || d.vis; }), 'contracts', member);
  if (want('vendors')) out.vendors = strip_(live_('vendors'), 'vendors', member);
  if (want('files')) out.files = strip_(live_('files').filter(function (f) { return member || filePublic_(f); }), 'files', member);
  if (want('tasks')) out.tasks = strip_(live_('tasks'), 'tasks', true);
  if (want('repeats')) {
    out.repeats = strip_(live_('repeats'), 'repeats', true);
    out.repeats.forEach(function (r) { r.label = ruleLabel_(parseRule_(r.freq, r.param)); });
  }
  if (want('handover')) out.handover = strip_(live_('handover'), 'handover', true);
  if (want('ledger')) out.ledger = strip_(live_('ledger'), 'ledger', true);
  if (want('fee')) out.fee = feeStatCached_();   // 管理費只給合計，逐戶資料不出試算表
  if (member) {
    out.me = meOut_(me);
    if (want('comments')) out.comments = strip_(live_('comments'), 'comments', true);
    if (want('logs')) out.logs = strip_(table_('logs').rows.slice(-400), 'logs', true);
    out.roles = ROLES;
  }
  if (can_(me, 'admin')) {
    if (want('members')) out.members = strip_(live_('members'), 'members', true);
    if (want('storage')) out.storage = storage_();
    out.settings.residentCode = prop_('RESIDENT_CODE');
    if (want('trash')) {
      out.trash = [];
      ['cases', 'quotes', 'docs', 'rules', 'vendors', 'contracts', 'handover', 'tasks', 'repeats', 'ledger'].forEach(function (t) {
        table_(t).rows.forEach(function (r) {
          if (r.deleted) out.trash.push({ table: t, id: r.id, title: r.title || r.name || r.vendor || r.item, deleted: r.deleted });
        });
      });
    }
  }
  return out;
}

/* ================= 一般編輯 ================= */

var LABEL_ = {};
function save_(q, me) {
  var t = String(q.table), def = Object.prototype.hasOwnProperty.call(TABLES, t) ? TABLES[t] : null;
  if (!def || !def.perm) throw new Error('不能直接修改這種資料');
  var d = q.data || {}, o = q.id ? find_(t, q.id) : {}, changes = [];
  if (q.id && o.deleted) throw new Error('這筆資料已經刪除');
  if (q.id && q.rev && Number(q.rev) !== Number(o.rev)) {
    throw new Error('剛剛有人改過這筆資料，請重新整理後再改一次，避免蓋掉對方的內容');
  }
  if (t === 'ledger' && q.id && String(o.note).indexOf(AUTO_NOTE) === 0) throw new Error('這一筆是自動帶入的，不能改。要重來，請主委刪除後到「記帳」重新確認');
  if (t === 'ledger' && !q.id && String(d.note || '').indexOf(AUTO_NOTE) === 0) d.note = '';
  if (t === 'cases' && q.id && o.approvedAt) {
    ['chosen', 'reason'].forEach(function (k) {
      if (k in d && d[k] !== o[k]) throw new Error('已經核定，要改選廠商請先退回詢價');
    });
  }
  if (t === 'quotes') {
    var c = find_('cases', q.id ? o.caseId : d.caseId, '案件');
    if (c.approvedAt) throw new Error('這件已經核定，報價不能再改。要改請先退回詢價');
    if (q.id) d.caseId = o.caseId;
    if (['廠商', '網路'].indexOf(q.id ? (d.kind || o.kind) : d.kind) < 0) throw new Error('報價種類不正確');
  }
  colsOf_(t).forEach(function (col) {
    var k = col[0];
    if (!(k in d) || (col[3] || '').indexOf('x') >= 0) return;
    var v = clean_(d[k], col[2], col[1]);
    if (q.id && v !== o[k]) changes.push(col[1] + '：' + brief_(o[k]) + ' → ' + brief_(v));
    o[k] = v;
  });
  if (!o[REQUIRED[t]]) throw new Error('「' + colLabel_(t, REQUIRED[t]) + '」不能空白');
  if (t === 'cases' && o.chosen) {
    var pick = find_('quotes', o.chosen, '報價');
    if (pick.caseId !== o.id || pick.kind !== '廠商' || pick.deleted) throw new Error('選定的報價不屬於這件');
    o.vendorId = pick.vendorId || o.vendorId;
  }
  if (t === 'docs' && o.ym && !/^\d{4}-\d{2}$/.test(o.ym)) throw new Error('年月格式不對');
  if (t === 'repeats') setRule_(o);
  if (t === 'ledger') { ledgerCheck_(o); ledgerVendor_(o, me); }

  if (q.id) {
    if (!changes.length) return { id: o.id };
    update_(t, o);
    log_(me, '修改', t === 'quotes' ? 'cases' : t, t === 'quotes' ? { id: o.caseId, title: '報價：' + o.vendor } : o, changes.join('\n'));
  } else {
    if (t === 'cases') {
      o.no = nextNo_(); o.stage = '通報'; o.reportDate = o.reportDate || today_();
      o.reporter = o.reporter || me.name; o.urgency = o.urgency || '一般';
    }
    if (t === 'ledger') { o.by = me.name; o.at = now_(); }
    if (t === 'tasks') { o.no = nextTaskNo_(); o.state = '待辦'; o.by = me.name; o.at = now_(); }
    insert_(t, o);
    log_(me, t === 'tasks' ? '建立' : '新增', t === 'quotes' ? 'cases' : t, t === 'quotes' ? { id: o.caseId, title: '報價：' + o.vendor } : o, '');
  }
  if (t === 'cases' || t === 'docs' || t === 'tasks' || t === 'ledger') syncFiles_(t, o.id);
  if (t === 'repeats') generateDue_();
  return { id: o.id };
}
function brief_(v) {
  if (v === true) return '是';
  if (v === false) return '否';
  v = String(v == null ? '' : v);
  return v === '' ? '（空白）' : v.length > 60 ? v.slice(0, 60) + '…' : v;
}
function colLabel_(t, k) { return colsOf_(t).filter(function (c) { return c[0] === k; })[0][1]; }

/** 案號：民國年-流水號，例如 115-012。刪除的號碼不回收。 */
function nextNo_(year) {
  var y = String(year || Number(today_().slice(0, 4)) - 1911), max = 0;
  table_('cases').rows.forEach(function (r) {
    var m = /^(\d+)-(\d+)$/.exec(r.no);
    if (m && m[1] === y) max = Math.max(max, Number(m[2]));
  });
  return y + '-' + ('00' + (max + 1)).slice(-3);
}

/** 只有主委可以刪除。刪除都只是做記號，隨時可以救回來。 */
function trash_(q, me) {
  var t = String(q.table);
  if (!TABLES[t] || !TABLES[t].perm) throw new Error('不能刪除這種資料');
  var o = find_(t, q.id);
  if (t === 'quotes') {
    var c = find_('cases', o.caseId, '案件');
    if (c.approvedAt) throw new Error('這件已經核定，報價不能刪除');
    if (c.chosen === o.id) { c.chosen = ''; c.vendorId = ''; update_('cases', c); }
  }
  o.deleted = now_();
  update_(t, o);
  if (t === 'cases' || t === 'docs' || t === 'tasks' || t === 'ledger') syncFiles_(t, o.id);
  log_(me, '刪除', t === 'quotes' ? 'cases' : t, t === 'quotes' ? { id: o.caseId, title: '報價：' + o.vendor } : o, '');
}
function restore_(q, me) {
  var t = String(q.table);
  if (!TABLES[t] || !TABLES[t].perm) throw new Error('不能還原這種資料');
  var o = find_(t, q.id);
  o.deleted = '';
  update_(t, o);
  if (t === 'cases' || t === 'docs' || t === 'tasks' || t === 'ledger') syncFiles_(t, o.id);
  log_(me, '還原', t, o, '');
}

/* ================= 維修流程 ================= */

function total_(q) {   // 一律換算成含稅再比
  if (!q || q.amount === '') return '';
  return q.tax === '未稅' ? Math.round(q.amount * 1.05) : q.amount;
}
function vendorQuotes_(c) {
  return live_('quotes').filter(function (q) { return q.caseId === c.id && q.kind === '廠商' && q.amount !== ''; });
}
function caseAmount_(c) {
  if (c.approvedAmount !== '') return c.approvedAmount;
  var qs = vendorQuotes_(c), pick = qs.filter(function (q) { return q.id === c.chosen; })[0];
  if (pick) return total_(pick);
  return qs.length ? Math.max.apply(null, qs.map(total_)) : '';
}
/** 依金額決定要幾家報價、誰核定。還沒有金額時先當成要主委核定的那一級。 */
function tierOf_(c) {
  var tiers = getSettings_().tiers, amt = caseAmount_(c), i = 0;
  if (amt === '') {
    while (i < tiers.length - 1 && tiers[i].approve === 'none') i++;
  } else {
    while (i < tiers.length - 1 && tiers[i].upto !== '' && amt > tiers[i].upto) i++;
  }
  return { i: i, amount: amt, upto: tiers[i].upto, quotes: tiers[i].quotes, online: tiers[i].online, approve: tiers[i].approve };
}
function hasFile_(c, kind) {
  return live_('files').some(function (f) { return f.ref === 'cases' && f.refId === c.id && f.kind === kind; });
}
/** 目前這一階段要做完哪些事才能往下走。must = 不能用例外說明跳過。 */
function gate_(c) {
  var g = [], add = function (t, ok, a, must) { g.push({ t: t, ok: !!ok, a: a, must: !!must }); };
  if (c.stage === '通報') {
    add('寫清楚狀況、類別和位置', c.desc && c.trade && c.place, 'editcase');
    add('附現況照片', hasFile_(c, 'before'), 'before');
  } else if (c.stage === '規格') {
    add('查過以前的維修紀錄和保固', c.histChecked, 'spec');
    add('寫出目標、範圍和驗收標準', c.goal && c.scope && c.accept, 'spec');
  } else if (c.stage === '詢價') {
    var t = tierOf_(c), n = vendorQuotes_(c).length;
    var pick = vendorQuotes_(c).filter(function (q) { return q.id === c.chosen; })[0];
    add('廠商報價 ' + n + '／' + t.quotes + ' 家', n >= t.quotes, 'quote');
    if (t.online) add('上網比過價（至少一筆）', live_('quotes').some(function (q) { return q.caseId === c.id && q.kind === '網路'; }), 'web', true);   // 必要：沒比價不能往下
    add('選出建議的廠商，寫明理由', pick && c.reason, 'pick', true);
    if (pick) add('建議的報價已確認符合規格', pick.fit === '符合', 'fit');
  } else if (c.stage === '核定') {
    add('等待核定', false, 'approve', true);
  } else if (c.stage === '施工') {
    add('排定施工日和廠商', c.workDate && c.vendorId, 'work');
  } else if (c.stage === '驗收') {
    add('附完工照片', hasFile_(c, 'after'), 'after');
    add('填驗收結果、實付金額和保固', c.doneDate && c.result && c.actual !== '' && (c.warrantyEnd || c.noWarranty), 'finish');
    if (c.actual !== '' && c.approvedAmount !== '' && c.actual > c.approvedAmount) {
      add('實付比核定多 ' + (c.actual - c.approvedAmount) + ' 元，寫明原因', c.overrun, 'finish', true);
    }
    if (!c.approvedAt) add('急件補核定（追認）', false, 'approve', true);
  }
  return g;
}
function getCase_(q) {
  var c = find_('cases', q.id, '案件');
  if (c.deleted) throw new Error('這件已經刪除');
  if (q.rev && Number(q.rev) !== Number(c.rev)) throw new Error('剛剛有人更新過這件，請重新整理後再操作');
  return c;
}
function addException_(c, me, text) {
  c.exception = (c.exception ? c.exception + '\n' : '') + '［' + c.stage + '］' + text + '（' + me.name + ' ' + today_() + '）';
}
function advance_(q, me) {
  var c = getCase_(q), i = STAGES.indexOf(c.stage), why = clip_(q.exception, 1000);
  if (c.hold) throw new Error('這件目前' + c.hold + '中，要先恢復');
  if (c.stage === '核定') throw new Error('這一步要由主委核定');
  if (c.stage === '結案') throw new Error('這件已經結案');
  var miss = gate_(c).filter(function (g) { return !g.ok; });
  var hard = miss.filter(function (g) { return g.must; });
  if (hard.length) throw new Error('還不能往下一步：' + hard.map(function (g) { return g.t; }).join('、'));
  if (miss.length && !why) throw new Error('還缺：' + miss.map(function (g) { return g.t; }).join('、'));
  var from = c.stage, text = '';
  if (miss.length) {
    addException_(c, me, '未完成「' + miss.map(function (g) { return g.t; }).join('、') + '」：' + why);
    text = '例外：' + why;
  }
  c.stage = STAGES[i + 1];
  if (from === '驗收' && !c.doneDate) c.doneDate = today_();
  if (from === '詢價') {
    var t = tierOf_(c);
    if (t.approve === 'none' && !miss.length && t.amount !== '') {
      setApproval_(c, me, '小額授權（' + t.upto + ' 元以內）', t.amount);
      text = '小額，免送核定';
    }
  }
  update_('cases', c);
  syncFiles_('cases', c.id);
  log_(me, from + ' → ' + c.stage, 'cases', c, text);
  if (c.stage === '核定') notify_('有維修等你核定', c.no + ' ' + c.title + '，' + tierOf_(c).amount + ' 元');
}
function setApproval_(c, me, basis, amt) {
  c.approvedBy = me.name; c.approvedAt = today_(); c.basis = basis; c.approvedAmount = amt;
  if (c.stage === '核定') c.stage = '施工';
}
function approve_(q, me) {
  var c = getCase_(q), basis = clip_(q.basis, 200), t = tierOf_(c), late = STAGES.indexOf(c.stage) >= 4;
  if (c.hold) throw new Error('這件目前' + c.hold + '中，要先恢復');
  if (c.approvedAt) throw new Error('這件已經核定過了');
  if (c.stage !== '核定' && !late) throw new Error('還沒走到核定這一步');
  if (!vendorQuotes_(c).some(function (x) { return x.id === c.chosen; })) throw new Error('還沒有選定報價');
  if (t.approve === 'committee' && !basis) throw new Error('這個金額要委員會決議，請填哪一次會議');
  if (t.approve === 'owners' && !basis) throw new Error('這個金額要區權會決議或規約授權，請填依據');
  setApproval_(c, me, basis || '主委核定', t.amount);
  update_('cases', c);
  log_(me, late ? '補核定（追認）' : '核定', 'cases', c, t.amount + ' 元；' + c.basis);
}
function back_(q, me) {
  var c = getCase_(q), to = STAGES.indexOf(q.to), note = clip_(q.note, 1000);
  if (to < 0 || to >= STAGES.indexOf(c.stage)) throw new Error('只能退回到前面的階段');
  if (!note) throw new Error('請寫退回的原因');
  if (c.stage === '核定' || c.approvedAt || c.stage === '結案') need_(me, 'approve');
  var from = c.stage;
  c.stage = STAGES[to];
  if (to < 4) { c.approvedBy = ''; c.approvedAt = ''; c.approvedAmount = ''; c.basis = ''; }
  c.skipped = String(c.skipped || '').split(',').filter(function (s) { return s && STAGES.indexOf(s) < to; }).join(',');
  update_('cases', c);
  log_(me, from + ' 退回 ' + c.stage, 'cases', c, note);
}
/**
 * 寫明原因後直接跳到後面的階段。被跳過的階段會記下來，進度條上不上色。
 * 還沒核定的案件要越過「核定」，只有主委可以，而且視為主委直接決定。
 */
function jump_(q, me) {
  var c = getCase_(q), from = STAGES.indexOf(c.stage), to = STAGES.indexOf(String(q.to)), note = clip_(q.note, 1000);
  if (c.hold) throw new Error('這件目前' + c.hold + '中，要先恢復');
  if (to <= from) throw new Error('只能跳到後面的階段，要往回請用「退回」');
  if (!note) throw new Error('請寫跳過的原因');
  var cross = from < 4 && to >= 4 && !c.approvedAt;
  if (cross && !can_(me, 'approve')) throw new Error('還沒核定的案件，只有主委可以跳到核定之後的階段');
  if (STAGES[to] === '核定' && !vendorQuotes_(c).some(function (x) { return x.id === c.chosen; })) {
    throw new Error('要送核定，得先選定一家報價');
  }
  var skipped = STAGES.slice(from + 1, to), all = (c.skipped ? c.skipped.split(',') : []).concat(skipped);
  c.skipped = all.filter(function (s, i) { return all.indexOf(s) === i; }).join(',');
  addException_(c, me, (skipped.length ? '跳過「' + skipped.join('、') + '」，' : '') + '直接到' + STAGES[to] + '：' + note);
  if (cross) { c.approvedAmount = tierOf_(c).amount; c.approvedBy = me.name; c.approvedAt = today_(); c.basis = '主委直接決定'; }
  var was = c.stage;
  c.stage = STAGES[to];
  if (c.stage === '結案' && !c.doneDate) c.doneDate = today_();
  update_('cases', c);
  syncFiles_('cases', c.id);
  log_(me, was + ' 跳到 ' + c.stage, 'cases', c, note);
}
function hold_(q, me) {
  var c = getCase_(q), v = String(q.value || ''), note = clip_(q.note, 1000);
  if (['', '暫緩', '取消'].indexOf(v) < 0) throw new Error('狀態不正確');
  if (c.stage === '結案') throw new Error('這件已經結案');
  if (v === '取消' && !note) throw new Error('請寫原因');   // 暫緩隨時可以按，原因可以不寫
  c.hold = v;
  update_('cases', c);
  syncFiles_('cases', c.id);
  log_(me, v || '恢復進行', 'cases', c, note);
}
/** 急件：先搶修，之後結案前一定要補報價和核定。 */
function urgent_(q, me) {
  var c = getCase_(q), note = clip_(q.note, 1000);
  if (c.urgency !== '緊急') throw new Error('只有急迫程度是「緊急」的案件能先搶修');
  if (STAGES.indexOf(c.stage) >= 4) throw new Error('這件已經在施工之後的階段');
  if (!note) throw new Error('請寫為什麼不能等');
  var from = c.stage;
  addException_(c, me, '緊急搶修：' + note);
  c.stage = '施工';
  update_('cases', c);
  log_(me, from + ' → 施工（緊急搶修）', 'cases', c, note);
}
function comment_(q, me) {
  var c = find_('cases', q.id, '案件'), text = clip_(q.text, 2000), st = String(q.stance || '意見');
  if (['同意', '有疑慮', '意見'].indexOf(st) < 0) throw new Error('立場不正確');
  if (!text && st !== '同意') throw new Error('請寫內容');
  insert_('comments', { caseId: c.id, byId: me.id, by: me.name, stance: st, text: text, at: now_() });
  log_(me, st === '意見' ? '留言' : '表示' + st, 'cases', c, text);
}

/* ================= 檔案 ================= */

var OK_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv', txt: 'text/plain' };
var FILE_KINDS = { ledger: ['receipt'], tasks: ['task'], cases: ['before', 'after', 'invoice'], quotes: ['quote'], docs: ['doc'], contracts: ['contract'] };

function folder_(path) {
  var key = 'd_' + sha_(path).slice(0, 16), saved = prop_(key);
  if (saved) { try { return DriveApp.getFolderById(saved); } catch (e) { /* 被刪了就重建 */ } }
  var cut = path.lastIndexOf('/'), f;
  f = cut < 0 ? DriveApp.createFolder(path) : folder_(path.slice(0, cut)).createFolder(path.slice(cut + 1));
  prop_(key, f.getId());
  return f;
}
/** 不用登入就能看的檔案：待辦的照片、公開案件的前後照片、公開的文件。報價單、合約、發票原檔要登入才看得到。 */
function filePublic_(f) {
  if (f.deleted) return false;
  if (f.ref === 'tasks' || f.ref === 'ledger') return table_(f.ref).rows.some(function (t) { return t.id === f.refId && !t.deleted; });
  if (f.ref === 'docs') return table_('docs').rows.some(function (d) { return d.id === f.refId && d.vis && !d.deleted; });
  if (f.ref === 'cases') {
    return (f.kind === 'before' || f.kind === 'after') &&
      table_('cases').rows.some(function (c) { return c.id === f.refId && c.vis && !c.deleted && c.hold !== '取消'; });
  }
  return false;
}
function syncFile_(f) {
  var want = filePublic_(f);
  if (want === f.pub) return;
  try {
    DriveApp.getFileById(f.drive).setSharing(want ? DriveApp.Access.ANYONE_WITH_LINK : DriveApp.Access.PRIVATE,
                                             DriveApp.Permission.VIEW);
    f.pub = want;
    write_('files', f);
  } catch (e) { log_(null, '檔案權限設定失敗', f.ref, { id: f.refId, title: f.name }, String(e.message || e)); }
}
function syncFiles_(ref, id) {
  table_('files').rows.forEach(function (f) { if (f.ref === ref && f.refId === id) syncFile_(f); });
}
/** 照片在網頁端就先縮小壓縮；這裡再擋一次，沒壓縮的大照片不收，免得免費空間被吃光。 */
function storeFile_(ref, o, kind, name, b64, by) {
  name = clip_(name, 120).replace(/[\\\/:*?"<>|\r\n]/g, '_');
  var ext = (/\.([a-z0-9]+)$/i.exec(name) || ['', ''])[1].toLowerCase();
  if (!OK_EXT[ext]) throw new Error('不支援這種檔案。可以上傳照片、PDF、Word、Excel');
  b64 = String(b64 || '');
  var img = /^image\//.test(OK_EXT[ext]);
  if (b64.length > (img ? MAX_IMAGE_MB : MAX_FILE_MB) * 1398102) {
    throw new Error(img ? '照片太大，沒有壓縮成功。請重新整理網頁後再上傳一次' : '檔案超過 ' + MAX_FILE_MB + ' MB');
  }
  if (!magicOk_(ext, b64)) throw new Error('檔案內容和副檔名不符，沒有收下。請確認是正常的照片或文件');
  var yr = (Number(today_().slice(0, 4)) - 1911) + '年', sub = { ledger: '收支', tasks: '待辦', cases: '維修', quotes: '維修', docs: o.type || '文件', contracts: '合約' }[ref];
  var tag = ref === 'ledger' ? o.ym + ' ' + o.item + ' ' : ref === 'tasks' ? '待辦' + o.no + ' ' : ref === 'cases' ? o.no + ' ' : ref === 'quotes' ? find_('cases', o.caseId, '案件').no + ' 報價 ' + o.vendor + ' '
          : ref === 'docs' ? (o.ym ? o.ym + ' ' : '') + o.type + ' ' : o.name + ' ';
  var kindName = { before: '施工前 ', after: '完工 ', invoice: '單據 ' }[kind] || '';
  if (ref === 'docs' && o.ym) yr = (Number(o.ym.slice(0, 4)) - 1911) + '年';
  var blob = Utilities.newBlob(Utilities.base64Decode(b64), OK_EXT[ext], (tag + kindName + name).replace(/[\\\/:*?"<>|]/g, '_'));
  var file = folder_(getSettings_().siteName + ' 網站檔案/' + yr + '/' + sub).createFile(blob);
  var f = insert_('files', { ref: ref, refId: o.id, kind: kind, name: name, mime: OK_EXT[ext], drive: file.getId(), pub: false, by: by, at: now_() });
  syncFile_(f);
  CacheService.getScriptCache().remove('storage');
  return f;
}
/** 看檔案開頭幾個位元組，確認真的是那種檔案（例如副檔名寫 jpg，內容就要是 JPEG）。 */
function magicOk_(ext, b64) {
  var h;
  try { h = hex_(Utilities.base64Decode(b64.slice(0, 24))); } catch (e) { return false; }
  var sig = { jpg: /^ffd8ff/, jpeg: /^ffd8ff/, png: /^89504e470d0a1a0a/, webp: /^52494646.{8}57454250/, pdf: /^25504446/,
              docx: /^504b0304/, xlsx: /^504b0304/, doc: /^d0cf11e0/, xls: /^d0cf11e0/ }[ext];
  return !sig || sig.test(h);
}
function upload_(q, me) {
  var ref = String(q.ref), kinds = FILE_KINDS[ref];
  if (!kinds || kinds.indexOf(q.kind) < 0) throw new Error('檔案種類不正確');
  var o = find_(ref, q.refId);
  var f = storeFile_(ref, o, q.kind, q.name, q.data, me.name);
  log_(me, '上傳檔案', ref === 'quotes' ? 'cases' : ref, ref === 'quotes' ? { id: o.caseId, title: '報價：' + o.vendor } : o, f.name);
  return { id: f.id };
}
/** 住戶不用登入就能回報。先進「通報」、不公開，等委員或總幹事確認後才受理。 */
function publicReport_(q) {
  if (q.website) return { ok: true, no: '' };           // 給廣告機器人填的陷阱欄位
  if (!rcOk_(q.rc)) return { ok: false, error: '請先輸入住戶通行碼' };
  var title = clip_(q.title, 60), place = clip_(q.place, 60), contact = clip_(q.contact, 60);
  if (!title || !place) throw new Error('請填「壞了什麼」和「在哪裡」');
  var photos = (q.photos || []).slice(0, 3);
  if (photos.some(function (p) { return String(p).length > MAX_IMAGE_MB * 1398102; })) throw new Error('照片太大，沒有壓縮成功。請重新整理網頁後再試一次');
  return lock_(function () {
    var key = 'pub_' + today_(), n = Number(prop_(key) || 0);
    if (n >= PUBLIC_DAILY) throw new Error('今天的回報已經很多了，請直接聯絡管理室');
    Object.keys(props_()).forEach(function (k) { if (k.indexOf('pub_') === 0 && k !== key) prop_(k, null); });
    prop_(key, n + 1);
    var c = insert_('cases', { no: nextNo_(), title: title, place: place, desc: clip_(q.desc, 1000), stage: '通報', urgency: '一般',
                               vis: false, reportDate: today_(), reporter: contact ? '住戶：' + contact : '住戶', src: '住戶' });
    photos.forEach(function (p, i) { storeFile_('cases', c, 'before', '住戶照片' + (i + 1) + '.jpg', p, '住戶'); });
    log_(null, '住戶回報', 'cases', c, '');
    notify_('住戶回報：' + title, '位置：' + place + (c.desc ? '\n狀況：' + c.desc : '') + '\n\n請到網站確認後受理。');
    return { ok: true, no: c.no };
  });
}
function storage_() {
  var c = CacheService.getScriptCache(), v = c.get('storage');
  if (!v) {
    try { v = JSON.stringify({ used: DriveApp.getStorageUsed(), limit: DriveApp.getStorageLimit() }); c.put('storage', v, 3600); }
    catch (e) { return null; }
  }
  return JSON.parse(v);
}
function delFile_(q, me) {
  var f = find_('files', q.id, '檔案');
  f.deleted = now_();
  write_('files', f);
  syncFile_(f);
  log_(me, '移除檔案', f.ref, { id: f.refId, title: f.name }, '原檔仍在雲端硬碟');
}
function readFile_(q, me) {
  var f = find_('files', q.id, '檔案');
  if (!me && !(filePublic_(f) && rcOk_(q.rc))) throw new Error('這個檔案只有委員會看得到');
  var b = DriveApp.getFileById(f.drive).getBlob();
  return { ok: true, name: f.name, mime: f.mime || b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
}

/* ================= 待辦（原本的群組待辦板） ================= */

function nextTaskNo_() {
  var max = 0;
  table_('tasks').rows.forEach(function (r) { max = Math.max(max, Number(r.no) || 0); });
  return max + 1;
}
function openTask_(q) {
  var t = find_('tasks', q.id, '待辦');
  if (t.deleted) throw new Error('這件待辦已經刪除');
  return t;
}
/** 會議記錄的分工清單一次轉成多件待辦。記下來源文件，同一份文件同一個標題只建一次，重按不會重複。 */
function tasksAdd_(q, me) {
  var doc = find_('docs', q.src, '文件'), have = {}, add = 0, skip = 0, no = nextTaskNo_(), at = now_();
  if (doc.deleted) throw new Error('這份文件已經刪除');
  var list = (q.rows || []).slice(0, 80).map(function (r) { return { title: clip_(r && r.title, 200), desc: clip_(r && r.desc, 8000) }; });
  if (!list.length) throw new Error('請至少勾選一項');
  if (list.some(function (o) { return !o.title; })) throw new Error('有一項沒有標題');
  table_('tasks').rows.forEach(function (r) { if (r.src === doc.id && !r.deleted) have[r.title] = 1; });
  list.forEach(function (o) {
    if (have[o.title]) { skip++; return; }
    have[o.title] = 1;
    insert_('tasks', { no: no++, title: o.title, desc: o.desc, state: '待辦', by: me.name, at: at, src: doc.id });
    add++;
  });
  log_(me, '會議分工轉待辦', 'docs', doc, add + ' 件' + (skip ? '，另外 ' + skip + ' 件之前建立過' : ''));
  return { msg: add ? '已建立 ' + add + ' 件待辦' + (skip ? '，另外 ' + skip + ' 件之前建立過' : '') : '這些待辦之前都建立過了' };
}
function taskDone_(q, me) {
  var t = openTask_(q);
  if (t.state === '完工') throw new Error('這件已經完工了');
  t.state = '完工'; t.doneBy = me.name; t.doneAt = now_(); t.doneNote = clip_(q.note, 2000);
  update_('tasks', t);
  log_(me, '完工', 'tasks', t, t.doneNote);
}
function taskReopen_(q, me) {
  var t = openTask_(q);
  if (t.state !== '完工') throw new Error('這件還沒完工');
  t.state = '待辦'; t.doneBy = ''; t.doneAt = ''; t.doneNote = '';
  update_('tasks', t);
  log_(me, '退回待辦', 'tasks', t, clip_(q.note, 1000));
}
function taskNote_(q, me) {
  var t = openTask_(q), text = clip_(q.text, 2000);
  if (!text) throw new Error('請寫內容');
  log_(me, '留言', 'tasks', t, text);
}
/** 到期的重複設定各產生一件待辦，並把下次日期往後推。每天清晨自動跑一次，當天第一次有委員打開網站時也會補跑。 */
function generateDue_() {
  var today = todayYmd_(), n = 0;
  live_('repeats').forEach(function (r) {
    var next = parseYmd_(r.next);
    if (r.paused || !next || cmpYmd_(next, today) > 0) return;
    var t = { title: r.title, desc: r.desc, repeatId: r.id, no: nextTaskNo_(), state: '待辦', by: '自動', at: now_() };
    insert_('tasks', t);
    log_(null, '自動建立', 'tasks', t, '來自重複設定：' + ruleLabel_(parseRule_(r.freq, r.param)));
    r.last = ymdStr_(today);
    r.next = ymdStr_(nextOccurrence_(parseRule_(r.freq, r.param), addDaysYmd_(today, 1)));
    update_('repeats', r);
    n++;
  });
  prop_('MAINT', today_());
  return n;
}
function dailyMaintain() { resetMemo_(); lock_(generateDue_); flush_(); }
function setRule_(o) {
  if (FREQS.indexOf(o.freq) < 0) throw new Error('請選多久一次');
  var rule = parseRule_(o.freq, o.param), from = todayYmd_();
  o.param = ruleParam_(rule);
  if (o.last === ymdStr_(from)) from = addDaysYmd_(from, 1);   // 今天已經產生過，就從明天算起
  o.next = ymdStr_(nextOccurrence_(rule, from));
}

/* ================= 收支（逐筆記帳，月報表由這些資料自動排出來） ================= */

var LEDGER_GROUPS = ['管理費收入', '其他收入', '固定定額支出', '固定非定額支出', '非固定支出', '銀行餘額'];
var AUTO_NOTE = '自動帶入，已確認';
/** 手續費回補：上個月被扣的代收手續費合計。金額由這裡算，前端送什麼數字都不採用。 */
function feeBack_(ym) {
  var prev = function (m, n) { var a = m.split('-'); return new Date(Date.UTC(+a[0], +a[1] - 1 - n, 1)).toISOString().slice(0, 7); };
  var pm = prev(ym, 1), lo = prev(ym, 12), C = {}, by = {};
  // 已經回補過的月份：之前各月管理費收入裡名稱有「手續費」的項目，名稱寫幾月就算那幾個月（沒寫月份、金額不是 0 的算前一個月）
  live_('ledger').forEach(function (l) {
    if (l.grp !== '管理費收入' || !/手續費/.test(l.item) || l.ym >= ym) return;
    var mm = /(\d{1,2}(?:\s*[、,.，．]\s*\d{1,2})*)\s*月/.exec(l.item);
    var K = mm ? mm[1].split(/[^\d]+/).map(Number) : (Number(l.amount) ? [+prev(l.ym, 1).slice(5)] : []);
    K.forEach(function (k) { for (var i = 0; i < 12; i++) { var m = prev(l.ym, i); if (+m.slice(5) === k) { C[m] = 1; break; } } });
  });
  feeStatCached_().months.forEach(function (s) { var f = Number(s.fee) || 0; if (f && s.m < ym && s.m >= lo && !C[s.m]) by[s.m] = (by[s.m] || 0) + f; });
  var M = Object.keys(by).sort(), amt = 0, run = {}, k = pm, late = [];
  M.forEach(function (m) { amt += by[m]; });
  for (var i = M.length - 1; i >= 0 && M[i] === k; i--) { run[M[i]] = 1; k = prev(k, 1); }
  M.forEach(function (m) { if (!run[m]) late.push(+m.slice(5)); });
  return { pm: pm, amount: amt,
           item: (M.length ? M.map(function (m) { return +m.slice(5); }).join('、') : +pm.slice(5)) + '月手續費回補',
           detail: (late.length ? '補' + late.join('、') + '月手續費。' : '') + M.map(function (m) { return (+m.slice(5)) + '月 ' + by[m].toLocaleString('en-US'); }).join('、') };
}
function ledgerCheck_(o) {
  if (!/^\d{4}-\d{2}$/.test(o.ym)) throw new Error('請選月份');
  if (LEDGER_GROUPS.indexOf(o.grp) < 0) throw new Error('請選大項');
  if (!o.item) throw new Error('有一列沒填項目');
  if (o.amount === '' || o.amount == null) throw new Error('「' + o.item + '」還沒填金額');
}
/** 支出可以選廠商或直接打名字；名單上沒有的會自動新增。 */
function ledgerVendor_(o, me) {
  var name = clip_(o.vendor, 60);
  o.vendorId = '';
  if (!name || !/支出/.test(o.grp)) { if (!/支出/.test(o.grp)) o.vendor = ''; return; }
  var v = live_('vendors').filter(function (x) { return x.name === name; })[0];
  if (!v) { v = insert_('vendors', { name: name, trade: '其他' }); log_(me, '新增', 'vendors', v, '記帳時自動新增'); }
  o.vendorId = v.id;
}
/** 一次上傳很多筆。先全部檢查過才開始存，不會只存一半。 */
function ledgerAdd_(q, me) {
  var ym = String(q.ym || ''), rows = (q.rows || []).slice(0, 60);
  if (!rows.length) throw new Error('沒有要上傳的項目');
  var list = rows.map(function (r) {
    var o = { ym: ym };
    ['grp', 'item', 'amount', 'got', 'due', 'vendor', 'date', 'note'].forEach(function (k) {
      var c = TABLES.ledger.cols.filter(function (x) { return x[0] === k; })[0];
      o[k] = clean_(r[k], c[2], c[1]);
    });
    if (r.auto === 'feeback') {
      if (!/^\d{4}-\d{2}$/.test(ym)) throw new Error('請選月份');
      var b = feeBack_(ym);
      if (!b.amount) throw new Error('沒有還沒回補的手續費，沒有可以回補的金額');
      if (live_('ledger').some(function (l) { return l.ym === ym && l.grp === '管理費收入' && /手續費/.test(l.item); })) throw new Error('這個月的手續費回補已經記過了');
      o.grp = '管理費收入'; o.item = b.item; o.amount = b.amount; o.got = ''; o.due = ''; o.vendor = ''; o.note = AUTO_NOTE + '；' + b.detail;
    }
    ledgerCheck_(o);
    o._photos = (r.photos || []).slice(0, 3);
    if (o._photos.some(function (p) { return String(p).length > MAX_IMAGE_MB * 1398102; })) throw new Error('「' + o.item + '」的照片太大，沒有壓縮成功');
    return o;
  });
  list.forEach(function (o) {
    var photos = o._photos; delete o._photos;
    ledgerVendor_(o, me);
    o.by = me.name; o.at = now_();
    insert_('ledger', o);
    photos.forEach(function (p, i) { storeFile_('ledger', o, 'receipt', '收據' + (i + 1) + '.jpg', p, me.name); });
  });
  log_(me, '記帳', 'ledger', { id: '', title: ym }, list.length + ' 筆：' + list.map(function (o) { return o.item + ' ' + o.amount; }).join('、'));
  return { msg: '已上傳 ' + list.length + ' 筆' };
}

/* ================= 管理費（智生活入帳報表） ================= */

function feeBase_(r) { return [r.period, r.unit, r.payDate, Number(r.paid) || 0, r.sid].join('|'); }
/** 匯入入帳報表的每一筆繳費。同一筆匯幾次都只算一次。
    判斷同一筆用「收據單號」。不能用銷帳編號：同一張繳費單可以分幾次繳（例如轉帳三次），
    銷帳編號相同、收據單號不同，每一次都要算。
    沒有收據單號的舊資料，改用「期別＋戶別＋日期＋金額＋銷帳編號」加上第幾次出現來比對。 */
function feeImport_(q, me) {
  var rows = (q.rows || []).slice(0, 3000), haveR = {}, oldK = {}, anyK = {}, cOld = {}, cAny = {}, cNew = {}, add = [], skip = 0, at = now_(), sum = 0;
  if (!rows.length) throw new Error('檔案裡沒有資料');
  live_('fees').forEach(function (r) {
    var b = feeBase_(r);
    cAny[b] = (cAny[b] || 0) + 1; anyK[b + '#' + cAny[b]] = 1;
    if (r.rid) haveR[r.rid] = 1;
    else { cOld[b] = (cOld[b] || 0) + 1; oldK[b + '#' + cOld[b]] = 1; }
  });
  rows.forEach(function (r) {
    var o = { period: clip_(r.period, 20), unit: clip_(r.unit, 40), paid: clean_(r.paid, 'n', '繳費金額'), fee: clean_(r.fee, 'n', '手續費') || 0,
              net: clean_(r.net, 'n', '入帳金額'), payDate: clean_(r.payDate, 'd', '繳費日期'), inDate: clean_(r.inDate, 'd', '入帳日'),
              way: clip_(r.way, 20), sid: clip_(r.sid, 40), rid: clip_(r.rid, 40) };
    if (!o.unit || o.paid === '') throw new Error('有一列少了戶別或繳費金額，請確認是智生活的入帳報表');
    if (o.net === '') o.net = o.paid - o.fee;
    if (!o.inDate) o.inDate = o.payDate;
    if (!o.inDate) throw new Error('看不出入帳日，請確認是智生活的入帳報表');
    var b = feeBase_(o), k;
    cNew[b] = (cNew[b] || 0) + 1; k = b + '#' + cNew[b];
    if (o.rid ? (haveR[o.rid] || oldK[k]) : anyK[k]) { skip++; return; }
    if (o.rid) haveR[o.rid] = 1; else anyK[k] = 1;
    o.by = me.name; o.at = at; sum += o.net;
    add.push(o);
  });
  var hand = {}, twice = 0;
  live_('fees').forEach(function (r) { if (r.src === '手動') hand[r.period + '|' + r.unit] = 1; });
  add.forEach(function (o) { if (hand[o.period + '|' + o.unit]) twice++; });
  insertMany_('fees', add);
  log_(me, '匯入管理費入帳', 'fees', null, add.length + ' 筆，入帳合計 ' + sum + (skip ? '；略過 ' + skip + ' 筆已經匯過的' : '') +
       (twice ? '；有 ' + twice + ' 筆的戶別之前手動入過同一期的帳' : ''));
  return { msg: (add.length ? '已匯入 ' + add.length + ' 筆' + (skip ? '，另外 ' + skip + ' 筆之前匯過，沒有重複算' : '') : '這份報表之前已經匯過了，沒有新增') +
                (twice ? '。注意：有 ' + twice + ' 筆的戶別之前手動入過同一期的帳，請按「手動入帳」確認有沒有重複' : '') };
}
function periodYm_(p) {
  var m = /^\s*(\d{2,4})\s*[\/\-.年]\s*(\d{1,2})/.exec(p || '');
  if (!m) return '';
  var y = Number(m[1]);
  return (y < 1911 ? y + 1911 : y) + '-' + pad2_(Number(m[2]));
}
function feeItem_(p) { var ym = periodYm_(p); return ym ? Number(ym.slice(5)) + '月管理費' : (p ? (/管理費/.test(p) ? p : p + '管理費') : '管理費'); }
function ymAdd_(ym, n) {
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5)) - 1 + n;
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  return y + '-' + pad2_(m + 1);
}
/** 把入帳資料整理成「每一期、每一戶繳了多少、應該繳多少」。
    應繳是推算的：看這一戶在前後兩期（共五期）最常繳的金額。
    這樣某一期多繳幾塊錢、少繳、分次繳，都不會把那一期的應繳帶歪；管理費調整時也會跟著變。
    前後兩期都沒繳過的，用這一戶最常繳的金額。 */
function feeModel_() {
  var P = {}, order = [], U = {};
  live_('fees').forEach(function (r) {
    var p = P[r.period], paid = Number(r.paid) || 0;
    if (!p) { p = P[r.period] = { period: r.period, ym: periodYm_(r.period), item: feeItem_(r.period), rows: [], unit: {} }; order.push(p); }
    p.rows.push({ m: String(r.inDate).slice(0, 7), unit: r.unit, paid: paid, fee: Number(r.fee) || 0, net: Number(r.net) || 0 });
    p.unit[r.unit] = (p.unit[r.unit] || 0) + paid;
    U[r.unit] = 1;
  });
  order.sort(function (a, b) { return (a.ym || '9') < (b.ym || '9') ? -1 : (a.ym || '9') > (b.ym || '9') ? 1 : 0; });
  var units = Object.keys(U).sort(), reg = order.filter(function (p) { return p.ym; }), all = {};
  units.forEach(function (u) {
    var c = all[u] = {};
    reg.forEach(function (p) { if (u in p.unit) c[p.unit[u]] = (c[p.unit[u]] || 0) + 1; });
  });
  function usual(u, c, own) {   // c＝附近幾期各種金額出現幾次；一樣多就看全部期別，再一樣就用這一期自己的
    var best = null;
    Object.keys(c).forEach(function (k) {
      var s = c[k] * 1000 + (all[u][k] || 0) * 2 + (own === Number(k) ? 1 : 0);
      if (!best || s > best.s) best = { v: Number(k), s: s };
    });
    return best ? best.v : 0;
  }
  order.forEach(function (p) {
    var i = reg.indexOf(p);
    p.dueOf = {}; p.due = 0;
    units.forEach(function (u) {
      var d;
      if (i < 0) d = p.unit[u] || 0;   // 不是按月的期別（例如年度費用）：只算有繳的
      else {
        var c = {}, a, v;
        for (a = Math.max(0, i - 2); a <= Math.min(reg.length - 1, i + 2); a++) if (u in reg[a].unit) { v = reg[a].unit[u]; c[v] = (c[v] || 0) + 1; }
        d = usual(u, Object.keys(c).length ? c : all[u], p.unit[u]);
      }
      p.dueOf[u] = d; p.due += d;
    });
  });
  // 校正：照智生活「期別列表」填的應收金額、應繳戶數。有填的期別以它為準。
  var FX = {};
  live_('feefix').forEach(function (f) { FX[f.period] = f; });
  order.forEach(function (p) {
    var f = p.fix = FX[p.period] || null, sum = 0, u;
    if (!f) return;
    for (u in p.unit) sum += p.unit[u];
    p.sum = sum;
    if (f.due !== '' && sum === Number(f.due)) {   // 已經收到的剛好等於應收：每一戶繳的就是它該繳的，沒繳的那幾戶這一期不用繳
      p.dueOf = {};
      units.forEach(function (x) { p.dueOf[x] = p.unit[x] || 0; });
    }
    if (f.due !== '') p.due = Number(f.due);
  });
  return { order: order, units: units, reg: reg, all: all, usual: usual, fix: FX };
}
/** 總幹事或主委照智生活後台的「期別列表」，填某一期真正的應收金額和應繳戶數。
    平常月份不用填，網站會自己推算；這一期有人不用繳、金額有調整、或更早的報表沒匯入時才需要。三欄都清空＝取消校正。 */
function feeFix_(q, me) {
  var per = clip_(q.period, 20), d = q.data || {};
  if (!per) throw new Error('請選期別');
  var due = clean_(d.due, 'n', '應收金額'), n = clean_(d.units, 'n', '應繳戶數'), done = clean_(d.done, 'b'), note = clip_(d.note, 200);
  if (n !== '' && (n < 1 || n > 5000 || n !== Math.floor(n))) throw new Error('應繳戶數要填整數');
  if (done && due === '') throw new Error('勾「已全部收齊」時，請一併填這一期的應收金額');
  var f = live_('feefix').filter(function (x) { return x.period === per; })[0], empty = due === '' && n === '' && !done;
  if (!f && empty) throw new Error('請填應收金額或應繳戶數');
  var text = empty ? '取消校正' : '應收 ' + (due === '' ? '（照推算）' : due) + '、' + (n === '' ? '戶數照推算' : n + ' 戶') + (done ? '、已全部收齊' : '') + (note ? '　' + note : '');
  if (f) { f.due = due; f.units = n; f.done = done; f.note = note; f.by = me.name; f.at = now_(); if (empty) f.deleted = now_(); update_('feefix', f); }
  else f = insert_('feefix', { period: per, due: due, units: n, done: done, note: note, by: me.name, at: now_() });
  log_(me, '校正管理費期別', 'fees', { id: f.id, title: per }, text);
  return { msg: empty ? '已取消校正' : '已校正' };
}
/** 管理費的合計。
    now    ＝每一期到目前為止：應收、已收、未收、幾戶未繳、手續費。
    months ＝每個月底的狀態：那個月收到多少，加上到月底為止的累計。
    未繳戶數＝還沒繳清的戶數（只繳一部分也算）；多繳的另外記在 over，不會拿去抵別戶的未繳。
    月份用「入帳日」算，也就是錢進到社區帳戶的那個月，才會和存摺對得起來。 */
function feeStat_() {
  var md = feeModel_(), order = md.order, units = md.units, out = { now: [], months: [] };
  if (!order.length) return out;
  var minM = '9999', maxM = today_().slice(0, 7);
  order.forEach(function (p) { p.rows.forEach(function (r) { if (r.m < minM) minM = r.m; if (r.m > maxM) maxM = r.m; }); });
  function snap(p, M) {
    var s = { period: p.period, item: p.item, ym: p.ym, due: p.due, units: units.length, n: 0, paid: 0, fee: 0, net: 0, cumPaid: 0, cumFee: 0, cumNet: 0,
              nu: 0, unpaid: 0, over: 0 }, got = {}, k = 0;
    p.rows.forEach(function (r) {
      if (M && r.m > M) return;
      s.cumPaid += r.paid; s.cumFee += r.fee; s.cumNet += r.net;
      if (!(r.unit in got)) { got[r.unit] = 0; k++; }
      got[r.unit] += r.paid;
      if (r.m === M) { s.n++; s.paid += r.paid; s.fee += r.fee; s.net += r.net; }
    });
    var full = 0;
    units.forEach(function (u) {
      var d = p.dueOf[u] || 0, g = got[u] || 0;
      if (g < d) { s.nu++; s.unpaid += d - g; } else { s.over += g - d; if (g > 0) full++; }
    });
    var f = p.fix;
    if (f) {
      s.fixed = true; s.fixDue = f.due; s.fixUnits = f.units; if (f.note) s.fixNote = f.note;
      if (f.units !== '') s.units = Number(f.units);
      if (f.done || s.cumPaid >= s.due) {
        if (f.done && s.cumPaid < s.due) { s.done = true; s.seen = s.cumPaid; s.cumPaid = s.due; }   // 更早的報表沒匯入，網站上的明細不完整
        s.unpaid = 0; s.nu = 0; s.over = Math.max(s.cumPaid - s.due, 0);
      } else if (f.due !== '' || f.units !== '') {
        if (f.due !== '') s.unpaid = s.due - s.cumPaid;
        s.nu = Math.max(1, Math.min(s.units, s.units - full));
        s.over = 0;
      }
    }
    s.started = k > 0;
    return s;
  }
  out.now = order.map(function (p) { var s = snap(p, ''); delete s.started; return s; });
  for (var M = minM; M <= maxM; M = ymAdd_(M, 1)) {
    order.forEach(function (p) {
      var s = snap(p, M);
      if (!s.started) return;
      delete s.started;
      // 那個月有收到錢的期別一定列；沒收到但還有人沒繳的，只列最近三期
      if (s.n || (s.unpaid > 0 && p.ym && p.ym <= M && p.ym >= ymAdd_(M, -2))) { s.m = M; out.months.push(s); }
    });
  }
  return out;
}
function periodName_(ym) { return (Number(ym.slice(0, 4)) - 1911) + '/' + Number(ym.slice(5)); }
/** 給總幹事手動入帳用：某一期還有哪幾戶沒繳清、各差多少，以及已經手動入過的帳。只有登入後能編輯的人拿得到。 */
function feeUnpaid_(q) {
  var md = feeModel_(), per = clip_(q.period, 20), out = { periods: md.reg.map(function (p) { return p.period; }).reverse(), list: [], manual: [] };
  if (md.reg.length) {
    var next = periodName_(ymAdd_(md.reg[md.reg.length - 1].ym, 1));
    if (out.periods.indexOf(next) < 0) out.periods.unshift(next);
  }
  if (!per) per = md.reg.length ? md.reg[md.reg.length - 1].period : '';
  out.period = per;
  var p = md.order.filter(function (x) { return x.period === per; })[0];
  var f = p && p.fix;
  out.settled = !!(f && (f.done || (f.due !== '' && p.sum >= Number(f.due))));
  if (!out.settled) md.units.forEach(function (u) {
    var d = p ? p.dueOf[u] || 0 : md.usual(u, md.all[u]), g = p ? p.unit[u] || 0 : 0;
    if (g < d) out.list.push({ unit: u, due: d, paid: g, left: d - g });
  });
  out.manual = live_('fees').filter(function (r) { return r.src === '手動'; }).slice(-60).reverse().map(function (r) {
    return { id: r.id, period: r.period, unit: r.unit, paid: r.paid, date: r.inDate, way: r.way, note: r.note, by: r.by };
  });
  return out;
}
/** 住戶交現金、或直接匯款到社區帳戶（沒有經過智生活代收），入帳報表裡不會有，由總幹事在這裡補一筆。 */
function feeManual_(q, me) {
  var per = clip_(q.period, 20), unit = clip_(q.unit, 40), amt = clean_(q.amount, 'n', '金額'), date = clean_(q.date, 'd', '收款日') || today_(),
      way = ['現金', '匯款', '其他'].indexOf(q.way) < 0 ? '現金' : q.way, note = clip_(q.note, 200);
  if (!periodYm_(per)) throw new Error('請選期別');
  var md = feeModel_();
  if (md.units.indexOf(unit) < 0) throw new Error('請從名單選戶別');
  if (!amt || amt > 500000) throw new Error('請填金額');
  if (date > today_()) throw new Error('收款日不能是未來的日期');
  var p = md.order.filter(function (x) { return x.period === per; })[0];
  if (p && p.fix && (p.fix.done || (p.fix.due !== '' && p.sum >= Number(p.fix.due)))) throw new Error('這一期已經全部收齊了，不用再入帳');
  if (p && (p.unit[unit] || 0) >= (p.dueOf[unit] || 0)) throw new Error('這一戶這一期已經繳清了，不用再入帳');
  var o = insert_('fees', { period: per, unit: unit, paid: amt, fee: 0, net: amt, payDate: date, inDate: date, way: way, sid: '',
                            rid: 'M-' + new Date().getTime().toString(36), src: '手動', note: note, by: me.name, at: now_() });
  log_(me, '手動入帳', 'fees', { id: o.id, title: per + ' ' + unit }, amt + ' 元（' + way + '，' + date + '）' + (note ? '　' + note : ''));
  return { msg: '已入帳 ' + amt + ' 元' };
}
function feeManualDel_(q, me) {
  var r = find_('fees', q.id, '入帳紀錄');
  if (r.src !== '手動' || r.deleted) throw new Error('只有手動入帳的紀錄可以在這裡刪除');
  r.deleted = now_();
  update_('fees', r);
  log_(me, '刪除手動入帳', 'fees', { id: r.id, title: r.period + ' ' + r.unit }, r.paid + ' 元');
  return { msg: '已刪除' };
}

/* ================= 交接 ================= */

function tick_(q, me) {
  var h = find_('handover', q.id, '交接項目');
  h.done = !!q.done;
  h.doneBy = h.done ? me.name : ''; h.doneAt = h.done ? today_() : '';
  if ('note' in q) h.note = clip_(q.note, 2000);
  update_('handover', h);
  log_(me, h.done ? '完成交接項目' : '取消完成', 'handover', h, '');
}
function newTerm_(q, me) {
  var term = clip_(q.term, 40);
  if (!term) throw new Error('請填屆期');
  if (live_('handover').some(function (h) { return h.term === term; })) throw new Error('「' + term + '」已經有交接清單');
  HANDOVER_TEMPLATE.forEach(function (r) { insert_('handover', { term: term, grp: r[0], item: r[1], detail: r[2] }); });
  log_(me, '建立交接清單', 'handover', { id: '', title: term }, '');
}

/* ================= 匯出、匯入、備份 ================= */

var PORTABLE = ['vendors', 'cases', 'quotes', 'comments', 'docs', 'rules', 'contracts', 'handover', 'tasks', 'repeats', 'ledger', 'fees', 'feefix', 'files', 'logs'];
function export_() {
  var out = { format: 'community-site-1', at: now_(), settings: getSettings_() };
  PORTABLE.forEach(function (t) { out[t] = strip_(live_(t), t, true); });
  return out;
}
/** 匯入別份匯出檔或起始資料。已經存在的編號會略過，不會覆蓋，也不會動到成員名單。 */
function import_(q, me) {
  var d = q.data || {}, n = 0, skip = 0;
  if (d.format !== 'community-site-1') throw new Error('這不是本網站的匯出檔');
  PORTABLE.forEach(function (t) {
    var have = {};
    table_(t).rows.forEach(function (r) { have[r.id] = 1; });
    var list = (d[t] || []).slice(0, 5000);
    if (t === 'cases') list = list.slice().sort(function (a, b) { return String(a.reportDate) < String(b.reportDate) ? -1 : 1; });
    var bulk = [];
    list.forEach(function (r) {
      if (!r || !r.id || !/^[\w-]{1,40}$/.test(r.id) || have[r.id]) { skip++; return; }
      have[r.id] = 1;
      var o = { id: r.id };
      TABLES[t].cols.forEach(function (c) { if (c[0] !== 'id') o[c[0]] = clean_(r[c[0]], c[2], c[1]); });
      if (t === 'cases') {
        if (STAGES.indexOf(o.stage) < 0) o.stage = '通報';
        if (!/^\d+-\d+$/.test(o.no) || table_('cases').rows.some(function (x) { return x.no === o.no; })) {
          o.no = nextNo_(o.reportDate ? Number(o.reportDate.slice(0, 4)) - 1911 : '');
        }
      }
      if (t === 'tasks' && o.state !== '完工') o.state = '待辦';
      if (t === 'repeats' && !o.next) { try { setRule_(o); } catch (e) { skip++; return; } }
      if (t === 'files') {
        // 檔案如果放在別的帳號（例如舊的待辦板），複製一份到這個帳號，之後才不會跟著舊帳號消失
        if (!/^[\w-]{10,}$/.test(o.drive)) { skip++; return; }
        try {
          var src = DriveApp.getFileById(o.drive), mine = false;
          try { mine = src.getOwner().getEmail() === Session.getEffectiveUser().getEmail(); } catch (e) { /* 看不到擁有者就當成別人的 */ }
          if (!mine) o.drive = src.makeCopy(o.name, folder_(getSettings_().siteName + ' 網站檔案/匯入')).getId();
        } catch (e) { skip++; return; }
        o.pub = false;
      }
      if (t === 'fees') bulk.push(o); else insert_(t, o);
      n++;
    });
    insertMany_(t, bulk);
  });
  table_('files').rows.forEach(syncFile_);
  log_(me, '匯入資料', 'settings', null, n + ' 筆，略過 ' + skip + ' 筆');
  return { msg: '匯入 ' + n + ' 筆' + (skip ? '，略過 ' + skip + ' 筆（已經有了、格式不符，或照片原檔讀不到）' : '') };
}
/** 每週自動複製一份試算表，保留最近 12 份。 */
function weeklyBackup() {
  resetMemo_();
  var ss = SpreadsheetApp.getActive(), dir = folder_(getSettings_().siteName + ' 網站檔案/自動備份');
  DriveApp.getFileById(ss.getId()).makeCopy('備份 ' + today_(), dir);
  var it = dir.getFiles(), all = [];
  while (it.hasNext()) all.push(it.next());
  all.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  all.slice(12).forEach(function (f) { f.setTrashed(true); });
}

/* ================= 重複設定的日期規則（沿用原本待辦板的程式） ================= */
var FREQS = ['每天', '每週', '每月', '每年'];
function cellYmd_(v) { return parseYmd_(v); }
function pad2_(n) { return (n < 10 ? '0' : '') + n; }
function ymdStr_(o) { return o.y + '-' + pad2_(o.m) + '-' + pad2_(o.d); }
function parseYmd_(s) {
  var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(s || ''));
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}
function todayYmd_() {
  return parseYmd_(Utilities.formatDate(new Date(), APP_TZ, 'yyyy-MM-dd'));
}
function addDaysYmd_(o, n) {
  var d = new Date(Date.UTC(o.y, o.m - 1, o.d + n));
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}
function cmpYmd_(a, b) {
  return (a.y * 10000 + a.m * 100 + a.d) - (b.y * 10000 + b.m * 100 + b.d);
}
function daysInMonth_(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

function parseRule_(freq, param) {
  freq = String(freq || '');
  // 舊版把「12-1」這種參數直接寫進試算表，被自動轉成了 12 月 1 日這個日期。取回原本的月、日。
  if (param instanceof Date) {
    var pd = cellYmd_(param);
    param = pd ? (freq === '每年' ? pd.m + '-' + pd.d : String(pd.d)) : '';
  }
  param = String(param == null ? '' : param);
  var cal = 'G';
  if (param.indexOf('L:') === 0) { cal = 'L'; param = param.slice(2); }
  var rule = { freq: freq, cal: cal, weekday: 0, month: 0, day: 0 };
  if (freq === '每週') rule.weekday = Math.min(7, Math.max(1, Number(param) || 1));
  if (freq === '每月') rule.day = Number(param) || 1;
  if (freq === '每年') {
    var p = param.split('-');
    rule.month = Number(p[0]) || 1;
    rule.day = Number(p[1]) || 1;
  }
  if (freq === '每天' || freq === '每週') rule.cal = 'G';
  if (rule.day) rule.day = Math.min(rule.cal === 'L' ? 30 : 31, Math.max(1, rule.day));
  if (rule.month) rule.month = Math.min(12, Math.max(1, rule.month));
  return rule;
}

function ruleParam_(rule) {
  var pre = rule.cal === 'L' ? 'L:' : '';
  if (rule.freq === '每週') return String(rule.weekday);
  if (rule.freq === '每月') return pre + rule.day;
  if (rule.freq === '每年') return pre + rule.month + '-' + rule.day;
  return '';
}

/** 從前端送來的欄位組出規則，順便擋掉不合理的值。 */
function ruleFromReq_(req) {
  var freq = String(req.freq || '');
  if (FREQS.indexOf(freq) < 0) throw new Error('頻率設定不正確');
  var cal = (req.cal === 'L' && (freq === '每月' || freq === '每年')) ? 'L' : 'G';
  var rule = { freq: freq, cal: cal, weekday: 0, month: 0, day: 0 };
  var maxDay = cal === 'L' ? 30 : 31;
  if (freq === '每週') {
    rule.weekday = Number(req.weekday);
    if (!(rule.weekday >= 1 && rule.weekday <= 7)) throw new Error('星期設定不正確');
  }
  if (freq === '每月' || freq === '每年') {
    rule.day = Number(req.day);
    if (!(rule.day >= 1 && rule.day <= maxDay)) throw new Error('日期設定不正確');
  }
  if (freq === '每年') {
    rule.month = Number(req.month);
    if (!(rule.month >= 1 && rule.month <= 12)) throw new Error('月份設定不正確');
  }
  return rule;
}

function ruleLabel_(rule) {
  var W = ['', '週一', '週二', '週三', '週四', '週五', '週六', '週日'];
  if (rule.freq === '每天') return '每天';
  if (rule.freq === '每週') return '每' + W[rule.weekday];
  if (rule.freq === '每月') {
    return rule.cal === 'L' ? '每月 農曆' + lunarDayName(rule.day) : '每月 ' + rule.day + ' 號';
  }
  if (rule.freq === '每年') {
    return rule.cal === 'L'
      ? '每年 農曆' + LUNAR_MONTH_NAMES[rule.month] + lunarDayName(rule.day)
      : '每年 ' + rule.month + ' 月 ' + rule.day + ' 日';
  }
  return rule.freq;
}

/** 從 from 當天算起（含當天），下一次符合規則的日子。from、回傳值都是 {y,m,d}。 */
function nextOccurrence_(rule, from) {
  if (rule.freq === '每天') return from;

  if (rule.freq === '每週') {
    var target = rule.weekday % 7;          // 1=週一 … 7=週日 → JS 的 1…6,0
    var d = from;
    for (var i = 0; i < 7; i++) {
      if (new Date(Date.UTC(d.y, d.m - 1, d.d)).getUTCDay() === target) return d;
      d = addDaysYmd_(d, 1);
    }
    return from;
  }

  if (rule.freq === '每月') {
    if (rule.cal === 'L') return nextLunarMonthly(rule.day, from);
    var y = from.y, m = from.m;
    for (var k = 0; k < 24; k++) {
      // 31 號遇到只有 30 天的月份，就落在該月最後一天
      var cand = { y: y, m: m, d: Math.min(rule.day, daysInMonth_(y, m)) };
      if (cmpYmd_(cand, from) >= 0) return cand;
      m++;
      if (m > 12) { m = 1; y++; }
    }
    return from;
  }

  if (rule.freq === '每年') {
    if (rule.cal === 'L') return nextLunarYearly(rule.month, rule.day, from);
    for (var j = 0; j < 4; j++) {
      var c = { y: from.y + j, m: rule.month,
                d: Math.min(rule.day, daysInMonth_(from.y + j, rule.month)) };
      if (cmpYmd_(c, from) >= 0) return c;
    }
  }
  return from;
}


/* ================= 農曆 =================
 * 表格涵蓋 1900–2100 年，以東經 120 度（台灣、中國共用的 UTC+8）計算。
 * 每個數字編碼一年：低 4 位元是閏月是第幾月（0 表示沒有閏月），
 * 第 5–16 位元依序是 1–12 月是大月（30 天）還是小月（29 天），第 17 位元是閏月大小。
 * 1933、2097 兩年依天文計算修正過；已逐日比對 1901–2100 共 73,049 天，與天文演算法一致。
 * 這段程式在後端和網頁裡一字不差地各放一份，兩邊算出來的日子才會一致。
 */
var LUNAR_INFO = [
  0x04bd8,0x04ae0,0x0a570,0x054d5,0x0d260,0x0d950,0x16554,0x056a0,0x09ad0,0x055d2, // 1900
  0x04ae0,0x0a5b6,0x0a4d0,0x0d250,0x1d255,0x0b540,0x0d6a0,0x0ada2,0x095b0,0x14977, // 1910
  0x04970,0x0a4b0,0x0b4b5,0x06a50,0x06d40,0x1ab54,0x02b60,0x09570,0x052f2,0x04970, // 1920
  0x06566,0x0d4a0,0x0ea50,0x16a95,0x05ad0,0x02b60,0x186e3,0x092e0,0x1c8d7,0x0c950, // 1930
  0x0d4a0,0x1d8a6,0x0b550,0x056a0,0x1a5b4,0x025d0,0x092d0,0x0d2b2,0x0a950,0x0b557, // 1940
  0x06ca0,0x0b550,0x15355,0x04da0,0x0a5b0,0x14573,0x052b0,0x0a9a8,0x0e950,0x06aa0, // 1950
  0x0aea6,0x0ab50,0x04b60,0x0aae4,0x0a570,0x05260,0x0f263,0x0d950,0x05b57,0x056a0, // 1960
  0x096d0,0x04dd5,0x04ad0,0x0a4d0,0x0d4d4,0x0d250,0x0d558,0x0b540,0x0b6a0,0x195a6, // 1970
  0x095b0,0x049b0,0x0a974,0x0a4b0,0x0b27a,0x06a50,0x06d40,0x0af46,0x0ab60,0x09570, // 1980
  0x04af5,0x04970,0x064b0,0x074a3,0x0ea50,0x06b58,0x05ac0,0x0ab60,0x096d5,0x092e0, // 1990
  0x0c960,0x0d954,0x0d4a0,0x0da50,0x07552,0x056a0,0x0abb7,0x025d0,0x092d0,0x0cab5, // 2000
  0x0a950,0x0b4a0,0x0baa4,0x0ad50,0x055d9,0x04ba0,0x0a5b0,0x15176,0x052b0,0x0a930, // 2010
  0x07954,0x06aa0,0x0ad50,0x05b52,0x04b60,0x0a6e6,0x0a4e0,0x0d260,0x0ea65,0x0d530, // 2020
  0x05aa0,0x076a3,0x096d0,0x04afb,0x04ad0,0x0a4d0,0x1d0b6,0x0d250,0x0d520,0x0dd45, // 2030
  0x0b5a0,0x056d0,0x055b2,0x049b0,0x0a577,0x0a4b0,0x0aa50,0x1b255,0x06d20,0x0ada0, // 2040
  0x14b63,0x09370,0x049f8,0x04970,0x064b0,0x168a6,0x0ea50,0x06b20,0x1a6c4,0x0aae0, // 2050
  0x092e0,0x0d2e3,0x0c960,0x0d557,0x0d4a0,0x0da50,0x05d55,0x056a0,0x0a6d0,0x055d4, // 2060
  0x052d0,0x0a9b8,0x0a950,0x0b4a0,0x0b6a6,0x0ad50,0x055a0,0x0aba4,0x0a5b0,0x052b0, // 2070
  0x0b273,0x06930,0x07337,0x06aa0,0x0ad50,0x14b55,0x04b60,0x0a570,0x054e4,0x0d160, // 2080
  0x0e968,0x0d520,0x0daa0,0x16aa6,0x056d0,0x04ae0,0x0a9d4,0x0a2d0,0x0d150,0x0f252, // 2090
  0x0d520 // 2100
];
var LUNAR_MIN = 1900, LUNAR_MAX = 2100;
var LUNAR_BASE_UTC = Date.UTC(1900, 0, 31);   // 農曆 1900 年正月初一

function lunarLeapMonth(y) { return LUNAR_INFO[y - LUNAR_MIN] & 0xf; }
function lunarLeapDays(y) {
  return lunarLeapMonth(y) ? ((LUNAR_INFO[y - LUNAR_MIN] & 0x10000) ? 30 : 29) : 0;
}
function lunarMonthDays(y, m) {
  return (LUNAR_INFO[y - LUNAR_MIN] & (0x10000 >> m)) ? 30 : 29;
}
function lunarYearDays(y) {
  var sum = 348, info = LUNAR_INFO[y - LUNAR_MIN];
  for (var bit = 0x8000; bit > 0x8; bit >>= 1) { if (info & bit) sum += 1; }
  return sum + lunarLeapDays(y);
}

var LUNAR_YEAR_START_ = null;   // 每個農曆年的正月初一，距離基準日幾天
function lunarYearStarts_() {
  if (LUNAR_YEAR_START_) return LUNAR_YEAR_START_;
  var out = [], acc = 0;
  for (var y = LUNAR_MIN; y <= LUNAR_MAX; y++) { out.push(acc); acc += lunarYearDays(y); }
  LUNAR_YEAR_START_ = out;
  return out;
}

/** 一年裡的農曆月份依序排出來，閏月排在同名月份後面。 */
function lunarMonthsOf(y) {
  var leap = lunarLeapMonth(y), out = [];
  for (var m = 1; m <= 12; m++) {
    out.push({ m: m, leap: false, days: lunarMonthDays(y, m) });
    if (m === leap) out.push({ m: m, leap: true, days: lunarLeapDays(y) });
  }
  return out;
}

function ymdFromOffset_(off) {
  var d = new Date(LUNAR_BASE_UTC + off * 86400000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

/** 國曆 → 農曆。回傳 {y, m, d, leap}；超出 1900–2100 回傳 null。 */
function solarToLunar(Y, M, D) {
  var off = Math.round((Date.UTC(Y, M - 1, D) - LUNAR_BASE_UTC) / 86400000);
  if (off < 0) return null;
  var starts = lunarYearStarts_();
  var y = LUNAR_MIN;
  while (y < LUNAR_MAX && starts[y - LUNAR_MIN + 1] <= off) y++;
  var rest = off - starts[y - LUNAR_MIN];
  if (rest >= lunarYearDays(y)) return null;
  var months = lunarMonthsOf(y);
  for (var i = 0; i < months.length; i++) {
    if (rest < months[i].days) return { y: y, m: months[i].m, d: rest + 1, leap: months[i].leap };
    rest -= months[i].days;
  }
  return null;
}

/** 農曆 → 國曆。日子超過該月天數時，落在該月最後一天（例如三十遇到小月就是廿九）。 */
function lunarToSolar(y, m, d, leap) {
  if (y < LUNAR_MIN || y > LUNAR_MAX) return null;
  if (leap && lunarLeapMonth(y) !== m) return null;
  var off = lunarYearStarts_()[y - LUNAR_MIN];
  var months = lunarMonthsOf(y);
  for (var i = 0; i < months.length; i++) {
    var mo = months[i];
    if (mo.m === m && mo.leap === !!leap) {
      return ymdFromOffset_(off + Math.min(Math.max(1, d), mo.days) - 1);
    }
    off += mo.days;
  }
  return null;
}

var LUNAR_MONTH_NAMES = ['', '正月', '二月', '三月', '四月', '五月', '六月',
                         '七月', '八月', '九月', '十月', '十一月', '十二月'];
function lunarDayName(d) {
  var n = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  if (d <= 10) return '初' + n[d];
  if (d < 20) return '十' + n[d - 10];
  if (d === 20) return '二十';
  if (d < 30) return '廿' + n[d - 20];
  return '三十';
}
function lunarText(l) {
  return l ? (l.leap ? '閏' : '') + LUNAR_MONTH_NAMES[l.m] + lunarDayName(l.d) : '';
}

/** 以 {y,m,d} 比大小 */
function ymdKey_(o) { return o.y * 10000 + o.m * 100 + o.d; }

/**
 * 從某天（含當天）起，下一個農曆每月 D 日。閏月也算一個月——初一十五拜拜，閏月照拜。
 * 回傳國曆 {y,m,d}。
 */
function nextLunarMonthly(D, from) {
  var cur = solarToLunar(from.y, from.m, from.d);
  if (!cur) return null;
  var fromKey = ymdKey_(from);
  for (var y = cur.y; y <= Math.min(cur.y + 2, LUNAR_MAX); y++) {
    var months = lunarMonthsOf(y);
    for (var i = 0; i < months.length; i++) {
      var s = lunarToSolar(y, months[i].m, D, months[i].leap);
      if (s && ymdKey_(s) >= fromKey) return s;
    }
  }
  return null;
}

/** 從某天（含當天）起，下一個農曆每年 M 月 D 日。只認正常月份，不在閏月重複一次。 */
function nextLunarYearly(M, D, from) {
  var cur = solarToLunar(from.y, from.m, from.d);
  if (!cur) return null;
  var fromKey = ymdKey_(from);
  for (var y = cur.y - 1; y <= Math.min(cur.y + 2, LUNAR_MAX); y++) {
    if (y < LUNAR_MIN) continue;
    var s = lunarToSolar(y, M, D, false);
    if (s && ymdKey_(s) >= fromKey) return s;
  }
  return null;
}
/* ================= 農曆結束 ================= */


/* ================= 試算表選單 ================= */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('社區網站')
    .addItem('初始設定', 'setup')
    .addItem('設定 Google 登入', 'setGoogle')
    .addItem('指定主委（主委都進不去時用）', 'rescue')
    .addItem('立即備份', 'weeklyBackup')
    .addToUi();
}
function setup() {
  resetMemo_();
  Object.keys(TABLES).forEach(table_);
  if (!SpreadsheetApp.getActive().getSheetByName('設定')) {
    var s = getSettings_();
    s.term = s.term || (Number(today_().slice(0, 4)) - 1911) + '年度';
    putSettings_(s);
  }
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'weeklyBackup'; });
  if (!has) ScriptApp.newTrigger('weeklyBackup').timeBased().everyWeeks(1).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(4).create();
  if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'dailyMaintain'; })) {
    ScriptApp.newTrigger('dailyMaintain').timeBased().everyDays(1).atHour(5).create();
  }
  if (admins_().length) SpreadsheetApp.getUi().alert('已經設定過了，資料表檢查完成。');
  else rescue();
}
function rescue() {
  resetMemo_();
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('指定主委', '請輸入主委自己的 Google 帳號（例如 someone@gmail.com）。之後用這個帳號在網站登入。', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  var email = clip_(a.getResponseText(), 120).toLowerCase();
  if (!validEmail_(email)) { ui.alert('這不是電子信箱，沒有變更。'); return; }
  var m = live_('members').filter(function (r) { return r.email.toLowerCase() === email; })[0];
  if (m) { m.role = 'admin'; m.active = true; m.pending = false; update_('members', m); }
  else m = insert_('members', { name: email, email: email, role: 'admin', active: true, pending: false });
  log_(null, '指定主委', 'members', m, email);
  ui.alert('完成', email + ' 已經是主委。打開網站 → 右上角「登入」→ 用這個 Google 帳號登入。', ui.ButtonSet.OK);
}
function setGoogle() {
  resetMemo_();
  var ui = SpreadsheetApp.getUi();
  var a = ui.prompt('設定 Google 登入', '請貼上 Google Cloud 的「用戶端編號」（結尾是 .apps.googleusercontent.com）', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  var id = clip_(a.getResponseText(), 200);
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) { ui.alert('格式不對，沒有變更。'); return; }
  prop_('GOOGLE_CLIENT_ID', id);
  ui.alert('已設定。');
}
