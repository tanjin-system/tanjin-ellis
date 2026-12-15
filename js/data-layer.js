// 取代 demo 原本的 loadData()/saveData()/normalize()/defaultData()。
// 設計原則：每個函式做完 Supabase 讀寫後，直接同步更新 state.data 裡對應的物件/陣列，
// 讓呼叫端（render*() 函式）跟 demo 時代一樣，操作完只要 renderContent() 就能看到最新畫面，
// 不需要再手動重新整個載入一次。所有函式失敗時 throw new Error(訊息)，
// 呼叫端沿用 demo 原本 try/catch + alert(err.message) 的寫法即可。
//
// 依賴 index.html 裡原本就有的 ymd()/addDays()/todayStr() 等純函式，請確保載入順序在這之後。

// ---------------- 型別轉換：DB row（snake_case）→ demo 原本的 JS 物件形狀 ----------------

function mapDriver(row) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone || '',
    lineId: row.line_user_id || '',
    accessCode: row.access_code || '',
    forceCodeReset: !!row.force_code_reset,
    status: row.status,
    inactiveAt: row.inactive_at,
    vehicle: { plate: row.vehicle_plate || '', type: row.vehicle_type || '', load: row.vehicle_load ?? '' },
    bank: { bankName: row.bank_name || '', branch: row.bank_branch || '', account: row.bank_account || '', holder: row.bank_holder || '' },
    idNumber: row.id_number || '',
    unionInsured: !!row.union_insured, unionProofPath: row.union_proof_path || '',
    serviceName: row.service_name || '',
    payrollName: row.payroll_name || '',
    idCardPath: row.id_card_path || ''
  };
}

function mapChannel(row) {
  return {
    id: row.id, name: row.name, periodType: row.period_type,
    startDay: row.start_day, endDay: row.end_day, status: row.status,
    formulaType: row.formula_type, rateKm: Number(row.rate_km ?? 0), ratePoint: Number(row.rate_point ?? 0),
    flatAmount: Number(row.flat_amount ?? 0), taxMode: row.tax_mode || 'inclusive',
    accessToken: row.access_token || ''
  };
}

function mapOrigin(row) {
  return { id: row.id, address: row.address, label: row.label || '', status: row.status, lat: row.lat != null ? Number(row.lat) : null, lng: row.lng != null ? Number(row.lng) : null, accessToken: row.access_token || '' };
}

function mapDropPoint(row) {
  return { id: row.id, address: row.address, channelId: row.channel_id, code: row.code || '', status: row.status, allowDuplicate: !!row.allow_duplicate, lat: row.lat != null ? Number(row.lat) : null, lng: row.lng != null ? Number(row.lng) : null, unloadNote: row.unload_note || '', geocodeExact: row.geocode_exact == null ? null : !!row.geocode_exact };
}

function mapRoute(row) {
  const originAddr = row.origins?.address || '';
  const versions = (row.route_versions || [])
    .slice().sort((a, b) => a.start_date.localeCompare(b.start_date))
    .map(v => ({
      id: v.id,
      start: v.start_date,
      end: v.end_date,
      origin: originAddr,
      distanceKm: v.distance_km != null ? Number(v.distance_km) : null,
      driverFare: v.driver_fare != null ? Number(v.driver_fare) : null,
      billingTotal: v.billing_total != null ? Number(v.billing_total) : null,
      billingByChannel: v.billing_by_channel || {},
      extraFees: Array.isArray(v.extra_fees) ? v.extra_fees : [], // 額外固定費（已經加進 billingByChannel／billingTotal 裡，這裡只是記錄「哪一筆是額外加的」，讓畫面能分開顯示、重算時不被蓋掉）
      dropPointIds: (v.route_version_points || [])
        .slice().sort((a, b) => a.sequence_no - b.sequence_no)
        .map(p => p.drop_point_id)
    }));
  return { id: row.id, name: row.name, originAddr, seq: row.seq, shift: row.shift, region: row.region || '', status: row.status || 'active', versions };
}

function mapAssignment(row) {
  const points = (row.assignment_drop_points || []).slice().sort((a, b) => a.sequence_no - b.sequence_no);
  return {
    id: row.id,
    date: row.trip_date,
    routeId: row.route_id,
    driverId: row.driver_id,
    origin: row.origin_snapshot || '',
    fare: Number(row.fare),
    distanceKm: row.distance_km != null ? Number(row.distance_km) : null,
    status: row.status,
    hasIssue: row.has_issue,
    issueNote: row.issue_note || '',
    runNo: row.run_no,
    completedAt: row.completed_at,
    departedAt: row.departed_at || null,
    fareManual: !!row.fare_manual, billingManual: !!row.billing_manual,
    payrollFareSnapshot: row.payroll_fare_snapshot != null ? Number(row.payroll_fare_snapshot) : null,
    extraPay: Number(row.extra_pay || 0),
    paidAmount: Number(row.paid_amount || 0), paidDate: row.paid_date || null, paidMethod: row.paid_method || null,
    paidGroup: row.paid_group || null, paidPeriodStart: row.paid_period_start || null, paidPeriodEnd: row.paid_period_end || null,
    payDueDate: row.pay_due_date || null, payDueNote: row.pay_due_note || '',
    published: row.published !== false,
    billingSnapshot: row.billing_total_snapshot != null ? {
      totalAmount: Number(row.billing_total_snapshot),
      totalPoints: points.length,
      byChannel: row.billing_by_channel_snapshot || {}
    } : null,
    dropPoints: points.map(p => ({
      id: p.id,
      sourceDpId: p.source_drop_point_id,
      address: p.address,
      code: p.code || '',
      channelId: p.channel_id,
      status: p.status,
      photoPath: p.photo_url,
      photo: null,
      photoCleared: p.photo_cleared,
      // 拍主要送達照片那一刻的GPS座標（跟燒進浮水印的同一次定位），用來之後校正
      // drop_points 的地圖座標準確度，見 suggestDropPointCoordCorrections()。
      deliveryLat: p.delivery_lat != null ? Number(p.delivery_lat) : null,
      deliveryLng: p.delivery_lng != null ? Number(p.delivery_lng) : null,
      completedAt: p.completed_at || null,
      issueReason: p.issue_reason || null,
      // 主控在已封存的任務上刪掉這一格的照片時會寫入這個時間戳，不是空的、
      // 而且目前狀態不是completed，代表「等主控處理完、等重新拍照」——
      // 跟夥伴自己選的issue_reason分開記，因為issue_reason有固定選項的
      // check constraint，塞不進去這種系統自動產生的提示文字。
      adminResetAt: p.admin_reset_at || null,
      helperId: p.helper_id || null, helperName: p.helper_name || '', delegationId: p.delegation_id || null, completedBy: p.completed_by || null,
      // 主要送達證明照以外的附加照片/影片（見 assignment_drop_point_media）；
      // url 要另外呼叫 getDropPointPhotoUrls() 才會補上簽名連結，跟 photo 欄位同一套機制。
      media: (p.assignment_drop_point_media || []).map(m => ({ id: m.id, path: m.media_url, type: m.media_type, url: null }))
    }))
  };
}

// 店點顯示用文字：全系統只顯示代號（例如"萬家福桂林店"），不顯示地址，
// 只有「店點資料庫」那個管理頁面本身例外會顯示完整地址。沒設代號的店點
// 才退回顯示地址（沒有別的資訊可顯示）。
function dpLabel(dp) {
  if (!dp) return '';
  return dp.code || dp.address;
}

function mapAdjustment(row) {
  return {
    id: row.id, driverId: row.driver_id, month: row.adjustment_month.slice(0, 7),
    type: row.adjustment_type, amount: Number(row.amount), note: row.note || '',
    date: row.adjustment_date || null
  };
}

// 夥伴代墊申報的類別：加油、車輛保養（資料表沿用 fuel_claims 名稱，category 欄位區分）。
const CLAIM_CATEGORY_LABEL = { fuel: '加油', maintenance: '車輛保養' };

function mapFuelClaim(row) {
  return {
    id: row.id, driverId: row.driver_id, date: row.fuel_date, amount: Number(row.amount),
    invoiceNo: row.invoice_no, status: row.status, adjustmentId: row.adjustment_id || null,
    category: row.category || 'fuel', note: row.note || ''
  };
}

function mapStatement(row) {
  return {
    id: row.id, driverId: row.driver_id, month: row.statement_month.slice(0, 7),
    tripTotal: Number(row.trip_total), adjTotal: Number(row.adj_total), net: Number(row.net_amount),
    incomeType: row.income_type || '',
    withholdTax: !!row.withhold_tax, taxRate: Number(row.tax_rate || 0), taxAmount: Number(row.tax_amount || 0),
    withholdNhi: !!row.withhold_nhi, nhiRate: Number(row.nhi_rate || 0), nhiAmount: Number(row.nhi_amount || 0),
    actualNet: Number(row.actual_net_amount || 0),
    reimbursementAmount: Number(row.reimbursement_amount || 0),
    serviceName: row.service_name || '',
    payMethod: row.pay_method || 'transfer',
    periodStart: row.period_start || null, periodEnd: row.period_end || null, payDate: row.pay_date || null,
    status: row.status, confirmedAt: row.confirmed_at, signedAt: row.signed_at,
    createdAt: row.created_at,
    signatureDataUrl: null, adminAcked: row.admin_acked
  };
}

function mapBillingAdjustment(row) {
  return {
    id: row.id, channelId: row.channel_id, periodStart: row.period_start, periodEnd: row.period_end,
    note: row.note, amount: Number(row.amount),
    // 建立（登打）那天，台灣時間
    createdDate: row.created_at ? new Date(new Date(row.created_at).getTime() + 8*3600*1000).toISOString().slice(0,10) : null
  };
}

function mapAnnouncement(row) {
  return {
    id: row.id, title: row.title, content: row.content, active: row.active,
    audience: row.audience || 'all',
    driverIds: (row.announcement_recipients || []).map(r => r.driver_id),
    createdAt: row.created_at
  };
}

// ---------------- 照片／簽名：Storage 路徑 → 短期有效的可存取連結 ----------------
// 沿用 demo 原本欄位名稱（dp.photo / statement.signatureDataUrl），
// 這樣 index.html 裡 <img src="${dp.photo}"> 這類渲染程式碼完全不用改。

// Supabase Storage 的 createSignedUrls 一次最多收 1000 個路徑，超過會整批被 API 擋掉
// （400 body/paths must NOT have more than 1000 items）——不是我們這邊錯誤處理沒做好，
// 是服務本身的硬性上限，而且是「全部一起失敗」，不是超過的那幾個失敗而已，資料量一大
// （例如一次查好幾個月的歷史任務）就會整批連照片都讀不到。統一切成每批最多1000個分開
// 呼叫、結果照順序合併起來，不管資料量多大都不會再整批炸掉。
async function createSignedUrlsChunked(bucket, paths, expiresIn) {
  const CHUNK = 1000;
  const supabase = getSupabase();
  const results = [];
  for (let i = 0; i < paths.length; i += CHUNK) {
    const chunk = paths.slice(i, i + CHUNK);
    const { data, error } = await supabase.storage.from(bucket).createSignedUrls(chunk, expiresIn);
    if (error) { console.error('取得連結失敗', error.message); results.push(...chunk.map(() => null)); continue; }
    results.push(...data);
  }
  return results;
}

// 2026-11-10：原本這裡是「整批把傳進來的任務裡每一個店點的照片都預先簽好連結」，
// loadAllData() 登入當下會對 14 天窗口內的全部任務呼叫一次——業務量還小的時候不明顯，
// 但送達照片本來就幾乎每個完成的店點都有，14天窗口內的照片數會隨日常配送量直接長大，
// 長到一定規模後，光是登入就要多等好幾秒（量出來的真實數字：2026-11-10 這天 14 天內
// 有1,840張）。改成跟司機身分證/工會證明一樣「點開才要連結」：下面 getDropPointPhotoUrls()
// 只在使用者真的點開某一格要看照片時才呼叫，花費只跟「這一格幾張照片」有關（最多3張），
// 不會再隨系統整體資料量變重；原本整批預先簽好的 resolvePhotoUrls() 已經沒有呼叫端，拿掉。
async function getDropPointPhotoUrls(dp) {
  const items = [];
  if (dp.photoPath) items.push({ path: dp.photoPath, kind: 'main' });
  (dp.media || []).filter(m => m.type === 'image' && m.path).forEach(m => items.push({ path: m.path, kind: 'media', mediaId: m.id }));
  if (!items.length) return [];
  const supabase = getSupabase();
  const { data, error } = await supabase.storage.from('assignment-photos').createSignedUrls(items.map(x => x.path), 300);
  if (error) throw new Error('讀取照片失敗：' + error.message);
  return items.map((item, i) => ({ ...item, url: data[i]?.signedUrl || null }));
}

// 「這一格有沒有照片」要能同步判斷（列表畫面決定要不要顯示「點擊看照片」樣式用），
// 不能等上面那支 async 函式——一律看原始路徑欄位（photoPath / media.path）有沒有值，
// 不依賴連結有沒有被簽過。
function dpHasPhoto(dp) {
  return !!(dp.photoPath || (dp.media || []).some(m => m.type === 'image' && m.path));
}

async function resolveSignatureUrls(statements) {
  const targets = statements.filter(s => s.status === 'signed' || s.status === 'confirmed');
  if (!targets.length) return;
  const data = await createSignedUrlsChunked('signatures', targets.map(s => `${s.id}.png`), 60 * 60 * 24 * 7);
  data.forEach((item, i) => { targets[i].signatureDataUrl = item?.signedUrl || null; });
}

// data URL格式是 data:[mediatype][;base64],data ——逗號永遠是切開「頭部
// 說明」跟「實際資料」的分界，這是規格保證的，不會變。原本用一個很嚴格
// 的正規表達式要求頭部長得剛好是"image/xxx;base64"，結果部分手機（會
// 在mediatype跟base64中間多塞一段例如";charset=binary"）產生的data URL
// 對不上這個嚴格格式，直接被當成「圖片格式錯誤」擋掉上傳——不是照片真
// 的壞掉，是我們自己的格式檢查太嚴格。改成不管頭部塞了什麼，一律照
// 逗號切開來，頭部隨便抓得到image/xxx就用，抓不到就預設當jpeg，一律
// 都收，不再因為頭部格式差一點就整個拒收。
function dataUrlToBytesAndType(dataUrl) {
  const commaIdx = (dataUrl || '').indexOf(',');
  if (commaIdx === -1) throw new Error('圖片格式錯誤');
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = /^data:(image\/[\w.\-]+)/.exec(header);
  const contentType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  return { bytes: Uint8Array.from(atob(base64), c => c.charCodeAt(0)), contentType };
}

// ---------------- 讀取全部資料（取代 loadData()） ----------------

// 任務紀錄只會越堆越多、從來不會清（「資料匯出與封存」要admin手動確認才會刪），
// 每次登入/重新整理都把全部任務連同店點、附加照片一次抓光，資料量只會越來越大、
// 越來越慢——尤其「加入主畫面」模式常被手機系統整個殺掉釋放記憶體，比一般瀏覽器
// 分頁更常從頭冷啟動、更常整批重抓，延遲感特別明顯。
//
// 這個天數要照「系統設計要撐住的規模」訂，不是照「現在資料量看起來夠不夠」訂：
// 目標是100位夥伴、1000+店家同時配送。主控端身份（RLS admin_all policy 是
// using(true)，看得到全部夥伴的資料）在那個規模下，即使窗口只抓14天，換算
// 下來大約還是要抓大幾千筆店點紀錄；抓90天在那個規模下單次登入的JSON會到
// 10幾MB，一定會感覺到卡頓，所以刻意縮到14天，只涵蓋「今日行程/本週期任務清單」
// 這種天天在看的畫面（這兩個畫面另外各自呼叫 ensureAssignmentsRange 確保涵蓋
// 實際顯示的區間，不完全依賴這裡的預設值）。夥伴自己登入時因為 RLS
// （driver_select_own policy 是 driver_id = auth_driver_id()）本來就只看得到
// 自己的任務，不會跟著全系統規模一起變大，14天以外需要的地方（報酬結算、
// 請款結算查舊月份、資料匯出與封存、夥伴歷史班表）都用 ensureAssignmentsRange()
// 按需補抓缺口，不受這個預設窗口大小影響。
const ASSIGNMENTS_WINDOW_DAYS = 14;

// adjustments（薪資調整項）／fuel_claims（加油申報）窗口：這兩張表每筆都是單純的
// 數字/文字欄位，沒有像 assignments 那樣巢狀的店點/照片陣列，不需要抓得像 14 天
// 那麼緊；抓寬鬆一點（1年）確保絕大多數日常操作（查最近幾個月薪資、處理最近的
// 加油申報）都不用觸發補抓，同時還是會隨公司長期營運持續變大的量設個上限。
const ADJUSTMENTS_WINDOW_DAYS = 365;

// 目錄資料（夥伴/通路/任務起點/店點/路線，含路線巢狀的全部版本跟版本店點）
// 幾乎不會變動，但份量是 loadAllData() 裡最大的一塊（尤其是路線，每條都
// 巢狀帶著全部歷史版本）。這裡先查 catalog_meta 這個單一時間戳記（見
// schema.sql PART 9，目錄表格任一張有異動，觸發器就會更新它），跟瀏覽器
// localStorage 存的版本比對——一樣就直接用本地快取，完全跳過這5支查詢；
// 版本查詢本身失敗（例如舊版資料庫還沒跑 migration）就當作沒快取，照原本
// 方式整包重抓，不影響既有行為。
// Supabase(PostgREST) 單次查詢最多回傳 1000 筆（Max Rows），超過會悄悄截斷、不報錯。
// 一個月的任務數已經接近這個量，薪資/請款/首頁利潤如果只抓一頁就會少算，所以所有
// 抓整段任務的查詢都改成這個分頁函式：buildQuery 回傳尚未排序的查詢，這裡依
// trip_date、id 排序後每次抓1000筆，抓到不足一頁為止。
async function fetchAllAssignmentPages(buildQuery) {
  const PAGE = 1000;
  let all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await buildQuery().order('trip_date').order('id').range(from, from + PAGE - 1);
    if (error) return { data: null, error };
    all = all.concat(data || []);
    if (!data || data.length < PAGE) break;
  }
  return { data: all, error: null };
}

// 目錄快取必須依「登入身份」分開存：資料庫權限（RLS）讓夥伴只看得到自己的夥伴資料等，
// 夥伴登入抓回來的目錄是「縮水版」；如果跟主控共用同一份快取，同一個瀏覽器先用夥伴
// 身份測試、再用主控登入，只要目錄版本沒變，主控就會拿到只有1位夥伴的縮水快取，
// 看起來像夥伴資料全部不見（實際資料庫完好）。主控一份，每位夥伴各自一份。
// 版本號碼後綴 v2：舊版（沒分身份）的快取直接作廢，不再被讀取。
// ---- 夥伴帳號可讀欄位白名單（資料庫端同樣只開放這些欄位，見 schema.sql PART 33）----
// 請款金額、費率、夥伴費用（路線版本）、客戶連結金鑰等敏感欄位只有主控讀得到；夥伴端查詢一律明確列欄位，
// 不能用 select('*')，否則會因為沒權限的欄位整個查詢失敗。新增欄位預設不給夥伴，需要時要同步加到這裡與資料庫權限。
const ASSIGNMENT_COLS_PARTNER = 'id,trip_date,route_id,driver_id,run_no,origin_snapshot,fare,distance_km,status,has_issue,issue_note,completed_at,payroll_fare_snapshot,created_at,extra_pay,paid_amount,paid_date,paid_method,paid_group,paid_period_start,paid_period_end,pay_due_date,pay_due_note,published,departed_at,fare_manual';
const CHANNEL_COLS_PARTNER = 'id,name,period_type,start_day,end_day,status,formula_type,tax_mode,created_at';
const ROUTE_VERSION_COLS_PARTNER = 'id,route_id,start_date,end_date,created_at,distance_km';
function assignmentSelect() {
  return (state.role === 'admin' ? '*' : ASSIGNMENT_COLS_PARTNER) + ', assignment_drop_points(*, assignment_drop_point_media(*))';
}

function catalogCacheSuffix() {
  const driverId = state.role === 'driver' ? (state.activeDriverId || 'unknown') : null;
  return driverId ? `driver_${driverId}` : 'admin';
}
// v4 起快取拆成 5 類（drivers/channels/origins/dropPoints/routes）各自獨立一把 key，
// 不再是一個combined blob——見 schema.sql PART 39：改一條路線不該連帶讓司機/通路/
// 起點/店點的快取也一起失效。part 是這 5 個字串之一。
const CATALOG_PARTS = ['drivers', 'channels', 'origins', 'dropPoints', 'routes'];
const CATALOG_VERSION_COL = { drivers: 'drivers_version', channels: 'channels_version', origins: 'origins_version', dropPoints: 'drop_points_version', routes: 'routes_version' };
const catalogCacheKey = (part) => `fleet_catalog_cache_v4_${part}_${catalogCacheSuffix()}`;
const catalogVersionKey = (part) => `fleet_catalog_version_v4_${part}_${catalogCacheSuffix()}`;

async function loadAllData() {
  const supabase = getSupabase();
  // 清掉舊版（沒分身份）的目錄快取，避免佔著空間；新版快取用不同的 key，不受影響。
  try { localStorage.removeItem('fleet_catalog_cache_v1'); localStorage.removeItem('fleet_catalog_version_v1'); } catch (e) { /* 忽略 */ }
  // v2 快取裡存有完整的通路費率／路線版本金額，改成白名單欄位後一律作廢並刪除（夥伴手機上不該再留著）
  try { Object.keys(localStorage).filter(k => /^fleet_catalog_(cache|version)_v2_/.test(k)).forEach(k => localStorage.removeItem(k)); } catch (e) { /* 忽略 */ }
  // v3 是拆成 5 類之前的「整包合併存一個 blob」格式，跟 v4 的 key 結構不相容，清掉釋放空間。
  try { Object.keys(localStorage).filter(k => /^fleet_catalog_(cache|version)_v3_/.test(k)).forEach(k => localStorage.removeItem(k)); } catch (e) { /* 忽略 */ }

  // 安全性修補：settings 表（含 admin_pin）依 schema.sql 設計刻意「只有 app_admin 能碰，
  // app_driver 完全不可見」，故意不 grant app_driver 任何權限，避免夥伴讀到明文主控PIN。
  // 但這代表夥伴身份查 settings 一定會收到 permission denied 錯誤——原本這裡不分身份
  // 都查，會讓下面的 for...throw 直接把夥伴的整個 loadAllData() 打斷，夥伴端因此完全
  // 無法登入使用。改成只有 admin 才查 settings，夥伴端用空殼帶過即可（夥伴端本來就
  // 沒有任何畫面會用到 adminPin）。
  const isAdmin = state.role === 'admin';
  const assignmentsWindowStart = ymd(addDays(todayStr(), -ASSIGNMENTS_WINDOW_DAYS));
  // adjustments／fuel_claims 不像 assignments 有巢狀的店點/照片陣列，單筆資料很小，
  // 不需要 assignments 那麼緊的窗口；但主控身份看得到全系統所有夥伴的資料（RLS
  // admin_all 是 using(true)），公司長期營運下去這兩張表還是會一直變大，所以一樣
  // 照「預設抓近期＋要查更早的資料才按需補抓」處理，窗口抓寬鬆一點（1年）即可，
  // 見 ensureAdjustmentsRange()／ensureFuelClaimsRange()。
  // statements 沒有照做同一套：主控「勞報單」頁預設就會列出「各夥伴全部月份」
  // 的完整列表（找出歷史哪個月有缺單、有沒有結清是這頁的核心用途），窗口化之後
  // 這個清單要嘛要另外做「按需補抓全部」、要嘛會漏掉舊資料，兩種都沒有實質
  // 省到東西，所以 statements 维持整包查詢。billing_adjustments 是以「通路」
  // （全系統不到10個）而不是「夥伴」為單位累積，資料量本來就小，也不需要窗口化。
  const adjustmentsWindowStart = ymd(addDays(todayStr(), -ADJUSTMENTS_WINDOW_DAYS));
  const fuelClaimsWindowStart = ymd(addDays(todayStr(), -ADJUSTMENTS_WINDOW_DAYS));

  // 2026-11-10 量到的真實數字：catalog_meta 版本比對原本自己 await 完才開始問別的，
  // 但它跟下面這些查詢完全沒有先後依賴——唯一依賴 catalog_meta 結果的是「目錄5類要
  // 不要用快取」，所以只把目錄那5類延後，這些完全獨立的查詢提早用 Promise.all 同時
  // 發出去，讓 catalog_meta 的網路來回時間跟它們重疊，不要整段變成純加法。
  const queries = {
    ...(isAdmin ? { settingsRes: supabase.from('settings').select('*').eq('id', 1).maybeSingle() } : {}),
    assignmentsRes: fetchAllAssignmentPages(() => supabase.from('assignments').select(assignmentSelect()).gte('trip_date', assignmentsWindowStart)),
    adjustmentsRes: supabase.from('adjustments').select('*').gte('adjustment_month', adjustmentsWindowStart),
    statementsRes: supabase.from('statements').select('*'),
    // billing_adjustments 只 grant app_admin，夥伴身份查會 permission denied，只有 admin 才查。
    ...(isAdmin ? { billingAdjustmentsRes: supabase.from('billing_adjustments').select('*').order('created_at') } : {}),
    // 公告：admin/driver 都能查，driver 只查得到 active=true 的（RLS擋掉下架的），
    // 不需要另外分身份寫兩個查詢。
    announcementsRes: supabase.from('announcements').select('*, announcement_recipients(driver_id)').order('created_at', { ascending: false }),
    // 夥伴加油申報：夥伴只查得到自己的（RLS），主控看全部。
    fuelClaimsRes: supabase.from('fuel_claims').select('*').gte('fuel_date', fuelClaimsWindowStart).order('fuel_date', { ascending: false })
  };
  const independentKeys = Object.keys(queries);
  // 這一行讓上面那些查詢立刻同時開始送出去（Promise.all 建立當下就會對每一個觸發），
  // 不等 catalog_meta 查完才動；metaPromise 同一時間也一起送出去，不用先後等。
  const independentPromise = Promise.all(Object.values(queries));
  const metaPromise = supabase.from('catalog_meta')
    .select('drivers_version, channels_version, origins_version, drop_points_version, routes_version').eq('id', 1).maybeSingle();

  // 目錄資料（drivers/channels/origins/dropPoints/routes）5 類各自獨立比對版本號、各自決定
  // 要不要用快取——改一條路線只會讓 routes 這一類重抓，其他 4 類繼續吃本機快取。
  // cachedParts[part] 有值＝這一類直接用快取，不用查資料庫；remoteVersions[part] 存遠端版本號，
  // 不管有沒有用到快取都要記住，等一下決定要不要寫回本機快取時會用到。
  let cachedParts = {};
  let remoteVersions = {};
  try {
    const { data: meta, error: metaErr } = await metaPromise;
    if (!metaErr && meta) {
      CATALOG_PARTS.forEach(part => {
        const remoteV = meta[CATALOG_VERSION_COL[part]];
        if (!remoteV) return;
        remoteVersions[part] = remoteV;
        if (remoteV === localStorage.getItem(catalogVersionKey(part))) {
          const cachedJson = localStorage.getItem(catalogCacheKey(part));
          if (cachedJson) { try { cachedParts[part] = JSON.parse(cachedJson); } catch (e) { /* 壞掉的快取當作沒有 */ } }
        }
      });
    }
  } catch (e) { /* 版本比對只是加速用，任何失敗都當作沒快取，退回正常整包重抓 */ }

  const catalogQueries = {
    ...(cachedParts.drivers ? {} : { driversRes: supabase.from('drivers').select('*').order('created_at') }),
    ...(cachedParts.channels ? {} : { channelsRes: supabase.from('channels').select(isAdmin ? '*' : CHANNEL_COLS_PARTNER).order('created_at') }),
    ...(cachedParts.origins ? {} : { originsRes: supabase.from('origins').select('*').order('created_at') }),
    ...(cachedParts.dropPoints ? {} : { dropPointsRes: supabase.from('drop_points').select('*').order('created_at') }),
    ...(cachedParts.routes ? {} : { routesRes: supabase.from('routes').select('*, origins(address), route_versions(' + (isAdmin ? '*' : ROUTE_VERSION_COLS_PARTNER) + ', route_version_points(*))') })
  };
  const catalogKeys = Object.keys(catalogQueries);
  const [independentResults, catalogResults] = await Promise.all([independentPromise, Promise.all(Object.values(catalogQueries))]);

  const byKey = {};
  independentKeys.forEach((k, i) => { byKey[k] = independentResults[i]; });
  catalogKeys.forEach((k, i) => { byKey[k] = catalogResults[i]; });
  for (const [label, res] of Object.entries(byKey)) {
    if (res.error) throw new Error(`載入 ${label} 失敗：${res.error.message}`);
  }

  const data = {
    settings: { adminPin: byKey.settingsRes?.data?.admin_pin || '', lastBackupAt: byKey.settingsRes?.data?.last_backup_at || null, warroomConfig: byKey.settingsRes?.data?.warroom_config || null, warroomToken: byKey.settingsRes?.data?.warroom_token || null },
    drivers: cachedParts.drivers || (byKey.driversRes.data || []).map(mapDriver),
    channels: cachedParts.channels || (byKey.channelsRes.data || []).map(mapChannel),
    origins: cachedParts.origins || (byKey.originsRes.data || []).map(mapOrigin),
    dropPoints: cachedParts.dropPoints || (byKey.dropPointsRes.data || []).map(mapDropPoint),
    routes: cachedParts.routes || (byKey.routesRes.data || []).map(mapRoute),
    assignments: (byKey.assignmentsRes.data || []).map(mapAssignment),
    assignmentsWindowStart,
    adjustments: (byKey.adjustmentsRes.data || []).map(mapAdjustment),
    adjustmentsWindowStart,
    statements: (byKey.statementsRes.data || []).map(mapStatement),
    billingAdjustments: (byKey.billingAdjustmentsRes?.data || []).map(mapBillingAdjustment),
    announcements: (byKey.announcementsRes.data || []).map(mapAnnouncement),
    fuelClaims: (byKey.fuelClaimsRes.data || []).map(mapFuelClaim),
    fuelClaimsWindowStart
  };

  // 剛才真的重抓過、而且有拿到遠端版本號的那幾類，才把這次抓到的資料連同版本寫回本地快取，
  // 下次登入版本沒變就吃得到；本來就是用快取的那幾類不用重寫（內容沒變，寫了也是白工）。
  // 寫入失敗（例如瀏覽器localStorage被塞滿）不影響正常運作，純粹放棄這一類的快取，
  // 下次登入照樣會走一樣的判斷、不會壞掉。
  CATALOG_PARTS.forEach(part => {
    if (cachedParts[part] || !remoteVersions[part]) return;
    try {
      localStorage.setItem(catalogVersionKey(part), remoteVersions[part]);
      localStorage.setItem(catalogCacheKey(part), JSON.stringify(data[part]));
    } catch (e) { /* 忽略快取寫入失敗 */ }
  });

  await resolveSignatureUrls(data.statements);
  return data;
}

// 補抓 loadAllData() 預設時間窗口之外、更早的任務資料（見 ASSIGNMENTS_WINDOW_DAYS
// 說明），只補「要求的日期」到「目前已載入的最早日期」這一段缺口，抓回來的資料
// 直接併入 state.data.assignments（依 id 去重，正常不會重疊），並把
// assignmentsWindowStart 往前推——之後再查更早的日期，缺口只會越補越小，
// 不會整批重抓。startDate 已經在目前已載入範圍內時直接跳過，不打資料庫。
async function ensureAssignmentsRange(startDate) {
  if (!startDate) return;
  const windowStart = state.data.assignmentsWindowStart;
  if (!windowStart || startDate >= windowStart) return;
  const supabase = getSupabase();
  const { data, error } = await fetchAllAssignmentPages(() => supabase
    .from('assignments')
    .select(assignmentSelect())
    .gte('trip_date', startDate)
    .lt('trip_date', windowStart));
  if (error) throw new Error('讀取較早的任務資料失敗：' + error.message);
  const extra = (data || []).map(mapAssignment);
  const existingIds = new Set(state.data.assignments.map(a => a.id));
  extra.forEach(a => { if (!existingIds.has(a.id)) state.data.assignments.push(a); });
  state.data.assignments.sort((a, b) => a.date.localeCompare(b.date));
  state.data.assignmentsWindowStart = startDate;
}

// 補抓 adjustments 窗口（見 ADJUSTMENTS_WINDOW_DAYS）之外更早的薪資調整項，道理
// 跟 ensureAssignmentsRange() 一樣：只補缺口、依 id 去重併入、窗口往前推。
async function ensureAdjustmentsRange(startDate) {
  if (!startDate) return;
  const windowStart = state.data.adjustmentsWindowStart;
  if (!windowStart || startDate >= windowStart) return;
  const supabase = getSupabase();
  const { data, error } = await supabase.from('adjustments').select('*')
    .gte('adjustment_month', startDate).lt('adjustment_month', windowStart);
  if (error) throw new Error('讀取較早的薪資調整項失敗：' + error.message);
  const extra = (data || []).map(mapAdjustment);
  const existingIds = new Set(state.data.adjustments.map(a => a.id));
  extra.forEach(a => { if (!existingIds.has(a.id)) state.data.adjustments.push(a); });
  state.data.adjustmentsWindowStart = startDate;
}

// 補抓 fuel_claims 窗口之外更早的加油申報，同上述模式。
async function ensureFuelClaimsRange(startDate) {
  if (!startDate) return;
  const windowStart = state.data.fuelClaimsWindowStart;
  if (!windowStart || startDate >= windowStart) return;
  const supabase = getSupabase();
  const { data, error } = await supabase.from('fuel_claims').select('*')
    .gte('fuel_date', startDate).lt('fuel_date', windowStart);
  if (error) throw new Error('讀取較早的加油申報失敗：' + error.message);
  const extra = (data || []).map(mapFuelClaim);
  state.data.fuelClaims = state.data.fuelClaims || [];
  const existingIds = new Set(state.data.fuelClaims.map(f => f.id));
  extra.forEach(f => { if (!existingIds.has(f.id)) state.data.fuelClaims.push(f); });
  state.data.fuelClaimsWindowStart = startDate;
}

// 首頁待著不動時的背景自動刷新（見 index.html refreshHomeDataIfIdle）原本是
// 每25秒重新呼叫整支 loadAllData()——連夥伴/通路/任務起點/路線（含每條路線的
// 全部版本與版本店點）這些幾乎不會變動的目錄資料也一起重抓一次。在100位
// 夥伴同時上線的規模下，這代表每25秒就有100個並發連線各自重抓一次幾乎相同
// 的目錄資料，是完全不必要的資料庫負擔。首頁背景刷新真正需要跟上即時狀態
// 的只有任務資料（請款-薪資即時利潤、今日尚未配送完成），改成只重新抓「這個
// 範圍內」的任務、直接整段覆蓋（不是像 ensureAssignmentsRange 那樣只補缺口，
// 這裡要的是最新狀態，即使範圍已經載入過也要覆蓋成最新的），範圍外的資料
// 完全不動。
async function refreshAssignmentsRange(start, end) {
  const supabase = getSupabase();
  const { data, error } = await fetchAllAssignmentPages(() => supabase
    .from('assignments')
    .select(assignmentSelect())
    .gte('trip_date', start)
    .lte('trip_date', end));
  if (error) throw new Error('重新整理任務資料失敗：' + error.message);
  const fresh = (data || []).map(mapAssignment);
  const outsideRange = state.data.assignments.filter(a => a.date < start || a.date > end);
  state.data.assignments = outsideRange.concat(fresh).sort((a, b) => a.date.localeCompare(b.date));
  if (!state.data.assignmentsWindowStart || start < state.data.assignmentsWindowStart) {
    state.data.assignmentsWindowStart = start;
  }
}

// 報酬結算／請款結算／資料匯出這三個純報表畫面（只讀，不像週期任務清單還要點格子
// 編輯/指派）改成完全不碰 state.data.assignments 共用陣列，查詢當下直接跟
// 資料庫要「這次剛好需要的那一段」，用完就丟（存在呼叫端自己的區域變數，
// 不寫回 state）。這樣畫面停留期間不管查的區間多大，都不會拖到其他任何
// 畫面的效能，也不需要另外用 trimAssignmentsToBaseWindow 收尾。
async function fetchAssignmentsInRange(start, end) {
  const supabase = getSupabase();
  const { data, error } = await fetchAllAssignmentPages(() => supabase
    .from('assignments')
    .select(assignmentSelect())
    .gte('trip_date', start)
    .lte('trip_date', end));
  if (error) throw new Error('讀取任務資料失敗：' + error.message);
  return (data || []).map(mapAssignment);
}

// ensureAssignmentsRange() 只會往前補資料、從不清掉，如果放著不管，一個
// 主控在同一個session裡多查幾次舊月份薪資、舊區間請款、舊週期任務清單，
// state.data.assignments 會一路累積下去——100夥伴/1000店規模下，查個
// 5、6次舊資料累積起來的量，跟直接抓90天窗口一樣重，等於繞了一圈又
// 繞回原本要解決的問題。查歷史資料本身完全合理（要用就是要能查到），
// 但查完離開那個畫面後，不該一直占用著拖慢其他所有畫面的篩選/掃描
// 效能。這裡把 state.data.assignments 縮回「日常操作真的需要」的基本
// 窗口（今日行程/週期任務清單當週用），離開報酬結算/請款結算/資料匯出/週期任務清單
// 這些「查歷史資料」的分頁時呼叫（見 index.html goTab()），下次要查
// 別的舊資料時 ensureAssignmentsRange() 會重新按需補抓，不影響查詢
// 本身，只是不讓查過的舊資料一直賴著不走。
function trimAssignmentsToBaseWindow() {
  const baseStart = ymd(addDays(todayStr(), -ASSIGNMENTS_WINDOW_DAYS));
  state.data.assignments = state.data.assignments.filter(a => a.date >= baseStart);
  state.data.assignmentsWindowStart = baseStart;
}

async function fetchAssignment(id) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('assignments').select(assignmentSelect()).eq('id', id).single();
  if (error) throw new Error('讀取任務失敗：' + error.message);
  const assignment = mapAssignment(data);
  return assignment;
}

// ---------------- 夥伴 ----------------

// 夥伴登入代碼：6 位數字（用瀏覽器的安全亂數）。舊版 4 碼太容易被猜到，登入時會被要求換成 6 碼以上。
function randomAccessCode() {
  const a = new Uint32Array(1); crypto.getRandomValues(a);
  return String(100000 + (a[0] % 900000));
}

async function createDriver(input) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('drivers').insert({
    name: input.name, phone: input.phone || null, line_user_id: input.lineId || null,
    access_code: randomAccessCode(),
    vehicle_plate: input.plate || null, vehicle_type: input.vtype || null, vehicle_load: input.vload || null,
    bank_name: input.bankName || null, bank_branch: input.branch || null,
    bank_account: input.account || null, bank_holder: input.holder || null,
    id_number: input.idNumber || null,
    status: input.status || 'active'
  }).select().single();
  if (error) throw new Error('新增夥伴失敗：' + error.message);
  const driver = mapDriver(data);
  state.data.drivers.push(driver);
  return driver;
}

async function regenerateDriverAccessCode(driverId) {
  const supabase = getSupabase();
  const newCode = randomAccessCode();
  const { data, error } = await supabase.from('drivers').update({ access_code: newCode, force_code_reset: true }).eq('id', driverId).select().single();
  if (error) throw new Error('重新產生代碼失敗：' + error.message);
  const driver = state.data.drivers.find(d => d.id === driverId);
  if (driver) { driver.accessCode = data.access_code; driver.forceCodeReset = true; }
}

// 夥伴自己設定新的登入代碼（首次登入，或主控重新產生代碼後）：
// 只有本人（driver_id 來自 JWT）能改自己這一列的 access_code/force_code_reset，
// 改完就把 force_code_reset 清成 false，之後登入不會再被強制要求重設。
async function changeMyAccessCode(driverId, newCode) {
  if (!/^[A-Za-z0-9]{6,12}$/.test(String(newCode))) throw new Error('新代碼請設定 6～12 碼，只能用數字與英文字母');
  const supabase = getSupabase();
  const { data, error } = await supabase.from('drivers')
    .update({ access_code: newCode, force_code_reset: false })
    .eq('id', driverId).select().single();
  if (error) {
    if (error.code === '23505') throw new Error('這組代碼已經有人使用，請換一組。');
    throw new Error('設定新代碼失敗：' + error.message);
  }
  const driver = state.data.drivers.find(d => d.id === driverId);
  if (driver) { driver.accessCode = data.access_code; driver.forceCodeReset = false; }
}

async function deleteOrDeactivateDriver(driverId) {
  const referenced = state.data.assignments.some(a => a.driverId === driverId);
  const supabase = getSupabase();
  if (referenced) {
    const inactiveAt = new Date().toISOString();
    const { error } = await supabase.from('drivers').update({ status: 'inactive', inactive_at: inactiveAt }).eq('id', driverId);
    if (error) throw new Error('停用夥伴失敗：' + error.message);
    const driver = state.data.drivers.find(d => d.id === driverId);
    if (driver) { driver.status = 'inactive'; driver.inactiveAt = inactiveAt; }
    return 'deactivated';
  }
  const { error } = await supabase.from('drivers').delete().eq('id', driverId);
  if (error) throw new Error('刪除夥伴失敗：' + error.message);
  state.data.drivers = state.data.drivers.filter(d => d.id !== driverId);
  return 'deleted';
}

// 夥伴端「我的資料」頁可編輯欄位（跟 schema.sql 裡 app_driver 的欄位權限一致）
async function updateDriverProfile(driverId, fields) {
  const payload = {};
  if ('name' in fields) payload.name = fields.name || null;
  if ('status' in fields) payload.status = fields.status || 'active';
  if ('phone' in fields) payload.phone = fields.phone || null;
  if ('lineId' in fields) payload.line_user_id = fields.lineId || null;
  if ('plate' in fields) payload.vehicle_plate = fields.plate || null;
  if ('vtype' in fields) payload.vehicle_type = fields.vtype || null;
  if ('vload' in fields) payload.vehicle_load = fields.vload || null;
  if ('bankName' in fields) payload.bank_name = fields.bankName || null;
  if ('branch' in fields) payload.bank_branch = fields.branch || null;
  if ('account' in fields) payload.bank_account = fields.account || null;
  if ('holder' in fields) payload.bank_holder = fields.holder || null;
  if ('idNumber' in fields) payload.id_number = fields.idNumber || null;
  // 職業工會欄位只有主控（admin）能改，夥伴端欄位權限（schema.sql）沒有開放這兩欄。
  if ('unionInsured' in fields) payload.union_insured = !!fields.unionInsured;
  if ('unionProofPath' in fields) payload.union_proof_path = fields.unionProofPath || null;
  // 勞報單勞務名稱（空白＝用預設）：只有主控能改，月結確認時才凍結進 statements.service_name。
  if ('serviceName' in fields) payload.service_name = (fields.serviceName || '').trim() || null;
  // 勞報單「所得人姓名」覆蓋（空白＝用銀行戶名）：只有主控能改，戶名不是夥伴本人時
  // （例如帳戶是家人代收）用這欄填夥伴本人法定姓名，勞報單才會跟身分證字號對得起來。
  if ('payrollName' in fields) payload.payroll_name = (fields.payrollName || '').trim() || null;
  const supabase = getSupabase();
  const { data, error } = await supabase.from('drivers').update(payload).eq('id', driverId).select().single();
  if (error) throw new Error('更新資料失敗：' + error.message);
  const idx = state.data.drivers.findIndex(d => d.id === driverId);
  if (idx >= 0) state.data.drivers[idx] = mapDriver(data);
}

// ---------------- 通路 ----------------

function channelPayload(input) {
  return {
    name: input.name, period_type: input.periodType, start_day: input.startDay,
    end_day: input.periodType === 'custom' ? input.endDay : null,
    formula_type: input.formulaType, rate_km: input.rateKm, rate_point: input.ratePoint, flat_amount: input.flatAmount,
    tax_mode: input.taxMode || 'inclusive'
  };
}

async function createChannel(input) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('channels').insert({ ...channelPayload(input), status: 'active' }).select().single();
  if (error) throw new Error('新增通路失敗：' + error.message);
  const channel = mapChannel(data);
  state.data.channels.push(channel);
  return channel;
}

async function updateChannel(channelId, input) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('channels').update(channelPayload(input)).eq('id', channelId).select().single();
  if (error) throw new Error('更新通路失敗：' + error.message);
  const idx = state.data.channels.findIndex(c => c.id === channelId);
  if (idx >= 0) state.data.channels[idx] = mapChannel(data);
}

// 這個通路有沒有被店點或（記憶體裡的）任務用過；用過就只能「停用」，不能刪除。
function channelInUse(channelId) {
  return state.data.dropPoints.some(dp => dp.channelId === channelId) ||
    state.data.assignments.some(a => a.dropPoints.some(dp => dp.channelId === channelId));
}
// 停用／恢復使用：歷史店點、任務、請款紀錄全部保留；停用後新增店點不能再選這個通路、首頁不再提醒它的請款週期。
async function setChannelStatus(channelId, status) {
  if (!['active', 'inactive'].includes(status)) throw new Error('狀態不正確');
  const supabase = getSupabase();
  const { error } = await supabase.from('channels').update({ status }).eq('id', channelId);
  if (error) throw new Error((status === 'inactive' ? '停用' : '恢復') + '通路失敗：' + error.message);
  const ch = state.data.channels.find(c => c.id === channelId);
  if (ch) ch.status = status;
}
async function deleteOrDeactivateChannel(channelId) {
  const supabase = getSupabase();
  if (channelInUse(channelId)) {
    await setChannelStatus(channelId, 'inactive');
    return 'deactivated';
  }
  const { error } = await supabase.from('channels').delete().eq('id', channelId);
  if (error) {
    // 記憶體裡只有近期任務，更早的歷史任務可能還引用這個通路：資料庫會擋下刪除（外鍵），改成停用保留歷史。
    if (error.code === '23503' || /foreign key|violates/i.test(error.message || '')) {
      await setChannelStatus(channelId, 'inactive');
      return 'deactivated';
    }
    throw new Error('刪除通路失敗：' + error.message);
  }
  state.data.channels = state.data.channels.filter(c => c.id !== channelId);
  return 'deleted';
}

// 客戶專屬瀏覽網頁用的權杖：一長串隨機亂碼，知道網址（含這組權杖）就能看，
// 不需要帳號密碼。可以重新產生（會讓舊連結失效，例如合作終止或連結外流時用）。
async function regenerateChannelAccessToken(channelId) {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24))).map(b => b.toString(16).padStart(2, '0')).join('');
  const supabase = getSupabase();
  const { error } = await supabase.from('channels').update({ access_token: token }).eq('id', channelId);
  if (error) throw new Error('產生客戶連結失敗：' + error.message);
  const ch = state.data.channels.find(c => c.id === channelId);
  if (ch) ch.accessToken = token;
  return token;
}

// ---------------- 任務起點 ----------------

async function createOrigin(input) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('origins').insert({ address: input.address, label: input.label || null, status: 'active' }).select().single();
  if (error) throw new Error('新增任務起點失敗：' + error.message);
  const origin = mapOrigin(data);
  state.data.origins.push(origin);
  return origin;
}

// 路線名稱（例如「三洋工業零件中心 第一車 上午」）是新增路線當下把任務起點
// 名稱直接寫死存成文字，不會跟著任務起點改名自動更新——如果只改 origins
// 這張表，底下已存在的路線名稱會卡在改名前的舊字，變成到處都看得到卻
// 改不掉的舊名字（夥伴端、週期任務清單、請款結算、報酬結算配送明細都顯示路線
// 名稱）。所以任務起點改名時，這裡一併把底下每一條路線的名稱依「現在的
// label＋自己的 seq/shift」重新組一次、寫回去，不是只把舊字串換成新字串
// ——這樣不管路線名稱原本是用哪個舊名組出來的，改完都保證跟任務起點同步。
async function updateOrigin(originId, input) {
  const supabase = getSupabase();
  const prevOrigin = state.data.origins.find(o => o.id === originId);
  const payload = { address: input.address, label: input.label || null };
  if (prevOrigin && prevOrigin.address !== input.address) { payload.lat = null; payload.lng = null; } // 地址改了，舊座標作廢
  const { data, error } = await supabase.from('origins').update(payload).eq('id', originId).select().single();
  if (error) throw new Error('更新任務起點失敗：' + error.message);
  const origin = mapOrigin(data);
  const idx = state.data.origins.findIndex(o => o.id === originId);
  if (idx >= 0) state.data.origins[idx] = origin;

  const { data: routeRows, error: routesErr } = await supabase.from('routes').select('id, seq, shift').eq('origin_id', originId);
  if (routesErr) throw new Error('讀取路線失敗：' + routesErr.message);
  const label = origin.label || origin.address;
  for (const r of routeRows || []) {
    const newName = `${label} ${r.seq} ${r.shift === 'AM' ? '上午' : '下午'}`;
    const { error: renameErr } = await supabase.from('routes').update({ name: newName }).eq('id', r.id);
    if (renameErr) throw new Error('同步路線名稱失敗：' + renameErr.message);
    const localRoute = state.data.routes.find(x => x.id === r.id);
    if (localRoute) localRoute.name = newName;
  }
}

async function deleteOrDeactivateOrigin(originId) {
  const origin = state.data.origins.find(o => o.id === originId);
  const referenced = origin && state.data.routes.some(r => r.originAddr === origin.address);
  const supabase = getSupabase();
  if (referenced) {
    const { error } = await supabase.from('origins').update({ status: 'inactive' }).eq('id', originId);
    if (error) throw new Error('停用任務起點失敗：' + error.message);
    origin.status = 'inactive';
    return 'deactivated';
  }
  const { error } = await supabase.from('origins').delete().eq('id', originId);
  if (error) throw new Error('刪除任務起點失敗：' + error.message);
  state.data.origins = state.data.origins.filter(o => o.id !== originId);
  return 'deleted';
}

// 任務起點專屬查詢連結（唯讀，給起點自己看目前生效的車次與店點順序，不含金額）：
// 跟客戶連結（channels.access_token／regenerateChannelAccessToken）同一套做法。
async function regenerateOriginAccessToken(originId) {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24))).map(b => b.toString(16).padStart(2, '0')).join('');
  const supabase = getSupabase();
  const { error } = await supabase.from('origins').update({ access_token: token }).eq('id', originId);
  if (error) throw new Error('產生查詢連結失敗：' + error.message);
  const og = state.data.origins.find(o => o.id === originId);
  if (og) og.accessToken = token;
  return token;
}

// ---------------- 地圖座標（地址轉座標、儲存） ----------------
// 地址轉座標用 OpenStreetMap 的 Nominatim（免費、不用金鑰、請求直接從瀏覽器送出，不經過 Supabase，不佔資料庫流量）。
// 規則是每秒最多一次請求，所以一次補齊很多家店會花幾分鐘；做過的會存進資料庫，之後不用再查。
async function geocodeAddress(addr) {
  const tries = [];
  const clean = (addr || '').replace(/\s+/g, '').replace(/^台灣/, '');
  tries.push(clean);
  tries.push(clean.replace(/\d+樓.*$/, '').replace(/之\d+號/, '號')); // 去掉樓層、之幾
  const roadOnly = clean.replace(/\d+(之\d+)?號.*$/, '');
  if (roadOnly && roadOnly !== clean) tries.push(roadOnly);   // 找不到門牌，退而求其次用路段
  for (const q of [...new Set(tries)]) {
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=tw&accept-language=zh-TW&q=' + encodeURIComponent(q));
      if (r.ok) {
        const j = await r.json();
        if (j && j[0]) return { lat: Number(j[0].lat), lng: Number(j[0].lon), exact: q === clean };
      }
    } catch (e) { /* 換下一種寫法 */ }
    await new Promise(res => setTimeout(res, 1100));
  }
  return null;
}
async function saveDropPointCoord(dpId, lat, lng, exact) {
  const supabase = getSupabase();
  const { error } = await supabase.from('drop_points').update({ lat, lng }).eq('id', dpId);
  if (error) throw new Error('儲存座標失敗：' + error.message);
  const dp = state.data.dropPoints.find(x => x.id === dpId);
  if (dp) { dp.lat = lat; dp.lng = lng; }
  // geocode_exact 記錄這次座標是不是真的對到完整門牌（見PART 43）：之後店點
  // 涵蓋檢查面板會把exact===false的店列出來，提醒要用Google地圖人工覆查——
  // 這欄位是PART 43才加的，資料庫還沒跑過那段migration時這裡會更新失敗，
  // 但座標本身已經存成功了，不應該讓這個附加標記的失敗擋住整個儲存動作。
  if (exact !== undefined) {
    try {
      const { error: e2 } = await supabase.from('drop_points').update({ geocode_exact: exact }).eq('id', dpId);
      if (!e2 && dp) dp.geocodeExact = exact;
    } catch (e) { /* 欄位還沒建立，忽略，等migration跑過就會正常 */ }
  }
}
// 卸貨備註：跟著店本身走的共用筆記（見schema PART 40），任何司機都能補寫，
// 不是單趟任務的欄位，所以直接存回 drop_points，不是 assignment_drop_points。
async function saveUnloadNote(dpId, note) {
  const supabase = getSupabase();
  const { error } = await supabase.from('drop_points').update({ unload_note: note || null }).eq('id', dpId);
  if (error) throw new Error('儲存卸貨備註失敗：' + error.message);
  const dp = state.data.dropPoints.find(x => x.id === dpId);
  if (dp) dp.unloadNote = note || '';
}
// 地圖座標自動校正：用司機拍照當下的GPS座標（跟燒進浮水印同一份定位）跟
// drop_points目前的座標比對——同一家店如果已經累積夠多次送達座標、且一致
// 偏離目前座標超過門檻，代表目前座標（地址反查出來的）可能本來就不準，
// 直接用送貨座標的中位數校正掉，不用主控逐筆確認（純粹提升地圖/導航精準度，
// 跟計價公式無關——里程/費用是主控按「採用地圖里程」當下寫入的快照，不會
// 被座標變動連動改掉，見schema PART 40的說明）。開啟店點資料庫頁面時機會性
// 執行一次，不是背景排程（這個系統本來就沒有後端排程基礎設施）。
// 注意：state.data.assignments 可能只載入了近期窗口（見ASSIGNMENTS_WINDOW_DAYS），
// 不是全部歷史——這個函式本來就是「機會性、愈用愈準」，不要求一次看到全部資料。
const COORD_CORRECTION_MIN_SAMPLES = 5;
const COORD_CORRECTION_THRESHOLD_KM = 0.1; // 100公尺，跟使用者討論時定的門檻一致
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371, r = x => x * Math.PI / 180;
  const dLat = r(lat2 - lat1), dLng = r(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function median(nums) {
  const s = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
async function suggestDropPointCoordCorrections() {
  const bySource = new Map();
  for (const a of state.data.assignments) {
    for (const dp of (a.dropPoints || [])) {
      if (!dp.sourceDpId || dp.deliveryLat == null || dp.deliveryLng == null) continue;
      if (!bySource.has(dp.sourceDpId)) bySource.set(dp.sourceDpId, []);
      bySource.get(dp.sourceDpId).push({ lat: dp.deliveryLat, lng: dp.deliveryLng });
    }
  }
  const applied = [];
  const supabase = getSupabase();
  for (const [dpId, samples] of bySource) {
    if (samples.length < COORD_CORRECTION_MIN_SAMPLES) continue;
    const dp = state.data.dropPoints.find(x => x.id === dpId);
    if (!dp) continue;
    const medLat = median(samples.map(s => s.lat));
    const medLng = median(samples.map(s => s.lng));
    if (dp.lat != null && dp.lng != null) {
      const distKm = haversineKm(dp.lat, dp.lng, medLat, medLng);
      if (distKm < COORD_CORRECTION_THRESHOLD_KM) continue; // 落差在正常GPS誤差範圍內，不動
    }
    const oldLat = dp.lat, oldLng = dp.lng;
    try {
      // exact:true——這個座標是拿夥伴送達當下的真實GPS中位數校正出來的，比地址反查更可信，
      // 所以順便清掉「座標可能不精確」的警示標記，不然店點涵蓋檢查會一直誤報已經校正過的店。
      await saveDropPointCoord(dpId, medLat, medLng, true);
      await supabase.from('drop_point_coord_adjustments').insert({
        drop_point_id: dpId, old_lat: oldLat, old_lng: oldLng, new_lat: medLat, new_lng: medLng, sample_count: samples.length
      });
      applied.push({ dpId, label: dpLabel(dp), oldLat, oldLng, newLat: medLat, newLng: medLng, sampleCount: samples.length });
    } catch (e) { console.error('座標自動校正失敗', dpId, e.message); }
  }
  return applied;
}
async function saveOriginCoord(originId, lat, lng) {
  const supabase = getSupabase();
  const { error } = await supabase.from('origins').update({ lat, lng }).eq('id', originId);
  if (error) throw new Error('儲存座標失敗：' + error.message);
  const o = state.data.origins.find(x => x.id === originId);
  if (o) { o.lat = lat; o.lng = lng; }
}
// 補齊所有「使用中、還沒有座標」的店點。onProgress({done,total,name,failed}) 會一路回報；cancel.stop=true 可中途停止。
async function geocodeMissingDropPoints(onProgress, cancel) {
  const todo = state.data.dropPoints.filter(dp => dp.status !== 'inactive' && (dp.lat == null || dp.lng == null));
  const failed = [];
  let done = 0;
  for (const dp of todo) {
    if (cancel && cancel.stop) break;
    const g = await geocodeAddress(dp.address);
    if (g) await saveDropPointCoord(dp.id, g.lat, g.lng, g.exact); else failed.push(dp);
    done++;
    if (onProgress) onProgress({ done, total: todo.length, name: dp.code || dp.address, failed: failed.length });
    await new Promise(res => setTimeout(res, 1100));
  }
  return { total: todo.length, done, failed };
}
// 路徑與行車時間：OSRM 公開路徑服務（免費、不用金鑰、從瀏覽器直接送出）。coords = [[lat,lng],...] 依序經過。
async function fetchRoadRoute(coords) {
  if (coords.length < 2) return null;
  const path = coords.map(c => c[1] + ',' + c[0]).join(';');
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 9000);
  try {
    const r = await fetch('https://router.project-osrm.org/route/v1/driving/' + path + '?overview=full&geometries=geojson&steps=false', { signal: ctl.signal });
    if (!r.ok) return null;
    const j = await r.json();
    const rt = j.routes && j.routes[0];
    if (!rt) return null;
    // legs[i] = 第 i 段（上一點到這一點）的距離（公尺）與行車時間（秒）
    return { line: rt.geometry.coordinates.map(c => [c[1], c[0]]), km: rt.distance / 1000, sec: rt.duration, legs: (rt.legs || []).map(l => ({ m: l.distance, s: l.duration })) };
  } catch (e) { return null; } finally { clearTimeout(tm); }
}

// 單店新增/停配排線建議（2026-10-28，PART 44規則資料表的第一個使用者）：給定要新增的
// 店點，在某個起點＋班別底下的所有現有路線裡，算出插入每條路線的最佳位置與多跑的
// 里程/時間，依route_planning_rules的規則（含每店3分鐘下貨時間）推算從起跑時間算起
// 幾點能送完，標出哪些會超過送完時間門檻（上午11:30／下午17:30），其餘依多跑里程
// 由小到大排序。只讀資料、完全不會寫入或修改任何路線，建議結果給主控自己決定要不要
// 採用、手動調整——這是2026-10-27用橙泰橙早班實測驗證過的同一套方法（OSRM table API
// 一次算距離矩陣＋純數學算插入成本），不是重新發明的邏輯。
// 注意：如果這個店點本身有取貨配送綁定規則（drop_point_pickup_rules），目前這個函式
// 還不會處理這種情況，會直接丟出錯誤訊息，請人工排線（綁定關係牽涉到「同一台車、
// 順序要對」，比單純插入複雜，之後要做再另外設計）。
async function suggestRouteInsertion(originId, shift, newDropPointId) {
  const supabase = getSupabase();
  const { data: origin, error: originErr } = await supabase.from('origins').select('id,address,lat,lng').eq('id', originId).single();
  if (originErr || !origin) throw new Error('找不到這個任務起點');
  if (origin.lat == null || origin.lng == null) throw new Error('這個任務起點還沒有座標，無法計算路網距離');

  const { data: newDp, error: dpErr } = await supabase.from('drop_points').select('id,code,address,lat,lng').eq('id', newDropPointId).single();
  if (dpErr || !newDp) throw new Error('找不到這個店點');
  if (newDp.lat == null || newDp.lng == null) throw new Error('這個店點還沒有座標，無法計算路網距離');

  // 規則：有這個起點專屬設定就用，沒有就用全系統預設(origin_id is null)；資料表還沒建立
  // 時（PART 44尚未在這個資料庫執行），沿用2026-10-27實測討論出的預設值，功能不中斷。
  // 2026-11-16：改用「幾點前要送完」的時鐘門檻（上午11:30、下午17:30）取代抽象的車趟
  // 時間上限，下貨時間每店3分鐘；起跑時間沿用戰情室「預計出發時間」的黃色門檻設定。
  let rule = { min_stops: 6, min_pay: 600, dwell_min_per_stop: 3, am_deadline: '11:30', pm_deadline: '17:30' };
  try {
    const { data: rules } = await supabase.from('route_planning_rules').select('*').or(`origin_id.eq.${originId},origin_id.is.null`);
    if (rules && rules.length) {
      const own = rules.find(r => r.origin_id === originId) || rules.find(r => r.origin_id === null);
      if (own) rule = {
        min_stops: own.min_stops ?? rule.min_stops, min_pay: own.min_pay ?? rule.min_pay,
        dwell_min_per_stop: own.dwell_min_per_stop ?? rule.dwell_min_per_stop,
        am_deadline: own.am_deadline ?? rule.am_deadline, pm_deadline: own.pm_deadline ?? rule.pm_deadline
      };
    }
  } catch (e) { /* 資料表還沒建立或查詢失敗，沿用上面寫死的預設值 */ }

  // 起跑時間：沿用戰情室「預計出發時間」的黃色門檻（上午/下午），查不到就用戰情室同一套預設值
  let startClock = shift === 'PM' ? '14:30' : '09:30';
  try {
    const { data: settingsRow } = await supabase.from('settings').select('warroom_config').eq('id', 1).maybeSingle();
    const wc = settingsRow?.warroom_config;
    if (wc) startClock = (shift === 'PM' ? wc.pmYellow : wc.amYellow) || startClock;
  } catch (e) { /* 查詢失敗，沿用上面的預設值 */ }
  const clockToMin = (hhmm) => { const [h, m] = (hhmm || '0:0').split(':').map(Number); return h * 60 + m; };
  const minToClock = (min) => { const h = Math.floor(min / 60) % 24, m = Math.round(min % 60); return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0'); };
  const startMin = clockToMin(startClock);
  const deadlineMin = clockToMin(shift === 'PM' ? rule.pm_deadline : rule.am_deadline);

  try {
    const { data: pickupRule } = await supabase.from('drop_point_pickup_rules').select('id').eq('pickup_drop_point_id', newDropPointId).eq('active', true).maybeSingle();
    if (pickupRule) throw new Error('這個店點有取貨配送綁定規則，目前的自動建議還不支援這種情況，請人工排線');
  } catch (e) { if ((e.message || '').includes('取貨配送綁定')) throw e; /* 資料表還沒建立或查詢失敗，忽略繼續 */ }

  const { data: routes } = await supabase.from('routes').select('id,name,seq').eq('origin_id', originId).eq('shift', shift).eq('status', 'active');
  if (!routes || !routes.length) return [];
  const { data: versions } = await supabase.from('route_versions').select('id,route_id').in('route_id', routes.map(r => r.id)).is('end_date', null);
  const versionIds = versions.map(v => v.id);
  const { data: points } = await supabase.from('route_version_points').select('route_version_id,sequence_no,drop_point_id').in('route_version_id', versionIds).order('sequence_no');
  const dpIds = [...new Set(points.map(p => p.drop_point_id))];
  const { data: dps } = await supabase.from('drop_points').select('id,code,lat,lng').in('id', dpIds);
  const dpMap = {}; dps.forEach(d => dpMap[d.id] = d);
  const versionToRoute = {}; versions.forEach(v => versionToRoute[v.id] = v.route_id);

  const routeStops = {}; // routeId -> [{id,code,lat,lng}]，依sequence_no順序
  routes.forEach(r => routeStops[r.id] = []);
  points.forEach(p => {
    const rid = versionToRoute[p.route_version_id];
    const dp = dpMap[p.drop_point_id];
    if (rid && dp && dp.lat != null && dp.lng != null) routeStops[rid].push(dp);
  });

  const allPoints = [{ id: '__origin__', lat: origin.lat, lng: origin.lng }, { id: '__new__', lat: newDp.lat, lng: newDp.lng }];
  const seen = new Set(['__origin__', '__new__']);
  Object.values(routeStops).flat().forEach(dp => { if (!seen.has(dp.id)) { seen.add(dp.id); allPoints.push(dp); } });
  const idToIdx = {}; allPoints.forEach((p, i) => idToIdx[p.id] = i);

  const coordStr = allPoints.map(p => p.lng + ',' + p.lat).join(';');
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 15000);
  let matrix;
  try {
    const res = await fetch(`https://router.project-osrm.org/table/v1/driving/${coordStr}?annotations=distance,duration`, { signal: ctl.signal });
    matrix = await res.json();
  } catch (e) { throw new Error('路網距離查詢失敗，請稍後再試：' + e.message); }
  finally { clearTimeout(tm); }
  if (matrix.code !== 'Ok') throw new Error('路網距離查詢失敗：' + (matrix.message || matrix.code));
  const D = matrix.distances, T = matrix.durations;
  const oIdx = idToIdx['__origin__'], nIdx = idToIdx['__new__'];
  const dwellMin = rule.dwell_min_per_stop ?? 3;

  const results = [];
  routes.forEach(route => {
    const stops = routeStops[route.id];
    if (!stops.length) return; // 空路線（理論上不該發生）先跳過
    const stopIdx = stops.map(s => idToIdx[s.id]);
    let best = null;
    for (let pos = 0; pos <= stopIdx.length; pos++) {
      const prev = pos === 0 ? oIdx : stopIdx[pos - 1];
      const next = pos === stopIdx.length ? null : stopIdx[pos];
      const addedM = next === null ? D[prev][nIdx] : D[prev][nIdx] + D[nIdx][next] - D[prev][next];
      const addedS = next === null ? T[prev][nIdx] : T[prev][nIdx] + T[nIdx][next] - T[prev][next];
      if (!best || addedM < best.addedM) best = { pos, addedM, addedS };
    }
    // 這條路線目前（含卸貨估計）的總時間，加上插入後的增量，推算從起跑時間算起會幾點送完，
    // 判斷插入後是否還能在門檻時間（上午11:30／下午17:30）前送完
    let curSec = T[oIdx][stopIdx[0]];
    for (let i = 0; i < stopIdx.length - 1; i++) curSec += T[stopIdx[i]][stopIdx[i + 1]];
    const newTotalMin = (curSec + best.addedS) / 60 + (stops.length + 1) * dwellMin;
    const finishMin = startMin + newTotalMin;
    results.push({
      routeId: route.id, routeName: route.name,
      currentStopCount: stops.length, newStopCount: stops.length + 1,
      addedKm: Math.round(best.addedM / 10) / 100, addedMin: Math.round(best.addedS / 6) / 10,
      newTotalMin: Math.round(newTotalMin * 10) / 10,
      finishClock: minToClock(finishMin),
      overTimeLimit: finishMin > deadlineMin,
      insertAfterStopCode: best.pos === 0 ? '（起點後第一站）' : stops[best.pos - 1].code,
    });
  });
  results.sort((a, b) => (a.overTimeLimit - b.overTimeLimit) || (a.addedKm - b.addedKm));
  return results;
}

// ---------------- 店點 ----------------

async function createDropPoint(input) {
  const code = (input.code || '').trim();
  if (code) {
    const dupCode = state.data.dropPoints.find(dp => dp.status !== 'inactive' && dp.channelId === input.channelId && (dp.code || '').trim().toLowerCase() === code.toLowerCase());
    if (dupCode) throw new Error(`代號重複，同一通路（${channelName(input.channelId)}）已經有代號「${dupCode.code}」的店點：「${dupCode.address}」，已取消新增。`);
  }
  const supabase = getSupabase();
  const { data, error } = await supabase.from('drop_points').insert({
    address: input.address, channel_id: input.channelId, code: input.code || null, status: 'active'
  }).select().single();
  if (error) throw new Error('新增店點失敗：' + error.message);
  const dp = mapDropPoint(data);
  state.data.dropPoints.push(dp);
  return dp;
}

async function updateDropPoint(dpId, input) {
  const code = (input.code || '').trim();
  if (code) {
    const dupCode = state.data.dropPoints.find(x => x.id !== dpId && x.status !== 'inactive' && x.channelId === input.channelId && (x.code || '').trim().toLowerCase() === code.toLowerCase());
    if (dupCode) throw new Error(`代號重複，同一通路（${channelName(input.channelId)}）已經有代號「${dupCode.code}」的店點：「${dupCode.address}」，已取消儲存。`);
  }
  const supabase = getSupabase();
  const prev = state.data.dropPoints.find(x => x.id === dpId);
  const channelChanged = prev && prev.channelId !== input.channelId;
  const dpPayload = { address: input.address, channel_id: input.channelId, code: input.code || null };
  if (prev && prev.address !== input.address) { dpPayload.lat = null; dpPayload.lng = null; } // 地址改了，舊座標作廢
  const { data, error } = await supabase.from('drop_points').update(dpPayload).eq('id', dpId).select().single();
  if (error) throw new Error('更新店點失敗：' + error.message);
  const idx = state.data.dropPoints.findIndex(x => x.id === dpId);
  if (idx >= 0) state.data.dropPoints[idx] = mapDropPoint(data);

  // 通路（所屬分類）改變時，同步套用到「所有」引用這個店點的任務快照
  // （不分完成與否——請款明細/配送紀錄一律依店點資料庫目前的分類顯示）。
  // 已完成的任務，資料庫那邊（見 sync_drop_point_channel()）也會一併補算
  // 一次請款拆賬金額，這裡重新抓一次那些任務同步最新的金額快照；夥伴費用
  // 不受影響。
  if (channelChanged) {
    const { error: syncErr } = await supabase.rpc('sync_drop_point_channel', { p_drop_point_id: dpId, p_channel_id: input.channelId });
    if (syncErr) console.error('同步店點通路失敗', syncErr.message);
    else {
      const completedIds = [];
      state.data.assignments.forEach(a => {
        const touched = a.dropPoints.some(dp => dp.sourceDpId === dpId);
        if (!touched) return;
        a.dropPoints.forEach(dp => { if (dp.sourceDpId === dpId) dp.channelId = input.channelId; });
        if (a.status === 'completed') completedIds.push(a.id);
      });
      for (const aid of completedIds) {
        const idx = state.data.assignments.findIndex(x => x.id === aid);
        if (idx >= 0) state.data.assignments[idx] = await fetchAssignment(aid);
      }
    }
  }
}

// 停止配送／恢復使用（可一次多家）。不是刪除：歷史任務、請款、報酬紀錄都保留，
// 只是新路線不會再列出它，涵蓋檢查也不再把它算進「應該排入路線」。
async function setDropPointsStatus(ids, status) {
  if (!['active', 'inactive'].includes(status)) throw new Error('狀態不正確');
  const supabase = getSupabase();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const { error } = await supabase.from('drop_points').update({ status }).in('id', chunk);
    if (error) throw new Error((status === 'inactive' ? '停止配送' : '恢復使用') + '失敗：' + error.message);
    state.data.dropPoints.forEach(dp => { if (chunk.includes(dp.id)) dp.status = status; });
  }
}
// 刻意同一班次排進多條路線的店，標「允許重複」之後涵蓋檢查就不再警示它。
async function setDropPointAllowDuplicate(dpId, allow) {
  const supabase = getSupabase();
  const { error } = await supabase.from('drop_points').update({ allow_duplicate: !!allow }).eq('id', dpId);
  if (error) throw new Error('儲存失敗：' + error.message);
  const dp = state.data.dropPoints.find(x => x.id === dpId);
  if (dp) dp.allowDuplicate = !!allow;
}

// ---------------- 店點涵蓋檢查（有沒有遺漏／重複） ----------------
// 以某一天（asOf；'9999-12-31' 代表各路線的最新版本，含未來才生效的）為準，
// 看每家「使用中」的店點出現在哪些路線的生效版本裡：
//   ‧0 條＝遺漏（missing）
//   ‧同一班次裡出現在 2 個以上「不同車次」＝重複（dups）；同一車次的「星期一版／週二到五版」、
//     上午＋下午各一次都不算重複；標了「允許重複」的店不警示；同一條路線裡放兩次也算重複
//   ‧已停用的店還留在生效路線裡（inactiveIn），要提醒從路線拿掉
// override={routeId, ids} 可以假設某條路線改用另一組店點，用來在儲存前預覽影響。
function routeFamilyKey(r) { return (r.originAddr || '') + '|' + stripWeekdayLabel(r.seq || ''); }
// 路線名稱括號裡的星期標註 → 這條路線實際會跑的星期（1=一…7=日）；沒標註＝每天都可能跑（回傳 null）。
// 例：（星期一）→[1]；（星期二到五）／（週二到週五）→[2,3,4,5]；（週六）→[6]。
const WD_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };
function routeWeekdays(r) {
  const label = ((r.seq || '').match(/[（(]([^）)]*)[）)]/) || [])[1] || '';
  if (!label) return null;
  const range = label.match(/(?:星期|週|周)\s*([一二三四五六日天])\s*(?:到|至|~|～|-)\s*(?:星期|週|周)?\s*([一二三四五六日天])/);
  if (range) {
    let from = WD_NUM[range[1]], to = WD_NUM[range[2]];
    const out = [];
    for (let d = from, n = 0; n < 7; n++, d = d % 7 + 1) { out.push(d); if (d === to) break; }
    return out;
  }
  const multi = label.match(/(?:星期|週|周)\s*([一二三四五六日天]{2,})/);
  if (multi) return [...new Set([...multi[1]].map(ch => WD_NUM[ch]))];
  const singles = [...label.matchAll(/(?:星期|週|周)\s*([一二三四五六日天])/g)].map(m => WD_NUM[m[1]]);
  return singles.length ? [...new Set(singles)] : null;
}
// 檢查範圍是「從 asOf 起的連續 7 天」，每一天只看「當天實際會跑」的路線（依路線標註的星期）、
// 並用當天生效的版本——這樣星期一專屬路線、換版本的交接期，都不會被誤判成重複。
// asOf='9999-12-31' 代表看各路線「最新版本」，七個星期各檢查一次。
function computeCoverage(asOf, override) {
  const latest = asOf === '9999-12-31';
  const days = [];
  if (latest) for (let w = 1; w <= 7; w++) days.push({ date: asOf, wd: w });
  else for (let i = 0; i < 7; i++) { const d = ymd(addDays(asOf, i)); const g = new Date(d + 'T00:00:00').getDay(); days.push({ date: d, wd: g === 0 ? 7 : g }); }
  const byDp = new Map();
  const dupInfo = new Map(); // dpId -> { routes:Set, days:Set, within:boolean }
  const dpById = new Map(state.data.dropPoints.map(d => [d.id, d]));
  days.forEach(({ date, wd }) => {
    const dayMap = new Map();
    const withinToday = new Set();
    state.data.routes.forEach(r => {
      if (r.status === 'inactive') return; // 已停用的路線不算涵蓋
      const wds = routeWeekdays(r);
      if (wds && !wds.includes(wd)) return;
      let ids;
      if (override && override.routeId === r.id) ids = override.ids;
      else { const v = getActiveVersion(r, date); if (!v) return; ids = v.dropPointIds || []; }
      const seen = new Set();
      ids.forEach(id => {
        if (seen.has(id)) withinToday.add(id);
        seen.add(id);
        if (!dayMap.has(id)) dayMap.set(id, []);
        if (!dayMap.get(id).includes(r)) dayMap.get(id).push(r);
        if (!byDp.has(id)) byDp.set(id, []);
        if (!byDp.get(id).includes(r)) byDp.get(id).push(r);
      });
    });
    dayMap.forEach((rs, id) => {
      const dp = dpById.get(id);
      if (!dp || dp.status === 'inactive' || dp.allowDuplicate) return;
      const conflicts = [];
      ['AM', 'PM'].forEach(sh => {
        const inShift = rs.filter(r => r.shift === sh);
        if (new Set(inShift.map(routeFamilyKey)).size > 1) conflicts.push(...inShift);
      });
      if (!conflicts.length && !withinToday.has(id)) return;
      if (!dupInfo.has(id)) dupInfo.set(id, { routes: new Set(), days: new Set(), within: true });
      const info = dupInfo.get(id);
      info.days.add(wd);
      (conflicts.length ? conflicts : rs).forEach(r => info.routes.add(r));
      if (conflicts.length) info.within = false;
    });
  });
  const missing = [], dups = [], inactiveIn = [], imprecise = [];
  let activeCount = 0;
  state.data.dropPoints.forEach(dp => {
    const rs = byDp.get(dp.id) || [];
    if (dp.status === 'inactive') { if (rs.length) inactiveIn.push({ dp, routes: rs }); return; }
    activeCount++;
    if (!rs.length) { missing.push(dp); return; }
    // geocode_exact===false：地址轉座標時沒找到完整門牌，退而求其次抓了路段
    // 概略點，容易跟附近其他店座標重疊（見PART 43、2026-10-27正原門市/萬家福
    // 中和店座標重疊事件）。null代表這欄還沒標記過（舊資料或migration還沒跑），
    // 不當成有問題，只有明確標記false的才提醒。
    if (dp.geocodeExact === false) imprecise.push(dp);
    const info = dupInfo.get(dp.id);
    if (info) dups.push({ dp, routes: [...info.routes], within: info.within, days: [...info.days].sort() });
  });
  return { byDp, missing, dups, inactiveIn, imprecise, activeCount };
}
// ---------- 修正歷史版本（不動店點、不動其他版本的內容） ----------
// 這條路線在某段日期內「已完成」的任務日期（每趟一筆，用來顯示影響幾趟）。
async function completedTripDatesInRange(routeId, from, to) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('assignments').select('trip_date')
    .eq('route_id', routeId).eq('status', 'completed').gte('trip_date', from).lte('trip_date', to).order('trip_date').limit(500);
  if (error) return [];
  return (data || []).map(r => r.trip_date);
}
// 預覽「把某版本的生效日改成 newStart」會讓哪幾天換用另一個版本、請款金額差多少。
async function versionDateImpact(route, v, newStart) {
  const sorted = [...route.versions].sort((x, y) => x.start.localeCompare(y.start));
  const idx = sorted.findIndex(x => x.id === v.id);
  const prev = sorted[idx - 1] || null;
  if (!prev) return { range: null, dates: [], delta: 0, src: null, dst: null };
  let range, src, dst;
  if (newStart > v.start) { range = [v.start, ymd(addDays(newStart, -1))]; src = v; dst = prev; }
  else { range = [newStart, ymd(addDays(v.start, -1))]; src = prev; dst = v; }
  const dates = await completedTripDatesInRange(route.id, range[0], range[1]);
  const delta = dates.length * ((Number(dst.billingTotal) || 0) - (Number(src.billingTotal) || 0));
  return { range, dates, delta, src, dst };
}
// 修改某個版本的生效開始日：前一個版本的結束日自動跟著變（版本之間不留空、不重疊）。
async function updateVersionStart(routeId, versionId, newStart) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newStart || '')) throw new Error('請選擇正確的日期');
  const route = state.data.routes.find(r => r.id === routeId);
  if (!route) throw new Error('找不到路線');
  const sorted = [...route.versions].sort((x, y) => x.start.localeCompare(y.start));
  const idx = sorted.findIndex(x => x.id === versionId);
  if (idx < 0) throw new Error('找不到這個版本');
  const v = sorted[idx], prev = sorted[idx - 1] || null, next = sorted[idx + 1] || null;
  if (newStart === v.start) throw new Error('日期沒有變');
  if (!prev) throw new Error('這是這條路線的第一個版本，不能改開始日（前面會變成沒有版本）。');
  if (newStart <= prev.start) throw new Error(`開始日要晚於上一個版本的開始日（${prev.start}）。`);
  if (next && newStart >= next.start) throw new Error(`開始日要早於下一個版本的開始日（${next.start}）。`);
  const supabase = getSupabase();
  const prevEnd = ymd(addDays(newStart, -1));
  const setStart = async () => { const { error } = await supabase.from('route_versions').update({ start_date: newStart }).eq('id', v.id); if (error) throw new Error('更新開始日失敗：' + error.message); };
  const setPrevEnd = async () => { const { error } = await supabase.from('route_versions').update({ end_date: prevEnd }).eq('id', prev.id); if (error) throw new Error('更新上一版結束日失敗：' + error.message); };
  // 往後延：先動這個版本再延長上一版；往前提：先縮短上一版再動這個版本——任何時刻都不會讓兩個版本重疊
  if (newStart > v.start) { await setStart(); await setPrevEnd(); } else { await setPrevEnd(); await setStart(); }
  v.start = newStart; prev.end = prevEnd;
  route.versions = [...route.versions].sort((x, y) => x.start.localeCompare(y.start));
}
// 只修正某個版本的各通路拆賬金額（請款總額自動＝加總）；店點、里程、夥伴費用都不動。
async function updateVersionSplit(routeId, versionId, byChannel) {
  const route = state.data.routes.find(r => r.id === routeId);
  const v = route && route.versions.find(x => x.id === versionId);
  if (!v) throw new Error('找不到這個版本');
  const clean = {};
  Object.entries(byChannel || {}).forEach(([cid, amt]) => { const n = Number(amt); if (!isFinite(n) || n < 0) throw new Error('拆賬金額要是 0 以上的數字'); clean[cid] = n; });
  const total = Object.values(clean).reduce((sum, n) => sum + n, 0);
  // 手動改最終金額後，「額外固定費備忘」要跟著對齊，否則之後開版本編輯畫面會把基本金額算錯：
  // 只收固定費的通路，額外固定費＝它現在的整個金額；其他通路的額外固定費不能超過它現在的金額；變成 0 的就移除。
  const extras = (v.extraFees || []).map(x => {
    const cur = Number(clean[x.channelId]) || 0;
    const amount = x.solo === false ? Math.min(Number(x.amount) || 0, cur) : cur;
    return Object.assign({}, x, { amount });
  }).filter(x => x.amount > 0);
  const supabase = getSupabase();
  const { error } = await supabase.from('route_versions').update({ billing_by_channel: clean, billing_total: total, extra_fees: extras }).eq('id', v.id);
  if (error) throw new Error('儲存拆賬失敗：' + error.message);
  v.billingByChannel = clean; v.billingTotal = total; v.extraFees = extras;
}

// 儲存新路線版本前：這條路線從生效日起有哪些「已完成」的任務。這些任務是用舊內容跑完的，
// 但請款金額會改套新版本，生效日設早了就會把金額灌錯（回傳最多 60 筆日期）。
async function completedTripDatesFrom(routeId, fromDate) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('assignments').select('trip_date')
    .eq('route_id', routeId).eq('status', 'completed').gte('trip_date', fromDate).order('trip_date').limit(60);
  if (error) return [];
  return [...new Set((data || []).map(r => r.trip_date))];
}
// 任務實際存的內容（店數、公里）跟「當天生效的版本」對不上 → 回傳說明文字，否則 null。
function assignmentVersionMismatch(a) {
  const route = state.data.routes.find(r => r.id === a.routeId);
  if (!route) return null;
  const v = getActiveVersion(route, a.date);
  if (!v) return null;
  const taskN = (a.dropPoints || []).length, verN = (v.dropPointIds || []).length;
  const doneN = (a.dropPoints || []).filter(dp => dp.status === 'completed').length;
  const kmDiff = v.distanceKm != null && a.distanceKm != null && Number(v.distanceKm) !== Number(a.distanceKm);
  // 任務原本排的店數比版本多，但夥伴實際完成的店數剛好等於版本的店數（多的那幾站是被拿掉、沒去的）→ 實際跑的就是新版，不警示。
  if ((taskN === verN || doneN === verN) && !kmDiff) return null;
  return `任務存的是 ${taskN} 站／${a.distanceKm ?? '—'} 公里，當天生效的版本（${v.start} 起）是 ${verN} 站／${v.distanceKm ?? '—'} 公里`;
}

// 儲存路線版本前預覽：這次調整會讓哪些店「變成」遺漏／重複／停用店被加進來。
function previewRouteChange(routeId, effDate, newIds) {
  const route = state.data.routes.find(r => r.id === routeId);
  const old = route ? getActiveVersion(route, effDate) : null;
  const oldIds = old ? (old.dropPointIds || []) : [];
  const before = computeCoverage(effDate);
  const after = computeCoverage(effDate, { routeId, ids: newIds });
  const beforeMissing = new Set(before.missing.map(d => d.id));
  const beforeDup = new Set(before.dups.map(x => x.dp.id));
  const oldSet = new Set(oldIds), newSet = new Set(newIds);
  return {
    added: [...new Set(newIds)].filter(id => !oldSet.has(id)),
    removed: [...new Set(oldIds)].filter(id => !newSet.has(id)),
    newlyMissing: after.missing.filter(d => !beforeMissing.has(d.id)),
    newDups: after.dups.filter(x => !beforeDup.has(x.dp.id)).map(x => x.dp),
    inactiveAdded: [...new Set(newIds)].filter(id => !oldSet.has(id)).map(id => state.data.dropPoints.find(d => d.id === id)).filter(d => d && d.status === 'inactive'),
  };
}

// 這家店有沒有被路線版本或（記憶體裡的）任務用過；用過就只能「停止配送」，不能刪除。
function dropPointInUse(dpId) {
  return state.data.routes.some(r => r.versions.some(v => (v.dropPointIds || []).includes(dpId))) ||
    state.data.assignments.some(a => a.dropPoints.some(dp => dp.sourceDpId === dpId));
}
async function deleteOrDeactivateDropPoint(dpId) {
  const referenced = dropPointInUse(dpId);
  const supabase = getSupabase();
  if (referenced) {
    const { error } = await supabase.from('drop_points').update({ status: 'inactive' }).eq('id', dpId);
    if (error) throw new Error('停用店點失敗：' + error.message);
    const dp = state.data.dropPoints.find(x => x.id === dpId);
    if (dp) dp.status = 'inactive';
    return 'deactivated';
  }
  const { error } = await supabase.from('drop_points').delete().eq('id', dpId);
  if (error) {
    // 記憶體裡只有近期任務，更早的歷史任務可能還引用這家店：資料庫會擋下刪除（外鍵），改成停用保留歷史。
    if (error.code === '23503' || /foreign key|violates/i.test(error.message || '')) {
      const { error: e2 } = await supabase.from('drop_points').update({ status: 'inactive' }).eq('id', dpId);
      if (e2) throw new Error('停用店點失敗：' + e2.message);
      const dp = state.data.dropPoints.find(x => x.id === dpId);
      if (dp) dp.status = 'inactive';
      return 'deactivated';
    }
    throw new Error('刪除店點失敗：' + error.message);
  }
  state.data.dropPoints = state.data.dropPoints.filter(x => x.id !== dpId);
  return 'deleted';
}

// ---------------- 路線與版本 ----------------

async function createRoute(input) {
  const origin = state.data.origins.find(o => o.address === input.originAddr);
  if (!origin) throw new Error('找不到對應的任務起點');
  const supabase = getSupabase();
  const { data, error } = await supabase.from('routes')
    .insert({ name: input.name, origin_id: origin.id, seq: input.seq, shift: input.shift, region: input.region || null })
    .select('*, origins(address), route_versions(*, route_version_points(*))')
    .single();
  if (error) throw new Error('新增路線失敗：' + error.message);
  const route = mapRoute(data);
  state.data.routes.push(route);
  return route;
}

// 停用／恢復路線：停用後週期任務清單、批次建立、下週自動延續、涵蓋檢查都不再用它；
// 已經建立的任務、歷史版本、請款報酬紀錄全部保留，隨時可以恢復。
async function setRouteStatus(routeId, status) {
  if (!['active', 'inactive'].includes(status)) throw new Error('狀態不正確');
  const supabase = getSupabase();
  const { error } = await supabase.from('routes').update({ status }).eq('id', routeId);
  if (error) throw new Error((status === 'inactive' ? '停用' : '恢復') + '路線失敗：' + error.message);
  const route = state.data.routes.find(r => r.id === routeId);
  if (route) route.status = status;
}

async function updateRouteRegion(routeId, region) {
  const supabase = getSupabase();
  const { error } = await supabase.from('routes').update({ region: region || null }).eq('id', routeId);
  if (error) throw new Error('更新地區失敗：' + error.message);
  const route = state.data.routes.find(r => r.id === routeId);
  if (route) route.region = region || '';
}

async function deleteRoute(routeId) {
  const supabase = getSupabase();
  const { error } = await supabase.from('routes').delete().eq('id', routeId);
  if (error) throw new Error('刪除路線失敗：' + error.message);
  state.data.routes = state.data.routes.filter(r => r.id !== routeId);
}

// 請款拆賬公式：扣除「整趟固定金額」通路後，剩餘金額依各通路的店點數
// 比例分攤（不是依實際跑一趟的公里數重新套公式，因為請款總額本身已經是
// 人工填寫好的數字）。用最大餘數法分配捨入誤差，確保拆出來的金額加總
// 一定等於請款總額，不會有零頭對不起來的問題。
function computeChannelSplitByStoreCount(dropPointIds, billingTotal) {
  const countByChannel = {};
  (dropPointIds || []).forEach(id => {
    const dp = state.data.dropPoints.find(x => x.id === id);
    if (!dp) return;
    countByChannel[dp.channelId] = (countByChannel[dp.channelId] || 0) + 1;
  });
  const byChannel = {};
  let flatTotal = 0;
  const poolIds = [];
  Object.keys(countByChannel).forEach(cid => {
    const ch = state.data.channels.find(c => c.id === cid);
    if (ch && ch.formulaType === 'flat_per_trip') {
      const amt = Math.round(Number(ch.flatAmount) || 0);
      byChannel[cid] = amt;
      flatTotal += amt;
    } else {
      poolIds.push(cid);
    }
  });
  const remaining = (Number(billingTotal) || 0) - flatTotal;
  const poolCount = poolIds.reduce((s, cid) => s + countByChannel[cid], 0);
  if (poolCount > 0) {
    const exact = poolIds.map(cid => remaining * countByChannel[cid] / poolCount);
    const floors = exact.map(Math.floor);
    const distributed = floors.reduce((s, v) => s + v, 0);
    let leftover = Math.round(remaining - distributed);
    const order = poolIds.map((cid, i) => ({ cid, frac: exact[i] - floors[i] })).sort((a, b) => b.frac - a.frac);
    const finalAmt = {};
    poolIds.forEach((cid, i) => { finalAmt[cid] = floors[i]; });
    for (let i = 0; i < leftover && order.length; i++) { finalAmt[order[i % order.length].cid] += 1; }
    poolIds.forEach(cid => { byChannel[cid] = finalAmt[cid]; });
  } else {
    poolIds.forEach(cid => { byChannel[cid] = 0; });
  }
  return byChannel;
}

// 對應 demo 的 saveRouteVersion() + recomputeRouteVersionEnds()：
// 新增/覆寫一個版本的店點順序後，重新計算這條路線所有版本的生效區間
// （每個版本的 end = 下一個版本 start 前一天，最後一個版本 end = null）。
// finance = { distanceKm, driverFare, billingTotal } 是這個版本人工填寫的
// 里程／夥伴費用／請款總額；請款總額依通路自動拆賬，算好的結果一併存起來，
// 之後這個版本底下每一趟車建立時都直接複製這份快照，不用每趟重算。
async function saveRouteVersion(routeId, newStart, dropPointIds, finance) {
  const route = state.data.routes.find(r => r.id === routeId);
  if (!route) throw new Error('找不到路線');
  const supabase = getSupabase();

  // 拆賬金額改成人工輸入（見 index.html renderRouteDetail 的 rvSplitInputs），
  // 這裡直接採用呼叫端給的數字；只有在完全沒給的情況下才退回自動依店數比例算一次。
  const billingByChannel = (finance && finance.billingByChannel && Object.keys(finance.billingByChannel).length)
    ? finance.billingByChannel
    : computeChannelSplitByStoreCount(dropPointIds, finance?.billingTotal);
  const financePayload = {
    distance_km: finance?.distanceKm === '' || finance?.distanceKm == null ? null : Number(finance.distanceKm),
    driver_fare: finance?.driverFare === '' || finance?.driverFare == null ? null : Number(finance.driverFare),
    billing_total: finance?.billingTotal === '' || finance?.billingTotal == null ? null : Number(finance.billingTotal),
    billing_by_channel: billingByChannel,
    extra_fees: (finance && Array.isArray(finance.extraFees)) ? finance.extraFees : []
  };

  let version = route.versions.find(v => v.start === newStart);
  if (version) {
    const { error: delErr } = await supabase.from('route_version_points').delete().eq('route_version_id', version.id);
    if (delErr) throw new Error('更新路線版本失敗：' + delErr.message);
    const { error: updErr } = await supabase.from('route_versions').update(financePayload).eq('id', version.id);
    if (updErr) throw new Error('更新路線版本費用失敗：' + updErr.message);
  } else {
    const { data: newVer, error: insErr } = await supabase.from('route_versions')
      .insert({ route_id: routeId, start_date: newStart, ...financePayload }).select().single();
    if (insErr) throw new Error('建立路線版本失敗：' + insErr.message);
    version = { id: newVer.id, start: newStart, end: null, origin: route.originAddr, dropPointIds: [] };
    route.versions.push(version);
  }

  if (dropPointIds.length) {
    const rows = dropPointIds.map((dpId, i) => ({ route_version_id: version.id, drop_point_id: dpId, sequence_no: i + 1 }));
    const { error: pointsErr } = await supabase.from('route_version_points').insert(rows);
    if (pointsErr) throw new Error('儲存店點順序失敗：' + pointsErr.message);
  }
  version.dropPointIds = dropPointIds;
  version.distanceKm = financePayload.distance_km;
  version.driverFare = financePayload.driver_fare;
  version.billingTotal = financePayload.billing_total;
  version.billingByChannel = billingByChannel;
  version.extraFees = financePayload.extra_fees;

  const sorted = [...route.versions].sort((a, b) => a.start.localeCompare(b.start));
  const updates = [];
  sorted.forEach((v, i) => {
    const newEnd = (i < sorted.length - 1) ? ymd(addDays(sorted[i + 1].start, -1)) : null;
    if (v.end !== newEnd) { v.end = newEnd; updates.push({ id: v.id, end_date: newEnd }); }
  });
  route.versions = sorted;
  for (const u of updates) {
    const { error } = await supabase.from('route_versions').update({ end_date: u.end_date }).eq('id', u.id);
    if (error) throw new Error('更新路線版本區間失敗：' + error.message);
  }
}

// 路線版本臨時更新（例如訂正店點順序、修正拆賬）時，週期任務清單裡已經排好、
// 但還沒開始/還沒完成的未來任務，不會自動跟著變——建立任務當下就把內容複製
// 成快照了（見 createAssignment）。這裡是選配的「一鍵套用」：找出這條路線
// 所有還沒完成（scheduled/in_progress）、日期落在新版本生效範圍內的任務，
// 把店點清單、里程、夥伴費用、請款拆賬全部重新套用成當時該生效版本的
// 內容，夥伴／日期／車次都不動。已完成的任務本來就凍結（付過的夥伴費用、
// 請款金額都不該回頭被重算），不在套用範圍內。
async function regenerateFutureAssignments(routeId, fromDate) {
  const route = state.data.routes.find(r => r.id === routeId);
  if (!route) throw new Error('找不到路線');
  const supabase = getSupabase();
  const targets = state.data.assignments.filter(a =>
    a.routeId === routeId && a.date >= fromDate && (a.status === 'scheduled' || a.status === 'in_progress'));
  let updated = 0, skipped = 0;
  for (const a of targets) {
    const version = route.versions.find(v => a.date >= v.start && (!v.end || a.date <= v.end));
    if (!version) { skipped++; continue; }
    const dropPointIds = version.dropPointIds || [];
    // 版本裡沒有任何店點（資料不完整）時不動這趟任務：以前會把舊店點刪光，夥伴就看到空的行程
    if (!dropPointIds.length) { skipped++; continue; }
    // 先寫入新店點、成功了才刪舊的（以前是先刪後寫，中間失敗或被中斷，這趟就剩下空的）
    const { data: oldRows, error: oldErr } = await supabase.from('assignment_drop_points').select('id').eq('assignment_id', a.id);
    if (oldErr) throw new Error('讀取舊店點失敗：' + oldErr.message);
    const oldIds = (oldRows || []).map(r => r.id);
    const rows = dropPointIds.map((dpId, i) => {
      const dp = state.data.dropPoints.find(x => x.id === dpId);
      return { assignment_id: a.id, source_drop_point_id: dpId, address: dp?.address || '', code: dp?.code || null, channel_id: dp?.channelId || null, sequence_no: i + 1 };
    });
    const { data: newRows, error: insErr } = await supabase.from('assignment_drop_points').insert(rows).select('id');
    if (insErr) throw new Error('寫入新店點失敗（這趟原本的店點沒有被動到）：' + insErr.message);
    if (oldIds.length) {
      const { error: delErr } = await supabase.from('assignment_drop_points').delete().in('id', oldIds);
      if (delErr) {
        // 舊的刪不掉就把剛寫入的新店點收回，維持原狀，不要留下新舊重複的店點
        await supabase.from('assignment_drop_points').delete().in('id', (newRows || []).map(r => r.id));
        throw new Error('清除舊店點失敗（已還原，這趟維持原本的店點）：' + delErr.message);
      }
    }
    // 主控在這趟手動改過的費用（fare_manual／billing_manual）以人工為準，重新套用路線時不覆蓋
    const upd = {};
    if (!a.fareManual && !a.billingManual) upd.distance_km = version.distanceKm ?? null;
    if (!a.fareManual) upd.fare = version.driverFare ?? 0;
    if (!a.billingManual) { upd.billing_total_snapshot = version.billingTotal ?? null; upd.billing_by_channel_snapshot = version.billingByChannel ?? null; }
    if (Object.keys(upd).length) {
      const { error: updErr } = await supabase.from('assignments').update(upd).eq('id', a.id);
      if (updErr) throw new Error('更新任務資料失敗：' + updErr.message);
    }
    updated++;
  }
  for (const a of targets) {
    const idx = state.data.assignments.findIndex(x => x.id === a.id);
    if (idx >= 0) state.data.assignments[idx] = await fetchAssignment(a.id);
  }
  return { updated, total: targets.length, skipped };
}

// ---------------- 任務指派與生命週期 ----------------

// 夥伴費用／里程／請款金額不再由排班時人工輸入，改成直接複製路線當時生效
// 版本裡已經填好的數字（見 saveRouteVersion 的 finance 參數）。找不到生效版本
// 或版本還沒填費用時，就先以 0/null 建立，之後可以在路線管理補上再重新產生任務，
// 或於任務管理個別調整（見 updateAssignmentFinance，供例外狀況覆寫用）。
async function createAssignment(input) {
  const route = state.data.routes.find(r => r.id === input.routeId);
  if (!route) throw new Error('找不到路線');
  const version = route.versions.find(v => input.date >= v.start && (!v.end || input.date <= v.end));
  const dropPointIds = version ? version.dropPointIds : [];

  // fare 可在排班當下手動填「調整金額」覆寫路線版本的夥伴費用（例如這一趟臨時加點、
  // 繞遠路），留空則沿用版本預設值，跟 updateAssignmentFinance() 事後覆寫是同一個欄位。
  const fareOverride = input.fare !== undefined && input.fare !== '' && input.fare !== null ? Number(input.fare) : null;
  const supabase = getSupabase();
  const { data: assignRow, error } = await supabase.from('assignments').insert({
    trip_date: input.date, route_id: input.routeId, driver_id: input.driverId,
    origin_snapshot: route.originAddr || '',
    fare: fareOverride ?? (version?.driverFare ?? 0),
    fare_manual: fareOverride != null && fareOverride !== Number(version?.driverFare ?? 0),
    distance_km: version?.distanceKm ?? null,
    billing_total_snapshot: version?.billingTotal ?? null,
    billing_by_channel_snapshot: version?.billingByChannel ?? null,
    // 本週（含以前）的任務排好就生效；之後週次的任務先是草稿（只有主控看得到），按「發佈」才開放給夥伴。
    published: input.published ?? (input.date <= getWeekDates(0)[6]),
    status: 'scheduled'
  }).select().single();
  if (error) throw new Error('建立任務失敗：' + error.message);

  if (dropPointIds.length) {
    const rows = dropPointIds.map((dpId, i) => {
      const dp = state.data.dropPoints.find(x => x.id === dpId);
      return { assignment_id: assignRow.id, source_drop_point_id: dpId, address: dp?.address || '', code: dp?.code || null, channel_id: dp?.channelId || null, sequence_no: i + 1 };
    });
    const { error: pointsErr } = await supabase.from('assignment_drop_points').insert(rows);
    if (pointsErr) throw new Error('建立任務店點失敗：' + pointsErr.message);
  }

  const full = await fetchAssignment(assignRow.id);
  state.data.assignments.push(full);
  if (full.published && typeof pushQueueTasks === 'function') pushQueueTasks('publish', [full]); // 立刻生效的任務（本週）通知夥伴；草稿等按「發佈」才通知
  return full;
}

// ---------------- 週期任務清單：下週自動延續本週＋發佈 ----------------
// 發佈：未來週次的任務預設是草稿（published=false，夥伴端 RLS 看不到），主控排完按「發佈」才開放。
// 自動延續：每週第一次打開週期任務清單時，如果下週還沒補過（schedule_rollovers 沒有紀錄）且下週是空的，
// 就把本週每一格（路線＋夥伴＋星期幾）複製到下週，一律是草稿。先寫入紀錄再複製，之後刪掉哪格都不會再補回來。
async function publishWeek(start, end, driverIds) {
  const supabase = getSupabase();
  // driverIds 有給＝只發佈這幾位夥伴在這個區間的草稿（可以提前發佈）；沒給＝整週一起發佈。
  let q = supabase.from('assignments').update({ published: true })
    .gte('trip_date', start).lte('trip_date', end).eq('published', false);
  if (driverIds && driverIds.length) q = q.in('driver_id', driverIds);
  const { error } = await q;
  if (error) throw new Error('發佈失敗：' + error.message);
  const only = driverIds && driverIds.length ? new Set(driverIds) : null;
  const justPublished = state.data.assignments.filter(a => a.date >= start && a.date <= end && a.published === false && (!only || only.has(a.driverId)));
  state.data.assignments.forEach(a => { if (a.date >= start && a.date <= end && (!only || only.has(a.driverId))) a.published = true; });
  if (typeof pushQueueTasks === 'function') pushQueueTasks('publish', justPublished, { force: true });
}

async function rolloverNextWeekIfNeeded() {
  const thisWeek = getWeekDates(0), nextWeek = getWeekDates(1);
  const nextStart = nextWeek[0], nextEnd = nextWeek[6];
  if (state._rolloverChecked === nextStart) return null;
  state._rolloverChecked = nextStart;
  const supabase = getSupabase();
  const { data: rec, error: recErr } = await supabase.from('schedule_rollovers').select('week_start').eq('week_start', nextStart);
  if (recErr || (rec && rec.length)) return null;
  const { error: claimErr } = await supabase.from('schedule_rollovers').insert({ week_start: nextStart });
  if (claimErr) return null; // 別的裝置剛好先補了，或寫入失敗：不重複做
  if (state.data.assignments.some(a => a.date >= nextStart && a.date <= nextEnd)) return { created: 0, alreadyHadTrips: true };

  const created = [];
  let skipped = 0;
  let skippedForLeave = 0;
  try {
  // 本週來源（精簡欄位，分頁避開1000筆上限）
  const src = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('assignments').select('route_id, driver_id, trip_date, status')
      .gte('trip_date', thisWeek[0]).lte('trip_date', thisWeek[6]).neq('status', 'cancelled').order('id').range(from, from + 999);
    if (error) throw new Error('讀取本週期任務清單失敗：' + error.message);
    src.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  // 2026-10-30使用者要求：夥伴跟小金說下週哪天要休息，自動延續排班時就該直接
  // 把那天空出來，不要照抄照排——不然變成先排錯、再靠另一個面板提醒主控去
  // 改，使用者體驗上是「系統明明知道卻還是排錯」。這裡在複製之前，先查一次
  // 下週的請假紀錄，複製到那個人那一天時直接跳過不建立（格子維持「未排」，
  // 不是自動找人補上——補誰是主控的主觀判斷，不是規則能決定的，交給人用
  // 原本的格子點選處理，見renderScheduleConflicts()的說明，同一個原則）。
  let nextWeekLeaves = [];
  try { nextWeekLeaves = await fetchDriverUnavailabilities(nextStart, nextEnd); } catch (e) { /* 查不到就照舊複製，不讓這個保護機制本身變成延續失敗的原因 */ }
  const leaveSet = new Set(nextWeekLeaves.map(u => u.driverId + '|' + u.date));
  const activeDrivers = new Set(state.data.drivers.filter(d => d.status === 'active').map(d => d.id));
  const rows = [];
  const seen = new Set();
  src.forEach(x => {
    const route = state.data.routes.find(r => r.id === x.route_id);
    const date = ymd(addDays(x.trip_date, 7));
    const key = x.route_id + '|' + date;
    if (!route || route.status === 'inactive' || !activeDrivers.has(x.driver_id) || seen.has(key)) { skipped++; return; }
    if (leaveSet.has(x.driver_id + '|' + date)) { skippedForLeave++; return; } // 這位這天已經回報請假，這格維持空白不複製
    seen.add(key);
    const version = route.versions.find(v => date >= v.start && (!v.end || date <= v.end));
    rows.push({
      row: {
        trip_date: date, route_id: x.route_id, driver_id: x.driver_id, origin_snapshot: route.originAddr || '',
        fare: version?.driverFare ?? 0, distance_km: version?.distanceKm ?? null,
        billing_total_snapshot: version?.billingTotal ?? null, billing_by_channel_snapshot: version?.billingByChannel ?? null,
        published: false, status: 'scheduled'
      },
      dropPointIds: version ? version.dropPointIds : []
    });
  });
  // 分批新增任務，再分批新增每趟的店點。
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const { data, error } = await supabase.from('assignments').insert(chunk.map(c => c.row)).select('id, route_id, trip_date');
    if (error) throw new Error('延續下週期任務清單失敗：' + error.message);
    chunk.forEach(c => {
      const hit = (data || []).find(d => d.route_id === c.row.route_id && d.trip_date === c.row.trip_date);
      if (hit) created.push({ id: hit.id, dropPointIds: c.dropPointIds });
    });
  }
  const pointRows = [];
  created.forEach(c => c.dropPointIds.forEach((dpId, i) => {
    const dp = state.data.dropPoints.find(x => x.id === dpId);
    pointRows.push({ assignment_id: c.id, source_drop_point_id: dpId, address: dp?.address || '', code: dp?.code || null, channel_id: dp?.channelId || null, sequence_no: i + 1 });
  }));
  for (let i = 0; i < pointRows.length; i += 500) {
    const { error } = await supabase.from('assignment_drop_points').insert(pointRows.slice(i, i + 500));
    if (error) throw new Error('延續下週期任務清單的店點失敗：' + error.message);
  }
  await supabase.from('schedule_rollovers').update({ created_count: created.length }).eq('week_start', nextStart);
  } catch (err) {
    // 中途失敗：把已建立的半成品任務清掉（店點隨任務一併刪除）並放掉「已補過」記錄，下次打開會重新嘗試。
    try {
      for (let i = 0; i < created.length; i += 200) await supabase.from('assignments').delete().in('id', created.slice(i, i + 200).map(c => c.id));
      await supabase.from('schedule_rollovers').delete().eq('week_start', nextStart);
    } catch (e2) { console.error('清理失敗的延續紀錄時出錯', e2); }
    throw err;
  }
  // 把新建的下週任務讀進記憶體（含店點）
  const { data: full, error: fullErr } = await fetchAllAssignmentPages(() => supabase.from('assignments')
    .select('*, assignment_drop_points(*, assignment_drop_point_media(*))').gte('trip_date', nextStart).lte('trip_date', nextEnd));
  if (fullErr) throw new Error('讀取下週期任務清單失敗：' + fullErr.message);
  const have = new Set(state.data.assignments.map(a => a.id));
  (full || []).map(mapAssignment).forEach(a => { if (!have.has(a.id)) state.data.assignments.push(a); });
  state.data.assignments.sort((a, b) => a.date.localeCompare(b.date));
  return { created: created.length, skipped, skippedForLeave };
}

// ---------------- 臨時支援：把幾個店點交給支援夥伴 ----------------
// 只動「店點由誰到場拍照」，任務本身、報酬、請款、拆店調撥、勞報單完全不受影響。
// 支援夥伴能看到並更新被交給他的店點（資料庫 RLS 擋住其他任何資料）；原夥伴交出去的店點不能再動。
// amount 只是顯示給支援夥伴看的「拆分金額」（選填），不計入任何帳。
async function createDelegation({ assignmentId, helperId, dropPointIds, amount, note }) {
  const a = state.data.assignments.find(x => x.id === assignmentId);
  if (!a) throw new Error('找不到這個任務');
  if (a.published === false) throw new Error('這個任務還是草稿，請先發佈才能交給支援夥伴。');
  if (a.status === 'completed') throw new Error('任務已完成，不能再交給支援夥伴。');
  const helper = state.data.drivers.find(d => d.id === helperId && d.status === 'active');
  if (!helper) throw new Error('請選擇在職的支援夥伴');
  if (helperId === a.driverId) throw new Error('支援夥伴不能是原本的夥伴');
  if (!dropPointIds || !dropPointIds.length) throw new Error('請至少勾選一個店點');
  const dps = a.dropPoints.filter(d => dropPointIds.includes(d.id));
  if (dps.length !== dropPointIds.length) throw new Error('有店點不屬於這個任務');
  if (dps.some(d => d.status === 'completed' || d.helperId)) throw new Error('已完成或已經交給別人的店點不能再交出去，請取消勾選。');
  const amt = amount === '' || amount == null ? null : Number(amount);
  if (amt != null && !Number.isFinite(amt)) throw new Error('拆分金額要是數字');
  const supabase = getSupabase();
  const { data: del, error } = await supabase.from('stop_delegations').insert({
    assignment_id: assignmentId, helper_id: helperId, amount: amt, note: (note || '').trim() || null
  }).select().single();
  if (error) throw new Error('建立支援失敗：' + error.message);
  const { error: upErr } = await supabase.from('assignment_drop_points')
    .update({ helper_id: helperId, helper_name: helper.name, delegation_id: del.id }).in('id', dropPointIds);
  if (upErr) {
    await supabase.from('stop_delegations').delete().eq('id', del.id);
    throw new Error('交給支援夥伴失敗：' + upErr.message);
  }
  dps.forEach(d => { d.helperId = helperId; d.helperName = helper.name; d.delegationId = del.id; });
}

// 收回：只收回「還沒完成」的店點；已完成的留給原本的支援夥伴（紀錄不動）。
async function revokeDelegation(assignmentId, delegationId) {
  const a = state.data.assignments.find(x => x.id === assignmentId);
  if (!a) throw new Error('找不到這個任務');
  const mine = a.dropPoints.filter(d => d.delegationId === delegationId);
  const pending = mine.filter(d => d.status !== 'completed');
  if (!pending.length) throw new Error('這批店點都已經完成，沒有可以收回的。');
  const supabase = getSupabase();
  const { error } = await supabase.from('assignment_drop_points')
    .update({ helper_id: null, helper_name: null, delegation_id: null }).in('id', pending.map(d => d.id));
  if (error) throw new Error('收回失敗：' + error.message);
  pending.forEach(d => { d.helperId = null; d.helperName = ''; d.delegationId = null; });
  if (pending.length === mine.length) await supabase.from('stop_delegations').delete().eq('id', delegationId);
}

// 夥伴端：抓「交給我支援」的店點，組成跟一般任務同樣格式的物件（isSupport:true）放進
// state.data.assignments，這樣拍照、選未完成原因、導航這些既有流程不用另外寫。
// 範圍：本月 1 號～今天＋14 天。放進去的物件 driverId 是原本的夥伴，所以不會混進自己的任務清單/報酬。
async function syncSupportStops() {
  if (state.role !== 'driver' || state.adminViewDriver || !state.activeDriverId) return;
  const supabase = getSupabase();
  const today = todayStr();
  const from = today.slice(0, 7) + '-01';
  const to = ymd(addDays(today, 14));
  const { data: ctx, error } = await supabase.rpc('my_support_context', { p_from: from, p_to: to });
  if (error) { console.error('讀取支援任務失敗', error.message); return; }
  let built = [];
  if (ctx && ctx.length) {
    const ids = ctx.map(c => c.assignment_id);
    const { data: dps, error: e2 } = await supabase.from('assignment_drop_points')
      .select('*, assignment_drop_point_media(*)').eq('helper_id', state.activeDriverId).in('assignment_id', ids);
    if (e2) { console.error('讀取支援店點失敗', e2.message); return; }
    built = ctx.map(c => {
      const a = mapAssignment({
        id: c.assignment_id, trip_date: c.trip_date, route_id: c.route_id, driver_id: c.original_driver_id,
        origin_snapshot: c.origin, fare: 0, status: c.status, published: true, run_no: 1,
        assignment_drop_points: (dps || []).filter(d => d.assignment_id === c.assignment_id)
      });
      a.isSupport = true; a.supportAmount = c.support_amount != null ? Number(c.support_amount) : null; a.originalDriverName = c.original_driver_name || '';
      return a;
    });
  }
  state.data.assignments = state.data.assignments.filter(a => !a.isSupport).concat(built);
}

async function deleteAssignment(assignmentId) {
  const supabase = getSupabase();
  const { error } = await supabase.from('assignments').delete().eq('id', assignmentId);
  if (error) throw new Error('刪除任務失敗：' + error.message);
  const gone = state.data.assignments.find(a => a.id === assignmentId);
  state.data.assignments = state.data.assignments.filter(a => a.id !== assignmentId);
  if (gone && typeof pushQueueTasks === 'function') pushQueueTasks('cancelled', [gone]);
}

// 臨時異動：已排定或已出發的任務需要臨時換夥伴（例如原本排定的夥伴臨時請假），
// 不用刪除重建整趟任務（那樣會遺失已經拍的照片、店點順序等資料）。
// 已完成的任務不開放異動，維持「完成即封存」的設計。
async function reassignAssignmentDriver(assignmentId, newDriverId) {
  const a = state.data.assignments.find(x => x.id === assignmentId);
  if (a && a.status === 'completed') throw new Error('已完成的任務不可異動夥伴。');
  const supabase = getSupabase();
  const { error } = await supabase.from('assignments').update({ driver_id: newDriverId }).eq('id', assignmentId);
  if (error) throw new Error('換夥伴失敗：' + error.message);
  const oldDriverId = a ? a.driverId : null;
  if (a) a.driverId = newDriverId;
  if (a && oldDriverId !== newDriverId && typeof pushQueueTasks === 'function') {
    if (oldDriverId) pushQueueTasks('removed', [a], { driverId: oldDriverId });
    pushQueueTasks('publish', [a], { driverId: newDriverId });
  }
}

// 批量修改（週期任務清單）：一次換很多趟的夥伴／一次刪很多趟。只動「已排定、尚未出發」的任務
// （已出發、已完成的不動），資料庫那端也再擋一次狀態，不會誤改到。分批送出避免網址過長。
async function reassignAssignmentsBulk(ids, newDriverId) {
  const supabase = getSupabase();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const { error } = await supabase.from('assignments').update({ driver_id: newDriverId }).in('id', chunk).eq('status', 'scheduled');
    if (error) throw new Error('批量換夥伴失敗：' + error.message);
    state.data.assignments.forEach(a => {
      if (chunk.includes(a.id) && a.status === 'scheduled') {
        const oldId = a.driverId; a.driverId = newDriverId;
        if (oldId !== newDriverId && typeof pushQueueTasks === 'function') {
          if (oldId) pushQueueTasks('removed', [a], { driverId: oldId });
          pushQueueTasks('publish', [a], { driverId: newDriverId });
        }
      }
    });
  }
}
async function deleteAssignmentsBulk(ids) {
  const supabase = getSupabase();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const { error } = await supabase.from('assignments').delete().in('id', chunk).eq('status', 'scheduled');
    if (error) throw new Error('批量刪除失敗：' + error.message);
    const gone = state.data.assignments.filter(a => chunk.includes(a.id) && a.status === 'scheduled');
    state.data.assignments = state.data.assignments.filter(a => !(chunk.includes(a.id) && a.status === 'scheduled'));
    if (gone.length && typeof pushQueueTasks === 'function') pushQueueTasks('cancelled', gone);
  }
}

async function markAssignmentDeparted(assignmentId) {
  const supabase = getSupabase();
  const { error } = await supabase.from('assignments').update({ status: 'in_progress' }).eq('id', assignmentId);
  if (error) throw new Error('更新狀態失敗：' + error.message);
  const a = state.data.assignments.find(x => x.id === assignmentId);
  if (a) { a.status = 'in_progress'; if (!a.departedAt) a.departedAt = new Date().toISOString(); } // 資料庫的觸發器 set_departed_at 才是正式記錄時間的地方
}

// issueNote 有值代表「尚有店點未拍照回報」時夥伴填寫的原因說明，跟 demo 的
// 「完成任務」流程一致：同一次操作把 status/has_issue/issue_note 一起送出。
// 完成時間（completed_at）與夥伴報酬凍結快照（payroll_fare_snapshot）由資料庫
// 觸發器自動處理；請款金額不再自動計算，改由主控在任務管理裡人工輸入
// （見 updateAssignmentFinance()），這裡送出後重新抓一次該筆任務同步最新狀態。
async function markAssignmentComplete(assignmentId, issueNote) {
  const payload = { status: 'completed' };
  if (issueNote) { payload.has_issue = true; payload.issue_note = issueNote; }
  const supabase = getSupabase();
  const { error } = await supabase.from('assignments').update(payload).eq('id', assignmentId);
  if (error) throw new Error('完成任務失敗：' + error.message);

  const full = await fetchAssignment(assignmentId);
  const idx = state.data.assignments.findIndex(x => x.id === assignmentId);
  if (idx >= 0) state.data.assignments[idx] = full;
  return full;
}

// 任務管理的人工輸入：夥伴費用、里程、各通路請款金額都由主控直接 key in，
// 不再依公里數/店點數套公式換算。billingByChannel 是 {channelId: amount} 的物件，
// 只需要包含這趟車實際牽涉到的通路；總額在這裡直接加總，不留給資料庫算。
async function updateAssignmentFinance(assignmentId, { fare, distanceKm, billingByChannel }) {
  const total = Object.values(billingByChannel || {}).reduce((s, v) => s + (Number(v) || 0), 0);
  const a = state.data.assignments.find(x => x.id === assignmentId);
  // 跟路線版本（或公式）算出來的數字不一樣＝人工調整，標記起來：請款以這裡填的為準、重新套用路線時不被蓋掉；
  // 填回跟路線一樣的數字就自動解除人工標記。
  const route = a && state.data.routes.find(r => r.id === a.routeId);
  const ver = route && route.versions.find(v => a.date >= v.start && (!v.end || a.date <= v.end));
  const baseBilling = (a && versionByChannelForAssignment(a)) || (a ? tripBilling(a.dropPoints, a.distanceKm).byChannel : {});
  const sameBilling = [...new Set([...Object.keys(baseBilling), ...Object.keys(billingByChannel || {})])]
    .every(k => (Number(baseBilling[k]) || 0) === (Number((billingByChannel || {})[k]) || 0));
  const payload = {
    fare, distance_km: distanceKm,
    billing_total_snapshot: total,
    billing_by_channel_snapshot: billingByChannel,
    fare_manual: ver ? (Number(fare) || 0) !== (Number(ver.driverFare) || 0) : true,
    billing_manual: !sameBilling
  };
  // 已完成的任務，報酬是用完成當下凍結的快照（payroll_fare_snapshot）在算，只改 fare 不會動到
  // 夥伴看到的金額。主控在這裡改夥伴費用，就是要這趟的報酬跟著變，所以已完成的一併更新快照；
  // 但這個日期如果已經有確認過（簽名／凍結）的報酬單，金額已經結出去了，不能再悄悄改，要擋下來。
  if (a && a.status === 'completed') {
    const frozen = findCoveringStatement(a.driverId, a.date);
    if (frozen && Number(fare) !== Number(a.payrollFareSnapshot ?? a.fare)) {
      throw new Error(`${a.date} 已經包含在 ${driverName(a.driverId)} 已確認的報酬單裡，這趟的夥伴費用不能再改。請改用「額外金額」調整，或先把那張報酬單退回。`);
    }
    if (!frozen) payload.payroll_fare_snapshot = fare === '' || fare == null ? 0 : Number(fare);
  }
  const supabase = getSupabase();
  const { error } = await supabase.from('assignments').update(payload).eq('id', assignmentId);
  if (error) throw new Error('儲存費用失敗：' + error.message);

  if (a) {
    if ('payroll_fare_snapshot' in payload) a.payrollFareSnapshot = payload.payroll_fare_snapshot;
    a.fareManual = payload.fare_manual; a.billingManual = payload.billing_manual;
    a.fare = Number(fare) || 0;
    a.distanceKm = distanceKm === '' || distanceKm == null ? null : Number(distanceKm);
    a.billingSnapshot = { totalAmount: total, totalPoints: a.dropPoints.length, byChannel: billingByChannel };
  }
}

async function uploadDropPointPhoto(assignmentId, dropPointId, dataUrl, coords) {
  const { bytes, contentType } = dataUrlToBytesAndType(dataUrl);
  const path = `${assignmentId}/${dropPointId}.jpg`;
  const supabase = getSupabase();
  // upsert:true 讓同一個店點重複呼叫這個函式時（夥伴「重新拍照」）直接覆蓋掉
  // 同一個路徑的舊照片，不需要另外處理刪除舊檔——這也是「重新拍照」能重用這支
  // 既有函式、不用另外寫一支的原因。
  const { error: upErr } = await supabase.storage.from('assignment-photos').upload(path, bytes, { contentType, upsert: true });
  if (upErr) throw new Error('照片上傳失敗：' + upErr.message);

  const assignment = state.data.assignments.find(a => a.id === assignmentId);
  const dp = assignment?.dropPoints.find(x => x.id === dropPointId);

  const completedAt = new Date().toISOString();
  // coords（拍照那一刻的GPS，跟燒進浮水印的是同一次定位）跟著這次送達一起存，
  // 給之後的 suggestDropPointCoordCorrections() 拿「真實送達位置」比對地圖座標用；
  // 拒絕定位授權或定位逾時時 coords 是 null，就只存送達狀態，不影響拍照本身。
  const updatePayload = { status: 'completed', photo_url: path, completed_at: completedAt, issue_reason: null };
  if (coords) { updatePayload.delivery_lat = coords.lat; updatePayload.delivery_lng = coords.lng; }
  // 補拍照片代表這個店點其實送達了，之前選的未完成原因（如果有）就不成立，
  // 一起清掉，避免畫面同時顯示「已完成」又掛著一個舊的未完成原因標籤。
  const { error: updErr } = await supabase.from('assignment_drop_points')
    .update(updatePayload)
    .eq('id', dropPointId);
  if (updErr) throw new Error('更新店點狀態失敗：' + updErr.message);

  if (dp) {
    dp.status = 'completed'; dp.photoPath = path; dp.photo = dataUrl; dp.issueReason = null; dp.completedAt = completedAt;
    if (coords) { dp.deliveryLat = coords.lat; dp.deliveryLng = coords.lng; }
  }

  // 資料庫會在第一張照片時自動「出發」、最後一個店點拍完時自動「完成」（見 schema PART 32 auto_progress_assignment），
  // 這裡把畫面上的任務狀態同步過來，夥伴不用等即時推送才看到。
  if (assignment && (assignment.status === 'scheduled' || (assignment.dropPoints || []).every(x => x.status === 'completed'))) {
    const { data: row } = await supabase.from('assignments').select('status, departed_at, completed_at, payroll_fare_snapshot').eq('id', assignmentId).maybeSingle();
    if (row) {
      assignment.status = row.status; assignment.departedAt = row.departed_at || null; assignment.completedAt = row.completed_at;
      if (row.payroll_fare_snapshot != null) assignment.payrollFareSnapshot = Number(row.payroll_fare_snapshot);
    }
  }
}

// 未完成原因：夥伴在單一店點旁邊直接選填，不用等到整趟結束才填一個籠統的
// 備註。設定原因不代表這個店點「完成」（status 還是 pending，沒有送達
// 證明照），只是有了解釋；主控端在「完成任務」的判斷跟畫面顯示都會把它
// 當作「已處理」看待。
async function setDropPointIssueReason(assignmentId, dropPointId, reason) {
  const supabase = getSupabase();
  const { error } = await supabase.from('assignment_drop_points').update({ issue_reason: reason }).eq('id', dropPointId);
  if (error) throw new Error('儲存未完成原因失敗：' + error.message);
  const a = state.data.assignments.find(x => x.id === assignmentId);
  const dp = a?.dropPoints.find(x => x.id === dropPointId);
  if (dp) dp.issueReason = reason;
}

// 附加媒體（多張照片／影片）：跟主要送達證明照是分開的一張表，一個店點可以有
// 很多筆，不會互相覆蓋。items 是呼叫端（index.html）已經處理好的
// [{bytes, contentType, mediaType}, ...]，圖片已經過 compressImageFile 壓縮、
// 影片則是原始檔案位元組（不做壓縮）。
// 路徑第一層資料夾一定要是 assignmentId（跟 uploadDropPointPhoto 用同一套規則），
// Storage 的 RLS policy 是用路徑第一層資料夾比對夥伴是否為這張 assignment 的
// 車手——之前這裡路徑是 extra/xxx（第一層資料夾是字面上的"extra"，比對不到
// 任何 assignment），導致附加照片上傳100%被RLS擋下、報「new row violates
// row-level security policy」。
async function uploadDropPointMedia(assignmentId, dropPointId, items) {
  if (!items || !items.length) return [];
  const supabase = getSupabase();
  const uploaded = [];
  for (const item of items) {
    const ext = item.mediaType === 'video' ? 'mp4' : 'jpg';
    const path = `${assignmentId}/extra/${dropPointId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error: upErr } = await supabase.storage.from('assignment-photos').upload(path, item.bytes, { contentType: item.contentType, upsert: false });
    if (upErr) throw new Error('附加媒體上傳失敗：' + upErr.message);
    const { data, error: insErr } = await supabase.from('assignment_drop_point_media')
      .insert({ assignment_drop_point_id: dropPointId, media_url: path, media_type: item.mediaType })
      .select().single();
    if (insErr) throw new Error('附加媒體紀錄失敗：' + insErr.message);
    uploaded.push({ id: data.id, path, type: item.mediaType, url: null });
  }
  for (const a of state.data.assignments) {
    const dp = a.dropPoints.find(x => x.id === dropPointId);
    if (dp) { if (!dp.media) dp.media = []; dp.media.push(...uploaded); break; }
  }
  const signed = await createSignedUrlsChunked('assignment-photos', uploaded.map(u => u.path), 60 * 60 * 24 * 7);
  signed.forEach((s, i) => { uploaded[i].url = s?.signedUrl || null; });
  return uploaded;
}

// 刪除傳錯的照片（夥伴端「拍照上傳」開放的刪除功能）：夥伴自己只能刪還沒封存進
// 歷史任務的店點（assignment.status !== 'completed'），跟「歷史任務不可再編輯」是
// 同一條界線，避免已經確定的送達／請款憑證事後被動手腳；主控（state.role==='admin'，
// 含「主控檢視中」用夥伴視角操作）不受這條限制，可以在封存後發現真的傳錯時刪除、
// 讓夥伴補傳——這個檢查在這裡（應用層）做，RLS 本身不知道「已封存」這個概念，
// 跟既有 driver_update_own 系列 policy 的設計一致；主控本來就對這些表/Storage有
// 全權限（admin_all policy），不需要另外調整資料庫權限。
// 刪的是主要送達證明照：這張照片決定這個點算不算已完成，刪掉後沒有照片就不該再算
// 已送達，所以連同把店點狀態退回 pending，要重新拍照才會再變回已完成；這裡刻意不動
// assignment 本身的 status（維持 completed，請款／報酬快照都不受影響），讓歷史任務
// 畫面上其他已經確定的店點繼續鎖住，只有被重置的這一格重新開放拍照上傳。
// 主控在「已封存」的任務上刪照片時，額外寫入 admin_reset_at 時間戳（新欄位，見
// supabase/schema.sql PART 54）：renderHistory() 靠「狀態不是completed、而且
// admin_reset_at有值」判斷「這格是被主控重置、要重新拍照」，才會在本來唯讀的
// 歷史任務畫面上重新長出拍照/上傳按鈕。原本想借用issue_reason欄位存一個提示
// 字串，但那欄位有固定選項的 check constraint（只允許'通路未下單'等4個值），
// 塞系統自訂文字會直接整個更新失敗，所以改成獨立欄位，不動issue_reason。
async function deleteDropPointPhoto(assignmentId, dropPointId) {
  const a = state.data.assignments.find(x => x.id === assignmentId);
  const archived = a && a.status === 'completed';
  if (archived && state.role !== 'admin') throw new Error('這趟任務已經完成封存，無法再刪除照片。');
  const dp = a?.dropPoints.find(x => x.id === dropPointId);
  const path = dp?.photoPath || `${assignmentId}/${dropPointId}.jpg`;
  const supabase = getSupabase();
  const { error: rmErr } = await supabase.storage.from('assignment-photos').remove([path]);
  if (rmErr) throw new Error('刪除照片失敗：' + rmErr.message);
  const resetAt = archived ? new Date().toISOString() : undefined;
  const payload = { status: 'pending', photo_url: null, completed_at: null, delivery_lat: null, delivery_lng: null };
  if (resetAt) payload.admin_reset_at = resetAt;
  // .select()強制PostgREST回傳實際被改到的列：Supabase在RLS擋掉整筆更新時（0列符合）
  // 預設不會回報error，只會悄悄「成功但什麼都沒改」——沒有這個.select()檢查的話，
  // 畫面會看起來像刪除成功（本機state照樣被改掉），但資料庫其實完全沒變，
  // 下次重新整理又會變回原狀，而且使用者完全不會知道發生了什麼事。
  const { data: updRows, error: updErr } = await supabase.from('assignment_drop_points').update(payload).eq('id', dropPointId).select('id');
  // 錯誤訊息把 code/details/hint 都印出來（不只 message）：之前遇到的「悄悄失敗」
  // 就是因為只看 message 看不出真正卡在哪一關，這裡多留一點線索方便下次直接定位。
  if (updErr) throw new Error('更新店點狀態失敗：' + updErr.message + (updErr.code ? `（code:${updErr.code}）` : '') + (updErr.details ? ` [${updErr.details}]` : '') + (updErr.hint ? ` 提示:${updErr.hint}` : ''));
  if (!updRows || !updRows.length) throw new Error('更新店點狀態失敗：沒有任何資料被更新到（可能是權限問題），照片檔案可能已經刪除但狀態沒有改回去，請聯絡工程師確認。');
  if (dp) {
    dp.status = 'pending'; dp.photoPath = null; dp.photo = null; dp.completedAt = null; dp.deliveryLat = null; dp.deliveryLng = null;
    if (resetAt) dp.adminResetAt = resetAt;
  }
}

// 刪的是附加照片（第2、3格）：只是把格子空出來，不影響店點完成狀態——跟主要照片
// 是分開的兩件事，見上面 uploadDropPointMedia 的說明。夥伴自己同樣只能在還沒封存前
// 刪；主控不受限制，理由同 deleteDropPointPhoto。
async function deleteDropPointMedia(assignmentId, mediaId) {
  const a = state.data.assignments.find(x => x.id === assignmentId);
  if (a && a.status === 'completed' && state.role !== 'admin') throw new Error('這趟任務已經完成封存，無法再刪除照片。');
  let dp, media;
  for (const dpp of (a?.dropPoints || [])) { const m = (dpp.media || []).find(x => x.id === mediaId); if (m) { dp = dpp; media = m; break; } }
  const supabase = getSupabase();
  if (media?.path) {
    const { error: rmErr } = await supabase.storage.from('assignment-photos').remove([media.path]);
    if (rmErr) throw new Error('刪除照片失敗：' + rmErr.message);
  }
  // 同deleteDropPointPhoto，加.select()確保真的有刪到列，不是RLS悄悄擋掉卻不報錯。
  const { data: delRows, error: delErr } = await supabase.from('assignment_drop_point_media').delete().eq('id', mediaId).select('id');
  if (delErr) throw new Error('刪除附加照片紀錄失敗：' + delErr.message);
  if (!delRows || !delRows.length) throw new Error('刪除附加照片紀錄失敗：沒有任何資料被刪到（可能是權限問題），請聯絡工程師確認。');
  if (dp) dp.media = (dp.media || []).filter(x => x.id !== mediaId);
}

// ---------- 離線上傳佇列（IndexedDB） ----------
// 訊號差的店家（地下室、倉庫）拍完照上傳失敗，不該直接把照片丟掉逼夥伴重拍——
// 先把整筆「要做的事」存進手機本地，恢復上網後自動補送。用IndexedDB不用
// localStorage：照片dataURL常常1-2MB，localStorage單一網域通常只有5-10MB
// 上限，存幾張就會爆。
const PENDING_DB_NAME = 'fleet_pending_uploads';
const PENDING_STORE = 'queue';

function openPendingDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(PENDING_DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(PENDING_STORE, { keyPath: 'id', autoIncrement: true }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function queuePendingUpload(task) {
  const db = await openPendingDb();
  const id = await new Promise((resolve, reject) => {
    const tx = db.transaction(PENDING_STORE, 'readwrite');
    const req = tx.objectStore(PENDING_STORE).add({ ...task, queuedAt: Date.now() });
    req.onsuccess = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return id;
}

async function listPendingUploads() {
  const db = await openPendingDb();
  const items = await new Promise((resolve, reject) => {
    const tx = db.transaction(PENDING_STORE, 'readonly');
    const req = tx.objectStore(PENDING_STORE).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return items;
}

async function removePendingUpload(id) {
  const db = await openPendingDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(PENDING_STORE, 'readwrite');
    tx.objectStore(PENDING_STORE).delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

// 判斷失敗是不是「網路真的不通」造成的——業務邏輯錯誤（RLS擋掉、店點不存在…）
// 重試也不會成功，不該排進佇列假裝之後會好，應該直接把錯誤丟回去讓夥伴知道。
function isNetworkError(err) {
  if (!err) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = String((err && err.message) || err);
  return /fetch|network|NetworkError|ERR_INTERNET|timed? ?out/i.test(msg);
}

// 恢復上網／App回到前景時呼叫：依序補送佇列（刻意一筆一筆送，不是Promise.all
// 同時送，避免跟夥伴當下操作搶頻寬，也避免一筆卡住時搞不清楚是哪一筆的問題）。
let _flushingPending = false;
async function flushPendingUploads(onItemDone) {
  if (_flushingPending) return;
  _flushingPending = true;
  try {
    const items = await listPendingUploads();
    for (const item of items) {
      try {
        if (item.kind === 'photo') await uploadDropPointPhoto(item.assignmentId, item.dropPointId, item.dataUrl, item.coords || null);
        else await uploadDropPointMedia(item.assignmentId, item.dropPointId, [{ ...dataUrlToBytesAndType(item.dataUrl), mediaType: 'image' }]);
        await removePendingUpload(item.id);
        if (onItemDone) onItemDone({ ok: true, item });
      } catch (e) {
        if (!isNetworkError(e)) { await removePendingUpload(item.id); if (onItemDone) onItemDone({ ok: false, item, error: e }); }
        else break; // 還是沒網路，剩下的留著等下次再試
      }
    }
  } finally {
    _flushingPending = false;
  }
}

// 簡單雜湊（非加密用途，只用來判斷「是不是同一張照片」）：定點取樣字串而非
// 整串逐字元跑——base64常常上百萬字元，全跑一次會卡住UI一下。
function quickImageHash(dataUrl) {
  const s = dataUrl || '';
  let h = 5381;
  const step = Math.max(1, Math.floor(s.length / 2000));
  for (let i = 0; i < s.length; i += step) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36) + '_' + s.length;
}

async function bulkDeleteAssignments(ids) {
  const supabase = getSupabase();
  const { error } = await supabase.from('assignments').delete().in('id', ids);
  if (error) throw new Error('刪除資料失敗：' + error.message);
  const idSet = new Set(ids);
  state.data.assignments = state.data.assignments.filter(a => !idSet.has(a.id));
}

// 只用在「資料匯出」頁刪除已經匯出備份的歷史路線版本（route_versions，
// end_date不是null，代表已被新版本取代、不是目前生效中的版本）。刪除
// route_versions會連動cascade刪掉route_version_points，不會動到routes
// 本身或目前生效的版本。呼叫端(renderExport)已經保證ids只會是已結束的
// 版本，這裡不用再檢查一次。
async function bulkDeleteRouteVersions(ids) {
  const supabase = getSupabase();
  const { error } = await supabase.from('route_versions').delete().in('id', ids);
  if (error) throw new Error('刪除資料失敗：' + error.message);
  const idSet = new Set(ids);
  state.data.routes.forEach(r => { r.versions = r.versions.filter(v => !idSet.has(v.id)); });
}

// ---------------- 薪資調整項 / 月結對帳單 ----------------

// 調整項可以帶日期（input.date）：區間勞報單依日期把調整項歸入期間；沒帶日期的（舊資料或
// 純月結用）視為該月1日。已被任何勞報單（月結或區間）涵蓋的日期不能再新增調整項。
async function createAdjustment(input) {
  const date = input.date || null;
  // 預支的「實際給錢日期」跟「歸屬月份」是兩件獨立的事：同一天給的錢，可能一筆要扣
  // 上個月的報酬、一筆要扣這個月的，沒辦法從日期反推，所以預支一律用主控直接選的
  // 歸屬月份（input.month），日期只是記錄用、不影響算在哪個月。其他調整類型（加項/
  // 減項/代墊款/掛帳）維持原規則：日期自己的月份就是歸屬月份，沒填日期才用結算月份。
  const month = (date && input.type !== 'advance') ? date.slice(0, 7) : input.month;
  // 代墊款（發票）要跟著區間勞報單依日期拆分，一定要有日期；其他調整項日期選填（沒填視為該月1日）。
  if (input.type === 'reimbursement' && !date) throw new Error('代墊款請填「調整項日期」（用發票日期），區間勞報單才會依日期歸入正確的期間。');
  // 預支不參與月結/區間勞報單的日期拆分，只要看歸屬月份本身有沒有被鎖；其他類型則照
  // 實際日期（沒填視為該月1日）檢查有沒有被某張勞報單涵蓋。
  if (input.type === 'advance') {
    const monthCovered = findOverlappingStatement(input.driverId, month + '-01', monthEndStr(month));
    if (monthCovered) throw new Error(`${month} 已經被勞報單（${statementLabel(monthCovered)}）鎖定，無法再新增預支。如需調整請先收回那份勞報單。`);
  } else {
    const covered = findCoveringStatement(input.driverId, date || (month + '-01'));
    if (covered) throw new Error(`${date || month} 已經被勞報單（${statementLabel(covered)}）涵蓋並凍結，無法再新增調整項。如需調整請先收回那份勞報單。`);
  }
  const supabase = getSupabase();
  const { data, error } = await supabase.from('adjustments').insert({
    driver_id: input.driverId, adjustment_month: `${month}-01`, adjustment_date: date,
    adjustment_type: input.type, amount: input.amount, note: input.note || null
  }).select().single();
  if (error) throw new Error('新增調整項失敗：' + error.message);
  const adj = mapAdjustment(data);
  state.data.adjustments.push(adj);
  state._carryInCache = null;
  return adj;
}

// 這筆調整項如果是由加油申報確認轉進來的，刪掉前先把那筆申報退回「待確認」，
// 不然申報會一直顯示已確認、但代墊款其實已經不存在。
async function revertFuelClaimsOfAdjustments(adjustmentIds) {
  const claims = (state.data.fuelClaims || []).filter(c => adjustmentIds.includes(c.adjustmentId));
  if (!claims.length) return;
  const supabase = getSupabase();
  const { error } = await supabase.from('fuel_claims').update({ status: 'pending', adjustment_id: null }).in('id', claims.map(c => c.id));
  if (error) throw new Error('退回加油申報失敗：' + error.message);
  claims.forEach(c => { c.status = 'pending'; c.adjustmentId = null; });
}

async function deleteAdjustment(adjustmentId) {
  await revertFuelClaimsOfAdjustments([adjustmentId]);
  const supabase = getSupabase();
  const { error } = await supabase.from('adjustments').delete().eq('id', adjustmentId);
  if (error) throw new Error('刪除調整項失敗：' + error.message);
  state.data.adjustments = state.data.adjustments.filter(a => a.id !== adjustmentId);
  state._carryInCache = null;
}

async function bulkDeleteAdjustments(ids) {
  await revertFuelClaimsOfAdjustments(ids);
  const supabase = getSupabase();
  const { error } = await supabase.from('adjustments').delete().in('id', ids);
  if (error) throw new Error('刪除資料失敗：' + error.message);
  const idSet = new Set(ids);
  state.data.adjustments = state.data.adjustments.filter(a => !idSet.has(a.id));
  state._carryInCache = null;
}

// ---------------- 趟報酬：額外金額（臨時加錢／拆店調撥）與已付款 ----------------
// 夥伴單趟報酬＝凍結車資（或排定車資）＋額外金額（assignments.extra_pay）。額外金額是併進
// 趟報酬的，所以我的報酬、報酬結算、勞報單、首頁即時利潤全部自動跟著變，不用另外處理；
// 逐筆來源紀錄放在 trip_pay_adjustments（只有主控能看），extra_pay 永遠＝該趟所有紀錄的加總。
// 客戶請款是另外手動輸入的數字，完全不受影響。
function tripPay(a) {
  return (Number(a.payrollFareSnapshot ?? a.fare) || 0) + (Number(a.extraPay) || 0);
}

// 已經被勞報單（月結或區間）涵蓋的趟次，金額已凍結簽名，不能再動額外金額。
function assertTripPayEditable(a) {
  const st = findCoveringStatement(a.driverId, a.date);
  if (st) throw new Error(`${a.date} ${driverName(a.driverId)} 的任務已被勞報單（${statementLabel(st)}）涵蓋並凍結，不能再改額外金額。如需調整請先收回那份勞報單。`);
}

async function fetchTripPayLogs(assignmentIds) {
  if (!assignmentIds || !assignmentIds.length) return [];
  const supabase = getSupabase();
  const { data, error } = await supabase.from('trip_pay_adjustments').select('*').in('assignment_id', assignmentIds).order('created_at');
  if (error) throw new Error('讀取額外金額紀錄失敗：' + error.message);
  return data || [];
}

// 依紀錄重算並寫回這幾趟的 extra_pay。
async function syncExtraPay(assignmentIds) {
  const supabase = getSupabase();
  const logs = await fetchTripPayLogs(assignmentIds);
  for (const id of assignmentIds) {
    const sum = logs.filter(l => l.assignment_id === id).reduce((s, l) => s + Number(l.amount), 0);
    const { error } = await supabase.from('assignments').update({ extra_pay: sum }).eq('id', id);
    if (error) throw new Error('更新額外金額失敗：' + error.message);
    const a = state.data.assignments.find(x => x.id === id);
    if (a) a.extraPay = sum;
  }
}

function normalizeExtraAmount(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) throw new Error('請輸入不是 0 的金額（減錢請輸入負數）');
  return Math.round(n * 100) / 100;
}

// 臨時加錢／減錢：單一趟，金額可正可負。
async function addTripExtra(assignmentId, amount, note) {
  const a = state.data.assignments.find(x => x.id === assignmentId);
  if (!a) throw new Error('找不到這趟車');
  assertTripPayEditable(a);
  const amt = normalizeExtraAmount(amount);
  const supabase = getSupabase();
  const { error } = await supabase.from('trip_pay_adjustments').insert({
    assignment_id: assignmentId, kind: 'extra', amount: amt, note: (note || '').trim() || null
  });
  if (error) throw new Error('新增額外金額失敗：' + error.message);
  await syncExtraPay([assignmentId]);
}

// 拆店調撥：來源趟調整後保留 keepAmount，其他趟各自加 add；總額不要求不變（距離變短可以少付）。
// 三筆以上綁成同一組（group_id），顯示與刪除都以整組為單位。
async function createSplitTransfer({ sourceId, keepAmount, targets, note }) {
  const src = state.data.assignments.find(x => x.id === sourceId);
  if (!src) throw new Error('找不到來源任務');
  if (!targets || !targets.length) throw new Error('請至少選一趟要分過去的車');
  const keep = Number(keepAmount);
  if (!Number.isFinite(keep) || keep < 0) throw new Error('來源任務保留金額要是 0 以上的數字');
  const ids = new Set([sourceId]);
  const rows = [];
  const group = crypto.randomUUID();
  const noteText = (note || '').trim() || null;
  assertTripPayEditable(src);
  const delta = Math.round((keep - tripPay(src)) * 100) / 100;
  if (delta !== 0) rows.push({ assignment_id: sourceId, kind: 'split', group_id: group, amount: delta, note: noteText });
  for (const t of targets) {
    if (ids.has(t.assignmentId)) throw new Error('同一趟不能重複選');
    ids.add(t.assignmentId);
    const a = state.data.assignments.find(x => x.id === t.assignmentId);
    if (!a) throw new Error('找不到要分過去的任務');
    assertTripPayEditable(a);
    const add = Number(t.add);
    if (!Number.isFinite(add) || add < 0) throw new Error('各趟加的金額要是 0 以上的數字');
    if (add !== 0) rows.push({ assignment_id: t.assignmentId, kind: 'split', group_id: group, amount: Math.round(add * 100) / 100, note: noteText });
  }
  if (!rows.length) throw new Error('沒有任何金額變動');
  const supabase = getSupabase();
  const { error } = await supabase.from('trip_pay_adjustments').insert(rows);
  if (error) throw new Error('拆店調撥失敗：' + error.message);
  await syncExtraPay([...ids]);
}

// 刪除一筆紀錄；屬於拆店調撥的整組一起刪（避免只刪一半造成金額對不起來）。
async function deleteTripPayLog(logId) {
  const supabase = getSupabase();
  const { data: log, error: e1 } = await supabase.from('trip_pay_adjustments').select('*').eq('id', logId).single();
  if (e1) throw new Error('讀取紀錄失敗：' + e1.message);
  let q = supabase.from('trip_pay_adjustments').select('*');
  q = log.group_id ? q.eq('group_id', log.group_id) : q.eq('id', logId);
  const { data: logs, error: e2 } = await q;
  if (e2) throw new Error('讀取紀錄失敗：' + e2.message);
  const ids = [...new Set(logs.map(l => l.assignment_id))];
  for (const id of ids) {
    const a = state.data.assignments.find(x => x.id === id);
    if (a) assertTripPayEditable(a);
  }
  const { error } = await supabase.from('trip_pay_adjustments').delete().in('id', logs.map(l => l.id));
  if (error) throw new Error('刪除失敗：' + error.message);
  await syncExtraPay(ids);
}

// 已付款（現金／轉帳）：主控填「區間日期＋付款日期」，區間內這位夥伴已完成、還沒標已付的任務
// 一次標為已付（付款金額依各趟報酬比例攤到每一趟，所以跨月時各月各自算得出已付多少）。
// 只影響「可領淨額」，不影響勞報單金額，跟預支是兩個獨立功能；同一次付款共用 paid_group。
// 只抓必要欄位，不連帶抓店點，區間再長也很輕。
async function fetchDriverTripsInRange(driverId, start, end) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('assignments')
    .select('id, trip_date, driver_id, status, fare, payroll_fare_snapshot, extra_pay, paid_amount, pay_due_date')
    .eq('driver_id', driverId).gte('trip_date', start).lte('trip_date', end).order('trip_date').limit(1000);
  if (error) throw new Error('讀取區間任務失敗：' + error.message);
  return (data || []).map(r => ({
    id: r.id, date: r.trip_date, driverId: r.driver_id, status: r.status,
    fare: Number(r.fare), payrollFareSnapshot: r.payroll_fare_snapshot != null ? Number(r.payroll_fare_snapshot) : null,
    extraPay: Number(r.extra_pay || 0), paidAmount: Number(r.paid_amount || 0), payDueDate: r.pay_due_date || null
  }));
}

function validatePaymentRange(start, end) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(end || '')) throw new Error('請選擇區間的開始與結束日期');
  if (end < start) throw new Error('結束日期不能早於開始日期');
  if ((new Date(end) - new Date(start)) / 86400000 > 62) throw new Error('一次付款的區間最長 62 天');
}

// 預覽／實際付款共用：區間內已完成、尚未標已付的任務與合計。
function unpaidTripsOf(trips) {
  const list = trips.filter(t => t.status === 'completed' && !(Number(t.paidAmount) > 0));
  return { list, total: list.reduce((s, t) => s + tripPay(t), 0) };
}

async function recordPeriodPayment({ driverId, start, end, payDate, method, amount }) {
  validatePaymentRange(start, end);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate || '')) throw new Error('請選擇付款日期');
  if (method !== 'cash' && method !== 'transfer') throw new Error('請選擇付款方式');
  const trips = await fetchDriverTripsInRange(driverId, start, end);
  const { list, total } = unpaidTripsOf(trips);
  if (!list.length) throw new Error('這個區間內沒有「已完成、尚未標已付」的任務');
  await ensureAdjustmentsRange(start);
  const advanceTotal = advanceTotalInRange(driverId, start, end);
  const netTotal = Math.max(0, total - advanceTotal);
  const paying = (amount === '' || amount == null) ? netTotal : Number(amount);
  if (!Number.isFinite(paying) || paying <= 0) throw new Error('付款金額要大於 0');
  if (paying > total + 0.005) throw new Error(`付款金額 $${paying} 超過區間內報酬合計 $${total}`);
  // 依各趟報酬比例攤，最後一趟補尾差，加總一定等於付款金額。
  const group = crypto.randomUUID();
  let allocated = 0;
  const parts = list.map((t, i) => {
    const part = i === list.length - 1 ? Math.round((paying - allocated) * 100) / 100 : Math.round(paying * tripPay(t) / total * 100) / 100;
    allocated += part;
    return { id: t.id, part };
  });
  const supabase = getSupabase();
  const results = await Promise.all(parts.map(p => supabase.from('assignments').update({
    paid_amount: p.part, paid_date: payDate, paid_method: method,
    paid_group: group, paid_period_start: start, paid_period_end: end
  }).eq('id', p.id)));
  const failed = results.find(r => r.error);
  if (failed) throw new Error('記錄已付款失敗（部分任務可能已更新，請重新整理後檢查）：' + failed.error.message);
  parts.forEach(p => {
    const a = state.data.assignments.find(x => x.id === p.id);
    if (a) Object.assign(a, { paidAmount: p.part, paidDate: payDate, paidMethod: method, paidGroup: group, paidPeriodStart: start, paidPeriodEnd: end });
  });
  state._pendingPayCache = null;
  state._carryInCache = null;
  return { count: list.length, total: paying, skipped: trips.filter(t => t.status === 'completed').length - list.length };
}

// 2026-11-15：全月付清——使用者要求「夥伴匯款清單」要能一次把一整個月（含之前月份掛帳、
// 歸屬這個月的部分，以及這個月自己的加項／減項）全部登記成已付款，按一下，那個月就整個
// 結清，可領淨額變 $0，不用自己拆好幾次登記。已經有 paid_amount 的任務（不管是本月自己
// 標過，還是掛帳那邊已經登記過）一律跳過，不會重複寫入。
// 2026-11-15再補：加項／減項調整項本身沒有「已付款」欄位可以標記（只有任務才有），所以
// 把這個月的加減項淨額也算進這次要登記的金額裡，分攤寫進任務的已付款金額上——如果這個月
// 任務全部已經付過了（像加項掛在已經結清的月份這種情況），就追加寫到該月隨便一筆已完成
// 任務的已付款金額上，把這筆加減項也一起收乾淨，不會因為沒有「還沒付的任務」可以依附就
// 永遠卡住付不掉。
async function recordMonthlyPayment({ driverId, monthStr, payDate, method }) {
  if (!/^\d{4}-\d{2}$/.test(monthStr || '')) throw new Error('月份格式錯誤');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate || '')) throw new Error('請選擇付款日期');
  if (method !== 'cash' && method !== 'transfer') throw new Error('請選擇付款方式');
  const monthStart = monthStr + '-01', monthEnd = monthEndStr(monthStr);
  const ownTrips = await fetchDriverTripsInRange(driverId, monthStart, monthEnd);
  const { list: ownUnpaid } = unpaidTripsOf(ownTrips);
  const history = await fetchDeferralHistory(driverId);
  const deferredInUnpaid = history.filter(t => (t.date < monthStart || t.date > monthEnd) && t.payDueMonth === monthStr && !(Number(t.paidAmount) > 0));
  const freshTargets = [...ownUnpaid, ...deferredInUnpaid];
  await ensureAdjustmentsRange(monthStart);
  // 預支依「歸屬月份」算（跟 computeDriverPayable()/報酬結算頁、匯款清單同一套規則），不是
  // 依實際給錢日期——advanceTotalInRange()是給「期間付款」用的舊邏輯，給錢日期可能跟歸屬
  // 月份不同月（例如12/2給的錢算在11月），照日期找會漏算，登記付款的金額就會跟畫面顯示的
  // 「可領淨額」對不起來（2026-12-10修，大頭11月的案例）。
  const advanceTotal = (state.data.adjustments || []).filter(a => a.driverId === driverId && a.type === 'advance' && a.month === monthStr)
    .reduce((s, a) => s + Math.abs(Number(a.amount) || 0), 0);
  // 這個月的加項／減項（跟 statementNetFromAdjustments() 同一套規則，排除預支／代墊款）。
  const monthAdj = (state.data.adjustments || []).filter(a => a.driverId === driverId && a.month === monthStr && a.type !== 'advance' && a.type !== 'reimbursement');
  const adjNet = monthAdj.reduce((s, a) => s + (a.type === 'add' ? Number(a.amount) : -Math.abs(Number(a.amount))), 0);
  const tripGross = freshTargets.reduce((s, t) => s + tripPay(t), 0);
  // 承接前幾個月還沒扣完的超支餘額（跟「夥伴匯款清單」同一套 computeCarryInMap()，負數或0）——
  // 漏掉這塊的話，登記付款的金額會比畫面上的「可領淨額」多付出這部分（2026-12-10修）。
  const carryMap = await computeCarryInMap(monthStr, [driverId]);
  const carryIn = carryMap.get(driverId) || 0;
  // 2026-12-15修：原本算「這次要付的任務金額（tripGross）−整月預支」，如果這個月已經
  // 透過「週期任務清單」分次付過一部分（那次已經扣過一次預支），這裡又會把整月預支
  // 重新扣一次，變成同一筆預支被扣兩次、少付夥伴錢（車紹綱11月案例：週期任務清單先付
  // 一段、已扣過1500預支；月底在匯款清單登記剩下的，這裡又扣了一次1500，該付1725卻
  // 只付了225）。改成算「這個月全部該付的淨額−這個月已經實際付過的總額」，不管前面
  // 分幾次付、用哪個功能付的，預支／超支都只會扣一次。
  const ownTripGrossAll = ownTrips.filter(t => t.status === 'completed').reduce((s, t) => s + tripPay(t), 0);
  const ownPaidSoFar = ownTrips.reduce((s, t) => s + (Number(t.paidAmount) || 0), 0);
  const deferredInGross = deferredInUnpaid.reduce((s, t) => s + tripPay(t), 0);
  const paying = Math.max(0, Math.round((ownTripGrossAll + adjNet - advanceTotal + carryIn - ownPaidSoFar + deferredInGross) * 100) / 100);
  if (paying <= 0) return { count: 0, total: 0 }; // 這個月（含掛帳、加減項）沒有要付的，批次情境下當作跳過這個人，不當成錯誤中斷整批
  const group = crypto.randomUUID();
  let writes; // { id, patch }[]
  if (freshTargets.length) {
    let allocated = 0;
    writes = freshTargets.map((t, i) => {
      const part = i === freshTargets.length - 1 ? Math.round((paying - allocated) * 100) / 100 : Math.round(paying * tripPay(t) / tripGross * 100) / 100;
      allocated += part;
      return { id: t.id, patch: { paid_amount: part, paid_date: payDate, paid_method: method, paid_group: group, paid_period_start: monthStart, paid_period_end: monthEnd } };
    });
  } else {
    // 這個月任務（含掛帳）全部已經付過了，剩下的 paying 完全來自加減項——追加到該月
    // 隨便一筆已完成任務的已付款金額上（在既有金額上加上去，不是覆蓋）。這裡刻意不改那筆
    // 任務原本的付款日期／方式／分組——使用者實測發現，如果連日期一起覆蓋，會把那筆任務
    // 原本「一次付清」的紀錄拆成「兩筆不同日期」，夥伴「我的報酬」的已支付紀錄會變得很亂、
    // 看起來像分兩次付款。這筆加項金額本來就沒有自己的日期可以記，追加的金額就沿用被依附
    // 那筆任務原本的日期，不另外產生一條新紀錄。
    const anyTrip = ownTrips.find(t => t.status === 'completed');
    if (!anyTrip) throw new Error('這個月沒有任何已完成任務可以依附登記這筆加減項，請到「報酬結算」手動確認');
    writes = [{ id: anyTrip.id, patch: { paid_amount: Math.round((Number(anyTrip.paidAmount || 0) + paying) * 100) / 100 } }];
  }
  const supabase = getSupabase();
  const results = await Promise.all(writes.map(w => supabase.from('assignments').update(w.patch).eq('id', w.id)));
  const failed = results.find(r => r.error);
  if (failed) throw new Error('記錄已付款失敗（部分任務可能已更新，請重新整理後檢查）：' + failed.error.message);
  writes.forEach(w => {
    const a = state.data.assignments.find(x => x.id === w.id);
    if (a) Object.assign(a, {
      paidAmount: w.patch.paid_amount,
      ...(w.patch.paid_date ? { paidDate: w.patch.paid_date, paidMethod: w.patch.paid_method, paidGroup: w.patch.paid_group, paidPeriodStart: w.patch.paid_period_start, paidPeriodEnd: w.patch.paid_period_end } : {})
    });
  });
  state._pendingPayCache = null;
  state._carryInCache = null;
  return { count: writes.length, total: paying };
}

// 取消整次付款（同一個 paid_group 的所有任務一起取消）。
async function cancelPaymentGroup(groupId) {
  const supabase = getSupabase();
  const { error } = await supabase.from('assignments')
    .update({ paid_amount: 0, paid_date: null, paid_method: null, paid_group: null, paid_period_start: null, paid_period_end: null })
    .eq('paid_group', groupId);
  if (error) throw new Error('取消付款失敗：' + error.message);
  state.data.assignments.forEach(a => {
    if (a.paidGroup === groupId) Object.assign(a, { paidAmount: 0, paidDate: null, paidMethod: null, paidGroup: null, paidPeriodStart: null, paidPeriodEnd: null });
  });
  state._pendingPayCache = null;
  state._carryInCache = null;
}

// ---------------- 延後付款（掛帳）與待付款清單 ----------------
// 夥伴同意晚一點領（例如 9月做的事併入10月薪資、11/15才撥款）：主控把那段期間「已完成、還沒付」的
// 任務掛帳，記錄「歸屬月份」（算進哪個月的應付/匯款清單）跟「預計付款日」（實際轉帳日，可能跟歸屬
// 月份不同月——公司慣例是歸屬月份的次月15日撥款）；到了預計日轉帳後，用上面的區間付款登記，掛帳
// 自動消失。只標記有掛帳的任務，舊月份沒有逐趟標過已付，不會被誤當成欠款。完全不影響勞報單與可領
// 淨額計算。
// 2026-11-11：原本只有「預計付款日」一個欄位，同時兼當「算進哪個月」跟「實際轉帳日」用，使用者
// 實測發現兩者常常不同月（歸屬10月、但11/15才撥款），硬共用一個欄位會讓應付清單出現在錯的月份。
// 拆成pay_due_month（歸屬月份）＋pay_due_date（實際撥款日）兩個獨立欄位。
function shiftMonth(monthStr, n) {
  const [y, m] = monthStr.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
async function deferPayment({ driverId, start, end, dueDate, dueMonth, note }) {
  validatePaymentRange(start, end);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate || '')) throw new Error('請選擇預計付款日');
  if (!/^\d{4}-\d{2}$/.test(dueMonth || '')) throw new Error('請選擇歸屬月份');
  const text = (note || '').trim();
  if (text.length > 60) throw new Error('備註請控制在60字以內');
  const trips = await fetchDriverTripsInRange(driverId, start, end);
  const targets = trips.filter(t => t.status === 'completed' && !(Number(t.paidAmount) > 0));
  if (!targets.length) throw new Error('這個區間內沒有「已完成、尚未付款」的任務可以掛帳');
  const supabase = getSupabase();
  const results = await Promise.all(targets.map(t => supabase.from('assignments').update({ pay_due_date: dueDate, pay_due_month: dueMonth, pay_due_note: text || null }).eq('id', t.id)));
  const failed = results.find(r => r.error);
  if (failed) throw new Error('掛帳失敗（部分任務可能已更新，請重新整理後檢查）：' + failed.error.message);
  targets.forEach(t => {
    const a = state.data.assignments.find(x => x.id === t.id);
    if (a) { a.payDueDate = dueDate; a.payDueMonth = dueMonth; a.payDueNote = text; }
  });
  state._pendingPayCache = null;
  return { count: targets.length, total: targets.reduce((s, t) => s + tripPay(t), 0) };
}

async function cancelDeferredPayment(assignmentIds) {
  const supabase = getSupabase();
  const { error } = await supabase.from('assignments').update({ pay_due_date: null, pay_due_month: null, pay_due_note: null }).in('id', assignmentIds);
  if (error) throw new Error('取消掛帳失敗：' + error.message);
  state.data.assignments.forEach(a => { if (assignmentIds.includes(a.id)) { a.payDueDate = null; a.payDueMonth = null; a.payDueNote = ''; } });
  state._pendingPayCache = null;
}

// 所有掛帳中（已完成、有預計付款日、還沒付）的任務，精簡欄位；driverId 給了就只抓那位（夥伴端用）。
async function fetchDeferredTrips(driverId) {
  const supabase = getSupabase();
  let q = supabase.from('assignments')
    .select('id, trip_date, driver_id, fare, payroll_fare_snapshot, extra_pay, pay_due_date, pay_due_month, pay_due_note')
    .eq('status', 'completed').eq('paid_amount', 0).not('pay_due_date', 'is', null).order('pay_due_date').limit(1000);
  if (driverId) q = q.eq('driver_id', driverId);
  const { data, error } = await q;
  if (error) throw new Error('讀取待付款清單失敗：' + error.message);
  return (data || []).map(r => ({
    id: r.id, date: r.trip_date, driverId: r.driver_id, fare: Number(r.fare),
    payrollFareSnapshot: r.payroll_fare_snapshot != null ? Number(r.payroll_fare_snapshot) : null,
    extraPay: Number(r.extra_pay || 0), payDueDate: r.pay_due_date,
    // 舊資料沒有歸屬月份（這欄是後來加的）：用預計付款日往前推一個月當預設值，不會憑空消失或算錯月份。
    payDueMonth: r.pay_due_month || shiftMonth(r.pay_due_date.slice(0, 7), -1),
    payDueNote: r.pay_due_note || ''
  }));
}
// 同一位夥伴＋同一個歸屬月份＋同一個預計付款日＋同一備註 合成一筆待付款。
function groupDeferred(trips) {
  const map = new Map();
  trips.forEach(t => {
    const k = `${t.driverId}|${t.payDueMonth}|${t.payDueDate}|${t.payDueNote}`;
    const g = map.get(k) || { driverId: t.driverId, dueMonth: t.payDueMonth, due: t.payDueDate, note: t.payDueNote, ids: [], start: t.date, end: t.date, total: 0 };
    g.ids.push(t.id); g.total += tripPay(t);
    if (t.date < g.start) g.start = t.date;
    if (t.date > g.end) g.end = t.date;
    map.set(k, g);
  });
  return [...map.values()].sort((a, b) => a.due.localeCompare(b.due) || String(a.driverId).localeCompare(String(b.driverId)));
}
// 掛帳金額依「檢視的月份」拆成兩塊：inRange是這個月做的事、但掛到別的月份算（只註明已掛帳，不計入
// 應付合計）；other是別的月份做的事、但「歸屬月份」是這個月（要算進這個月的應付合計）。判斷other用
// 歸屬月份（pay_due_month），不是實際付款日——同一筆錢只會在它歸屬的那一個月被算進應付合計，不會
// 因為付款日是別的月份就算錯月份，也不會每個月重複出現。dues 是實際預計付款日（去重、由早到晚），
// 單純顯示用，不影響算在哪個月。
function deferredSplit(trips, start, end) {
  const monthStr = start.slice(0, 7);
  const pack = list => ({
    total: list.reduce((sum, t) => sum + tripPay(t), 0),
    dues: [...new Set(list.map(t => t.payDueDate))].sort()
  });
  return {
    inRange: pack(trips.filter(t => t.date >= start && t.date <= end)),
    other: pack(trips.filter(t => (t.date < start || t.date > end) && t.payDueMonth === monthStr))
  };
}
// 2026-11-15：掛帳的「歷史」——不像 fetchDeferredTrips() 只抓還沒付的（那個是「待付款清單」
// 專用，付完就該消失，合理）。這支連已經付過的也一起抓，給「我的報酬」「報酬結算」畫面用來
// 顯示「這筆曾經掛過帳」的永久註記：使用者反饋，一旦實際撥款，畫面上「已掛帳」的痕跡就整個
// 消失、變成普通的「已付款」，夥伴/主控看不出這筆錢原本是9月做的事、10月才算、11月才撥款，
// 這段故事應該留著讓人看得懂，不是付完就清空不留紀錄。
async function fetchDeferralHistory(driverId) {
  const supabase = getSupabase();
  let q = supabase.from('assignments')
    .select('id, trip_date, driver_id, fare, payroll_fare_snapshot, extra_pay, pay_due_date, pay_due_month, pay_due_note, paid_amount, paid_date, paid_method, paid_group, paid_period_start, paid_period_end')
    .not('pay_due_date', 'is', null).order('pay_due_date').limit(1000);
  if (driverId) q = q.eq('driver_id', driverId);
  const { data, error } = await q;
  if (error) throw new Error('讀取掛帳歷史失敗：' + error.message);
  return (data || []).map(r => ({
    id: r.id, date: r.trip_date, driverId: r.driver_id, fare: Number(r.fare),
    payrollFareSnapshot: r.payroll_fare_snapshot != null ? Number(r.payroll_fare_snapshot) : null,
    extraPay: Number(r.extra_pay || 0), payDueDate: r.pay_due_date,
    payDueMonth: r.pay_due_month || shiftMonth(r.pay_due_date.slice(0, 7), -1),
    payDueNote: r.pay_due_note || '',
    paidAmount: Number(r.paid_amount || 0), paidDate: r.paid_date || null,
    paidMethod: r.paid_method || null, paidGroup: r.paid_group || null,
    paidPeriodStart: r.paid_period_start || null, paidPeriodEnd: r.paid_period_end || null
  }));
}
// 跟 deferredSplit() 同一種 inRange／other 分法，但不只算金額——還要分「已撥款」跟「還沒撥款」
// 兩種，才能分別顯示「已掛帳，預計X撥款」或「已掛帳，已於X撥款」。財務計算（可領淨額／當月淨額）
// 只能用 pendingTotal（還沒撥款的部分）——已經撥款的部分，driverMonthly() 早就透過那幾趟任務
// 自己的 paid_amount 算進「已付款」扣掉了，不能在這裡用 paidTotal 再扣一次，不然會變成重複扣款。
// ['2026-09'] -> '9月'；['2026-08','2026-09'] -> '8月、9月'——顯示掛帳來源月份用，
// 不能寫「之前月份」這種含糊字眼。
function monthsLabel(months) {
  return months.map(m => Number(m.slice(5, 7)) + '月').join('、');
}
function deferralAnnotations(trips, start, end) {
  const monthStr = start.slice(0, 7);
  const pack = list => {
    const pending = list.filter(t => !(Number(t.paidAmount) > 0));
    const paid = list.filter(t => Number(t.paidAmount) > 0);
    const pendingTotal = pending.reduce((s, t) => s + tripPay(t), 0);
    const paidTotal = paid.reduce((s, t) => s + tripPay(t), 0);
    return {
      total: pendingTotal + paidTotal,
      pendingTotal, pendingDues: [...new Set(pending.map(t => t.payDueDate))].sort(),
      paidTotal, paidDates: [...new Set(paid.map(t => t.paidDate))].sort(),
      // 這幾趟實際是哪個月做的事（不是歸屬月份）——顯示「X月掛帳合併至本月」要用具體月份，
      // 不能寫「之前月份」這種含糊字眼（使用者明確要求：財務數字不能寫得敷衍）。
      sourceMonths: [...new Set(list.map(t => t.date.slice(0, 7)))].sort()
    };
  };
  return {
    inRange: pack(trips.filter(t => t.date >= start && t.date <= end)),
    other: pack(trips.filter(t => (t.date < start || t.date > end) && t.payDueMonth === monthStr))
  };
}
// 首頁用：5 分鐘內共用同一份結果，付款／掛帳動作會清掉快取。
async function getDeferredCached() {
  const c = state._pendingPayCache;
  if (c && Date.now() - c.at < 5 * 60 * 1000) return c.groups;
  const groups = groupDeferred(await fetchDeferredTrips());
  state._pendingPayCache = { at: Date.now(), groups };
  return groups;
}
// 到期狀態：overdue 逾期、today 今天、soon 3 天內、later 其他。
function deferredStatus(due) {
  const today = todayStr();
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  const days = Math.round((new Date(due + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000);
  return days <= 3 ? 'soon' : 'later';
}

// ---------------- 客戶請款例外調整（跟夥伴薪資調整項是兩回事） ----------------

async function createBillingAdjustment(input) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('billing_adjustments').insert({
    channel_id: input.channelId, period_start: input.periodStart, period_end: input.periodEnd,
    note: input.note, amount: input.amount
  }).select().single();
  if (error) throw new Error('新增請款調整項失敗：' + error.message);
  const adj = mapBillingAdjustment(data);
  state.data.billingAdjustments.push(adj);
  return adj;
}

async function deleteBillingAdjustment(id) {
  const supabase = getSupabase();
  const { error } = await supabase.from('billing_adjustments').delete().eq('id', id);
  if (error) throw new Error('刪除請款調整項失敗：' + error.message);
  state.data.billingAdjustments = state.data.billingAdjustments.filter(a => a.id !== id);
}

// ---------------- 公告（主控發布給全體夥伴看的訊息） ----------------

// audience 'all'：全體夥伴；'selected'：只有 driverIds 列出的那幾位看得到。
// active：預設true（一般手動發布就是立刻上架）；小碳草擬公告時會明確傳false，
// 先建一筆「已下架」狀態的草稿，老闆到「公告管理」審核、按「重新上架」才算真的發布
// ——跟rolloverNextWeekIfNeeded()自動建published:false草稿班表是同一套治理邏輯。
async function createAnnouncement(input) {
  const supabase = getSupabase();
  const audience = input.audience === 'selected' ? 'selected' : 'all';
  const { data, error } = await supabase.from('announcements').insert({
    title: input.title, content: input.content, audience, active: input.active === false ? false : true
  }).select().single();
  if (error) throw new Error('發布公告失敗：' + error.message);
  let driverIds = [];
  if (audience === 'selected' && input.driverIds && input.driverIds.length) {
    const rows = input.driverIds.map(driverId => ({ announcement_id: data.id, driver_id: driverId }));
    const { error: recErr } = await supabase.from('announcement_recipients').insert(rows);
    if (recErr) throw new Error('設定公告發送對象失敗：' + recErr.message);
    driverIds = input.driverIds;
  }
  const a = { ...mapAnnouncement(data), driverIds };
  state.data.announcements.unshift(a);
  return a;
}

async function updateAnnouncement(id, input) {
  const supabase = getSupabase();
  const audience = input.audience === 'selected' ? 'selected' : 'all';
  const { data, error } = await supabase.from('announcements').update({
    title: input.title, content: input.content, audience
  }).eq('id', id).select().single();
  if (error) throw new Error('更新公告失敗：' + error.message);
  // 對象名單整批重建最簡單、最不容易漏改：全部刪掉再依目前選的重新插入，
  // 不用另外算「加了誰、少了誰」的差異。
  const { error: delErr } = await supabase.from('announcement_recipients').delete().eq('announcement_id', id);
  if (delErr) throw new Error('更新公告發送對象失敗：' + delErr.message);
  let driverIds = [];
  if (audience === 'selected' && input.driverIds && input.driverIds.length) {
    const rows = input.driverIds.map(driverId => ({ announcement_id: id, driver_id: driverId }));
    const { error: recErr } = await supabase.from('announcement_recipients').insert(rows);
    if (recErr) throw new Error('設定公告發送對象失敗：' + recErr.message);
    driverIds = input.driverIds;
  }
  const idx = state.data.announcements.findIndex(a => a.id === id);
  if (idx >= 0) state.data.announcements[idx] = { ...mapAnnouncement(data), driverIds };
}

// 下架用軟刪除（active=false）而不是直接刪除列——夥伴那邊 RLS 只擋掉
// active=false 的，不代表歷史上發過這則公告的紀錄要一起消失，主控自己
// 這邊（不受 active 篩選）還是看得到、可以重新上架。
async function setAnnouncementActive(id, active) {
  const supabase = getSupabase();
  const { error } = await supabase.from('announcements').update({ active }).eq('id', id);
  if (error) throw new Error('更新公告狀態失敗：' + error.message);
  const a = state.data.announcements.find(x => x.id === id);
  if (a) a.active = active;
}

async function deleteAnnouncement(id) {
  const supabase = getSupabase();
  const { error } = await supabase.from('announcements').delete().eq('id', id);
  if (error) throw new Error('刪除公告失敗：' + error.message);
  state.data.announcements = state.data.announcements.filter(a => a.id !== id);
}

// 全體夥伴固定套用同一個所得類別；如果貴公司實際適用的所得類別不是這個，
// 請直接改這個常數即可，不用逐月手動修改每張勞報單。
const PAYROLL_INCOME_TYPE = '執行業務所得';
// 稅務／二代健保補充保費費率與起扣門檻。⚠️ 這兩個數字（10% 扣繳率、
// 單筆NT$20,000起扣點、2.11%補充保費費率）是台灣目前普遍適用的參考值，
// 但實際是否適用、門檻是否變動，請務必先請會計師／記帳士確認過一次再
// 正式依賴這個自動判斷結果，避免扣錯稅或漏扣。
const PAYROLL_TAX_RATE = 0.10;
const PAYROLL_NHI_RATE = 0.0211;
const PAYROLL_WITHHOLD_THRESHOLD = 20000;
// reimbursement＝夥伴代墊款（例如油資，憑證開公司統編）：這筆錢已經包含在
// 報酬總額裡一起付給夥伴，但屬於代墊還款、不是所得，扣稅／補充保費的門檻
// 判斷跟計算基礎只用「報酬總額 − 代墊款」（所得額）；實領金額＝報酬總額 −
// 稅 − 補充保費，夥伴實際收到的錢跟沒有代墊時的算法一致。
function computePayrollDeductions(grossAmount, reimbursement = 0) {
  const amt = Math.round(Number(grossAmount) || 0);
  const reimb = Math.min(Math.max(Math.round(Number(reimbursement) || 0), 0), Math.max(amt, 0));
  const taxable = amt - reimb;
  const withhold = taxable >= PAYROLL_WITHHOLD_THRESHOLD;
  const taxAmount = withhold ? Math.round(taxable * PAYROLL_TAX_RATE) : 0;
  const nhiAmount = withhold ? Math.round(taxable * PAYROLL_NHI_RATE) : 0;
  return {
    incomeType: PAYROLL_INCOME_TYPE,
    withholdTax: withhold, taxRate: withhold ? PAYROLL_TAX_RATE : 0, taxAmount,
    withholdNhi: withhold, nhiRate: withhold ? PAYROLL_NHI_RATE : 0, nhiAmount,
    taxableAmount: taxable, reimbursement: reimb,
    actualNet: amt - taxAmount - nhiAmount
  };
}

// live: driverMonthly() 算出來的即時金額（凍結當下的快照數字）。這裡故意
// 不直接用live.adjTotal/live.net——那是含預支扣減的即時參考值，勞報單是
// 正式文件，預支不算扣款，凍結存檔時要用statementNetFromAdjustments()
// 重新排除預支再算一次（見index.html該函式旁邊的說明）。
// 勞報單勞務名稱：預設「貨物配送及到店協助理貨勞務」。主控可以依夥伴改名稱，但規則是名稱
// 要符合系統記錄的實際工作——當月有完成任務時，名稱必須含「配送」；當月沒有任務才可自由填寫。
const DEFAULT_SERVICE_NAME = '到店協助理貨勞務';
function validateServiceName(name, tripCount) {
  name = (name || '').trim();
  if (!name) return;
  if (name.length > 30) throw new Error('勞務名稱最多 30 個字');
  if (tripCount > 0 && !name.includes('理貨')) {
    throw new Error(`勞務名稱「${name}」沒有寫到「理貨」，但這位夥伴本月在系統裡有 ${tripCount} 趟完成的任務。名稱必須符合實際工作，請修改夥伴資料裡的勞務名稱（需含「理貨」）。`);
  }
}

// ---------------- 區間勞報單（依實際付款期間開單） ----------------
// 夥伴每週（或每次付款）請款時，主控可以自選日期區間開一張勞報單：金額由系統裡該區間的
// 完成任務與調整項（依調整項日期）算出來，不能手動改；給付日期記錄實際轉帳日。
// 區間不可跟同一位夥伴的其他勞報單（月結或區間）重疊，避免同一段期間重複開單。

function statementRange(s) {
  return s.periodStart ? [s.periodStart, s.periodEnd] : [s.month + '-01', monthEndStr(s.month)];
}
function statementLabel(s) {
  return s.periodStart ? `${s.periodStart}～${s.periodEnd}` : s.month;
}
function findOverlappingStatement(driverId, start, end, excludeId) {
  return state.data.statements.find(s => {
    if (s.driverId !== driverId || s.id === excludeId) return false;
    const [a, b] = statementRange(s);
    return a <= end && b >= start;
  });
}
function findCoveringStatement(driverId, date) {
  return findOverlappingStatement(driverId, date, date);
}
// 調整項的有效日期：有日期用日期，舊資料沒日期的視為該月1日。
function adjustmentEffectiveDate(a) {
  return a.date || (a.month + '-01');
}
// 某位夥伴在某期間內已登記的預支總額——「登記一次付款」要扣掉這筆，不然預支
// 會被算兩次（一次在這裡的已付款，一次在月結/區間勞報單的「已預支」扣項），
// 多扣掉的那筆會被系統當成夥伴超領，從下個月的應付金額再扣一次。
function advanceTotalInRange(driverId, start, end) {
  return state.data.adjustments.filter(a => a.driverId === driverId && a.type === 'advance' && adjustmentEffectiveDate(a) >= start && adjustmentEffectiveDate(a) <= end)
    .reduce((s, a) => s + Math.abs(Number(a.amount) || 0), 0);
}

async function confirmPeriodStatement(driverId, start, end, payDate, live, payMethod) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) throw new Error('請選擇正確的起訖日期');
  if (end < start) throw new Error('結束日期不能早於開始日期');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate || '')) throw new Error('請填寫實際給付日期');
  if (end > todayStr()) throw new Error('結束日期不能是未來的日期（期間內的任務要已經完成）');
  const overlap = findOverlappingStatement(driverId, start, end);
  if (overlap) throw new Error(`這段期間跟已存在的勞報單（${statementLabel(overlap)}）重疊，不能重複開單。`);
  const supabase = getSupabase();
  const driver = (state.data.drivers || []).find(d => d.id === driverId);
  const serviceName = ((driver && driver.serviceName) || '').trim();
  validateServiceName(serviceName, (live.trips || []).length);
  const { adjTotal, net } = statementNetFromAdjustments(live.tripTotal, live.adjustments);
  const reimbursement = live.adjustments.filter(a => a.type === 'reimbursement').reduce((s, a) => s + Math.abs(Number(a.amount) || 0), 0);
  const ded = computePayrollDeductions(net, reimbursement);
  const { data, error } = await supabase.from('statements').insert({
    driver_id: driverId, statement_month: `${end.slice(0, 7)}-01`,
    period_start: start, period_end: end, pay_date: payDate,
    trip_total: live.tripTotal, adj_total: adjTotal, net_amount: net,
    income_type: ded.incomeType,
    withhold_tax: ded.withholdTax, tax_rate: ded.taxRate, tax_amount: ded.taxAmount,
    withhold_nhi: ded.withholdNhi, nhi_rate: ded.nhiRate, nhi_amount: ded.nhiAmount,
    actual_net_amount: ded.actualNet, reimbursement_amount: ded.reimbursement,
    service_name: serviceName || null, pay_method: payMethod === 'cash' ? 'cash' : 'transfer',
    status: 'awaiting_signature', confirmed_at: new Date().toISOString(), admin_acked: false
  }).select().single();
  if (error) throw new Error('區間勞報單建立失敗：' + error.message);
  const st = mapStatement(data);
  state.data.statements.push(st);
  state._carryInCache = null;
  return st;
}

async function ackStatement(statementId) {
  const supabase = getSupabase();
  const { error } = await supabase.from('statements').update({ admin_acked: true }).eq('id', statementId);
  if (error) throw new Error('標記已讀失敗：' + error.message);
  const s = state.data.statements.find(x => x.id === statementId);
  if (s) s.adminAcked = true;
}

async function signStatement(statementId, signatureDataUrl) {
  const { bytes, contentType } = dataUrlToBytesAndType(signatureDataUrl);
  const path = `${statementId}.png`;
  const supabase = getSupabase();
  const { error: upErr } = await supabase.storage.from('signatures').upload(path, bytes, { contentType, upsert: true });
  if (upErr) throw new Error('簽名上傳失敗：' + upErr.message);

  const signedAt = new Date().toISOString();
  const { error } = await supabase.from('statements')
    .update({ status: 'signed', signed_at: signedAt, signature_url: path })
    .eq('id', statementId);
  if (error) throw new Error('回簽失敗：' + error.message);

  const s = state.data.statements.find(x => x.id === statementId);
  if (s) { s.status = 'signed'; s.signedAt = signedAt; s.signatureDataUrl = signatureDataUrl; }
}

// 主控退回簽名：把已回簽的勞報單退回「待回簽」狀態，讓夥伴可以重新簽名
// （例如簽名簽錯、看不清楚）。不刪除舊的簽名圖檔（夥伴重簽時 signStatement()
// 會用同一個路徑 upsert 覆蓋掉），只重置狀態欄位。
async function rejectStatementSignature(statementId) {
  const supabase = getSupabase();
  const { error } = await supabase.from('statements')
    .update({ status: 'awaiting_signature', signed_at: null, signature_url: null })
    .eq('id', statementId);
  if (error) throw new Error('退回簽名失敗：' + error.message);
  const s = state.data.statements.find(x => x.id === statementId);
  if (s) { s.status = 'awaiting_signature'; s.signedAt = null; s.signatureDataUrl = null; s.adminAcked = false; }
}

// 收回月結：帳務有問題時，把已經月結確認的勞報單整份刪除，那個月份回到「尚未月結
// 確認」，就可以重新新增／刪除調整項、修正後再月結確認一次。跟「退回簽名」不同：
// 退回簽名只是讓夥伴重簽，金額仍是凍結的；收回是連凍結金額一起作廢。夥伴端會
// 看不到這份勞報單；已簽名的簽名圖檔不刪（路徑是舊的狀態id，重新月結後不會被用到，
// 檔案很小、在私有bucket裡，留著不影響）。
async function revokeStatements(ids) {
  if (!ids || !ids.length) return;
  const supabase = getSupabase();
  const { error } = await supabase.from('statements').delete().in('id', ids);
  if (error) throw new Error('收回月結失敗：' + error.message);
  const idSet = new Set(ids);
  state.data.statements = state.data.statements.filter(x => !idSet.has(x.id));
  state._carryInCache = null;
}

// 夥伴首頁「同任務起點今日出發狀況」：呼叫 schema.sql 裡的
// security definer 函式 driver_depot_overview()，只回傳沒有金額的窄
// 欄位（車次名稱/夥伴姓名/狀態），繞過夥伴只能查自己任務的RLS限制，
// 但不會洩漏其他夥伴的薪資/請款資料。
async function fetchDepotOverview(date) {
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc('driver_depot_overview', { p_date: date });
  if (error) { console.error('取得同任務起點車隊狀況失敗:', error.message); return []; }
  return (data || []).map(r => ({
    assignmentId: r.assignment_id,
    routeName: routeDisplayName(r.route_name),
    driverName: r.driver_name,
    status: r.status,
    seq: r.seq,
    shift: r.shift
  }));
}

// 夥伴自己按「確認簽名」把 signed 鎖定成 confirmed，鎖定後夥伴端不再顯示
// 「重新簽名」按鈕（例如主控已經拿這份簽名去申報國稅局之後，就不該再讓
// 簽名內容悄悄變掉）。主控的退回簽名不受這個狀態影響，隨時能退回重簽。
async function confirmSignature(statementId) {
  const supabase = getSupabase();
  const { error } = await supabase.from('statements')
    .update({ status: 'confirmed' })
    .eq('id', statementId);
  if (error) throw new Error('確認簽名失敗：' + error.message);
  const s = state.data.statements.find(x => x.id === statementId);
  if (s) s.status = 'confirmed';
}

// ---------------- 系統設定 ----------------


// ---------- 戰情室：門檻設定與「已看到／已處理」標記 ----------
// 門檻存在 settings.warroom_config（jsonb，null＝用預設值）；標記存在 war_room_marks（每趟任務一列，
// acked_count／resolved_count 記的是「當時有幾站回報未完成原因」，之後又有新的未完成原因就會重新亮起）。
async function saveWarroomConfig(cfg) {
  const supabase = getSupabase();
  const { error } = await supabase.from('settings').update({ warroom_config: cfg }).eq('id', 1);
  if (error) throw new Error('儲存戰情室門檻失敗：' + error.message);
  state.data.settings.warroomConfig = cfg;
}
async function saveWarroomToken(token) {
  const supabase = getSupabase();
  const { error } = await supabase.from('settings').update({ warroom_token: token }).eq('id', 1);
  if (error) throw new Error('儲存外部連結失敗：' + error.message);
  state.data.settings.warroomToken = token;
}
async function fetchWarroomMarks(assignmentIds) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('war_room_marks').select('*').in('assignment_id', assignmentIds);
  if (error) throw new Error(error.message);
  const map = new Map();
  (data || []).forEach(r => map.set(r.assignment_id, { acked: r.acked_count || 0, resolved: r.resolved_count || 0, resolution: r.resolution || '' }));
  return map;
}
async function saveWarroomMark(assignmentId, m) {
  const supabase = getSupabase();
  const { error } = await supabase.from('war_room_marks').upsert({
    assignment_id: assignmentId, acked_count: m.acked, resolved_count: m.resolved, resolution: m.resolution || null, updated_at: new Date().toISOString()
  }, { onConflict: 'assignment_id' });
  if (error) throw new Error(error.message);
}

// 記錄「剛剛做過一次手動備份」，只用來在首頁顯示「超過7天沒備份」提醒，
// 不影響備份內容本身；失敗就靜默忽略（備份這個動作本身已經完成，記錄時間
// 失敗不該讓使用者以為備份失敗）。
async function recordBackupDone() {
  try {
    const supabase = getSupabase();
    const now = new Date().toISOString();
    const { error } = await supabase.from('settings').update({ last_backup_at: now }).eq('id', 1);
    if (error) { console.error('記錄備份時間失敗:', error.message); return; }
    state.data.settings.lastBackupAt = now;
  } catch (err) { console.error('記錄備份時間失敗:', err.message); }
}

// ---------- 完整備份 ----------
// 直接讀資料庫每張表的「原始資料列」（不是畫面上載入的 14 天視窗），分頁抓完整張表。
// 不含：夥伴證件／簽名／照片檔（檔案在 Storage，照片本來就只留 30 天）、推播訂閱、登入嘗試紀錄。
// settings 的推播私鑰（vapid_private）不放進備份（遺失會自動重建）。
const BACKUP_TABLES = [
  ['settings', 'id'], ['drivers', 'id'], ['channels', 'id'], ['origins', 'id'], ['drop_points', 'id'],
  ['routes', 'id'], ['route_versions', 'id'], ['route_version_points', 'id'],
  ['assignments', 'id'], ['assignment_drop_points', 'id'], ['assignment_drop_point_media', 'id'],
  ['adjustments', 'id'], ['billing_adjustments', 'id'], ['statements', 'id'], ['trip_pay_adjustments', 'id'],
  ['fuel_claims', 'id'], ['announcements', 'id'], ['announcement_recipients', ['announcement_id', 'driver_id']], ['notifications', 'id'],
  ['stop_delegations', 'id'], ['settle_skips', ['driver_id', 'statement_month']], ['schedule_rollovers', 'week_start'], ['war_room_marks', 'assignment_id'],
  ['catalog_meta', 'id'], ['audit_log', 'id']
];
async function fetchAllRowsRaw(table, orderCol) {
  const supabase = getSupabase();
  const PAGE = 1000, rows = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase.from(table).select('*');
    [].concat(orderCol || []).forEach(c => { q = q.order(c, { ascending: true }); });
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}
// 回傳 { json, counts, errors }；onProgress(done, total, tableName)
async function buildFullBackup(onProgress) {
  const out = { meta: { app: '碳金Hub', kind: 'full-backup', createdAt: new Date().toISOString(), version: 1 }, tables: {} };
  const counts = {}, errors = [];
  for (let i = 0; i < BACKUP_TABLES.length; i++) {
    const [table, orderCol] = BACKUP_TABLES[i];
    if (onProgress) onProgress(i, BACKUP_TABLES.length, table);
    try {
      let rows = await fetchAllRowsRaw(table, orderCol);
      if (table === 'settings') rows = rows.map(r => { const c = Object.assign({}, r); delete c.vapid_private; return c; });
      out.tables[table] = rows; counts[table] = rows.length;
    } catch (e) { errors.push(table + '：' + e.message); }
  }
  out.meta.counts = counts; out.meta.errors = errors;
  return { json: JSON.stringify(out), counts, errors };
}

// 「匯出全部備份」沿用 demo 的 JSON.stringify(state.data)，只是資料來源換成即時查詢結果；
// 「匯入覆蓋全系統」這個危險操作已依討論結果拿掉，不搬到正式版。

// 免費方案用量監控（系統設定頁面）：資料庫大小跟檔案儲存空間都能查到，
// 每月流量/Egress 沒有公開API可查（Supabase官方本身也只能在後台Usage
// 頁面手動看），這裡就不假裝能查到。任何一個查詢失敗都不影響其他資料，
// 個別回傳 null，畫面上顯示「無法取得」而不是整頁壞掉。
async function fetchUsageStats() {
  const supabase = getSupabase();
  const [dbRes, storageRes] = await Promise.all([
    supabase.rpc('get_database_size'),
    supabase.rpc('get_storage_usage')
  ]);
  const dbSizeBytes = dbRes.error ? null : dbRes.data;
  if (dbRes.error) console.error('取得資料庫大小失敗', dbRes.error.message);
  const storageBuckets = storageRes.error ? null : (storageRes.data || []);
  if (storageRes.error) console.error('取得檔案儲存用量失敗', storageRes.error.message);
  const storageTotalBytes = storageBuckets ? storageBuckets.reduce((s, b) => s + Number(b.total_bytes || 0), 0) : null;
  return { dbSizeBytes, storageBuckets, storageTotalBytes };
}

// ---------------- 夥伴加油申報（夥伴填、主控確認後轉成代墊款） ----------------

function normalizeInvoiceNo(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function validateFuelClaimInput(input, excludeId) {
  const date = String(input.date || '');
  const category = input.category || 'fuel';
  if (!CLAIM_CATEGORY_LABEL[category]) throw new Error('請選擇申報類別');
  const label = CLAIM_CATEGORY_LABEL[category];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`請選擇${label}日期`);
  if (date > todayStr()) throw new Error(`${label}日期不能是未來的日期`);
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('請輸入正確的金額');
  const invoiceNo = normalizeInvoiceNo(input.invoiceNo);
  if (!/^[A-Z]{2}[0-9]{8}$/.test(invoiceNo)) throw new Error('發票號碼格式不正確，應為2碼英文＋8碼數字（例如 AB12345678）');
  const covered = findCoveringStatement(input.driverId, date);
  if (covered) {
    throw new Error(`${date} 已經被勞報單（${statementLabel(covered)}）涵蓋，無法再申報這段期間的代墊費用，請聯絡主控。`);
  }
  if ((state.data.fuelClaims || []).some(c => c.invoiceNo === invoiceNo && c.id !== excludeId)) {
    throw new Error('這張發票號碼已經申報過了');
  }
  const note = String(input.note || '').trim();
  if (note.length > 60) throw new Error('備註請控制在60字以內');
  return { date, amount, invoiceNo, category, note: note || null };
}

async function createFuelClaim(input) {
  const v = validateFuelClaimInput(input);
  const supabase = getSupabase();
  const { data, error } = await supabase.from('fuel_claims').insert({
    driver_id: input.driverId, fuel_date: v.date, amount: v.amount, invoice_no: v.invoiceNo, category: v.category, note: v.note
  }).select().single();
  if (error) throw new Error(error.code === '23505' ? '這張發票號碼已經申報過了' : '送出申報失敗：' + error.message);
  const claim = mapFuelClaim(data);
  state.data.fuelClaims.unshift(claim);
  return claim;
}

async function updateFuelClaim(id, input) {
  const existing = state.data.fuelClaims.find(c => c.id === id);
  if (!existing || existing.status !== 'pending') throw new Error('這筆申報已經確認，無法修改');
  const v = validateFuelClaimInput({ ...input, driverId: existing.driverId }, id);
  const supabase = getSupabase();
  const { data, error } = await supabase.from('fuel_claims').update({
    fuel_date: v.date, amount: v.amount, invoice_no: v.invoiceNo, category: v.category, note: v.note
  }).eq('id', id).eq('status', 'pending').select().single();
  if (error) throw new Error(error.code === '23505' ? '這張發票號碼已經申報過了' : '修改申報失敗：' + error.message);
  Object.assign(existing, mapFuelClaim(data));
  return existing;
}

async function deleteFuelClaim(id) {
  const existing = state.data.fuelClaims.find(c => c.id === id);
  if (existing && existing.status !== 'pending') throw new Error('這筆申報已經確認，無法刪除');
  const supabase = getSupabase();
  const { error } = await supabase.from('fuel_claims').delete().eq('id', id).eq('status', 'pending');
  if (error) throw new Error('刪除申報失敗：' + error.message);
  state.data.fuelClaims = state.data.fuelClaims.filter(c => c.id !== id);
}

// 主控核對憑證後確認：轉成該加油日期所屬月份的代墊款（createAdjustment 會擋掉
// 已經月結凍結的月份），再把申報標記為已確認；第二步失敗就把剛建的代墊款刪回去，
// 避免兩邊不一致。
async function confirmFuelClaim(id) {
  const claim = state.data.fuelClaims.find(c => c.id === id);
  if (!claim || claim.status !== 'pending') throw new Error('這筆申報已經處理過了');
  const adj = await createAdjustment({
    driverId: claim.driverId, month: claim.date.slice(0, 7), date: claim.date, type: 'reimbursement',
    amount: claim.amount, note: `${CLAIM_CATEGORY_LABEL[claim.category] || '代墊'} ${claim.date} 發票${claim.invoiceNo}${claim.note ? ' ' + claim.note : ''}`
  });
  const supabase = getSupabase();
  const { error } = await supabase.from('fuel_claims').update({ status: 'confirmed', adjustment_id: adj.id }).eq('id', id);
  if (error) {
    await supabase.from('adjustments').delete().eq('id', adj.id);
    state.data.adjustments = state.data.adjustments.filter(a => a.id !== adj.id);
    throw new Error('確認申報失敗：' + error.message);
  }
  claim.status = 'confirmed';
  claim.adjustmentId = adj.id;
}

// 首頁背景刷新用：夥伴隨時可能新增申報，主控停在首頁時要能看到最新的待確認數量
// （fuel_claims 沒有訂閱 Realtime，資料量也很小，直接整張重抓）。
async function refreshFuelClaims() {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('fuel_claims').select('*').order('fuel_date', { ascending: false });
  if (error) throw new Error('重新整理加油申報失敗：' + error.message);
  state.data.fuelClaims = (data || []).map(mapFuelClaim);
}

// ---------- 夥伴請假/不可排班紀錄（2026-10-28，雙大腦架構骨架，語音助理還沒接上）----------
// 跟 drivers/channels 那種一次全部載入不一樣：請假紀錄會持續累積，沒必要每次開系統
// 都整包抓，改成「要查哪段期間才去資料庫查」，不放進 loadAllData() 的初始載入。
function mapDriverUnavailability(row) {
  return { id: row.id, driverId: row.driver_id, date: row.date, note: row.note || '', source: row.source, createdAt: row.created_at };
}
async function fetchDriverUnavailabilities(startDate, endDate) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('driver_unavailabilities').select('*').gte('date', startDate).lte('date', endDate).order('date');
  if (error) throw new Error('查詢請假紀錄失敗：' + error.message);
  return (data || []).map(mapDriverUnavailability);
}
// source：'manual'＝主控或夥伴手動填的；'voice'＝語音助理解析、夥伴在確認卡片點過確認的
// （2026-10-28定案：語音解析結果一定要經過這個函式呼叫前的二次確認，不能解析完直接呼叫）。
async function createDriverUnavailability(driverId, date, note, source) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('driver_unavailabilities').insert({
    driver_id: driverId, date, note: (note || '').trim() || null, source: source === 'voice' ? 'voice' : 'manual'
  }).select().single();
  if (error) throw new Error(error.code === '23505' ? '這天已經登記過不可排班了' : '登記失敗：' + error.message);
  return mapDriverUnavailability(data);
}
async function deleteDriverUnavailability(id) {
  const supabase = getSupabase();
  const { error } = await supabase.from('driver_unavailabilities').delete().eq('id', id);
  if (error) throw new Error('刪除失敗：' + error.message);
}

// 財務稽核的4條規則／排班衝突的比對邏輯，抽成純函式。財務稽核畫面、排班衝突
// 面板跟小碳的語音任務（voice.js的voiceToolAskCarbon）都呼叫這兩個函式，
// 確保「異常」永遠是同一套規則算出來的，不會有兩套邏輯兜不起來的風險
// （依賴index.html裡的routeName()/driverName()/effectiveByChannelForAssignment()，
// 跟本檔案開頭依賴ymd()/addDays()/todayStr()是同一種既有的跨檔案依賴方式）。
function computeReconciliationIssues(assignments, statements) {
  const completed = (assignments || []).filter(a => a.status === 'completed' && !a.isSupport && a.published !== false);
  const issues = [];
  completed.forEach(a => {
    if (tripPay(a) <= 0) issues.push({ kind: '已完成卻沒有報酬', text: `${a.date} ${routeName(a.routeId)}・${driverName(a.driverId)}` });
    const byCh = effectiveByChannelForAssignment(a) || {};
    const chTotal = Object.values(byCh).reduce((s, v) => s + (Number(v) || 0), 0);
    if (chTotal <= 0) issues.push({ kind: '已完成卻沒有跟任何通路請款', text: `${a.date} ${routeName(a.routeId)}（${(a.dropPoints || []).length}個店點）` });
  });
  (statements || []).filter(s => s.status !== 'awaiting_signature').forEach(s => {
    const expected = computePayrollDeductions(s.tripTotal + s.adjTotal, s.reimbursementAmount);
    if (expected.withholdTax !== s.withholdTax) issues.push({ kind: '勞報單起扣門檻判斷疑義', text: `${driverName(s.driverId)} ${s.month}勞報單：依目前金額反推應該${expected.withholdTax ? '要' : '不用'}扣稅，但單上記錄的是${s.withholdTax ? '有扣' : '沒扣'}，請人工複核（可能是調整項事後異動造成）` });
  });
  const today = todayStr();
  (statements || []).filter(s => s.status === 'awaiting_signature' && s.periodEnd && ymd(addDays(s.periodEnd, 14)) < today).forEach(s => {
    issues.push({ kind: '勞報單逾期未簽名（超過2週）', text: `${driverName(s.driverId)} ${s.month}勞報單（期間至${s.periodEnd}）` });
  });
  return issues;
}
function computeScheduleConflicts(unavailabilities, assignments) {
  const conflicts = [];
  (unavailabilities || []).forEach(u => {
    (assignments || []).forEach(a => {
      if (a.driverId === u.driverId && a.date === u.date && a.status !== 'cancelled' && !a.isSupport) {
        conflicts.push({ date: u.date, note: u.note, driverId: u.driverId, routeId: a.routeId, published: a.published });
      }
    });
  });
  conflicts.sort((x, y) => x.date.localeCompare(y.date));
  return conflicts;
}

// ---------------- 小碳特助任務收件箱（carbon_tasks，2026-10-30） ----------------
// 老闆透過小金語音或後台把任務交辦給小碳；小碳本身（api/carbon-task.js）不碰
// 資料庫，存檔／更新狀態都是呼叫端（voice.js／index.html）做的，見schema.sql PART 46。
function mapCarbonTask(row) {
  return {
    id: row.id, requestText: row.request_text, source: row.source, status: row.status,
    resultText: row.result_text || '', errorText: row.error_text || '',
    actionType: row.action_type || null, actionPayload: row.action_payload || null, executedAt: row.executed_at,
    adminStatus: row.admin_status, reviewedAt: row.reviewed_at, createdAt: row.created_at
  };
}
async function createCarbonTask(requestText, source) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('carbon_tasks').insert({
    request_text: requestText, source: source === 'ui' ? 'ui' : 'voice'
  }).select().single();
  if (error) throw new Error('建立小碳任務失敗：' + error.message);
  return mapCarbonTask(data);
}
// actionType/actionPayload：小碳如果草擬了一個「改內容」的動作（例如
// draft_announcement工具回傳的公告草稿），呼叫端（voice.js的voiceToolAskCarbon）
// 會先把草稿真的寫進對應的表（例如用createAnnouncement({...,active:false})建一筆
// 「已下架」狀態的公告），再呼叫這支函式存檔，actionPayload放實際建出來的那筆
// 記錄（例如{announcementId,...}），executed_at記錄小碳準備好草稿的時間——
// 跟rolloverNextWeekIfNeeded()自動建草稿班表同一套治理邏輯：草稿本身是隱藏、
// 無害的，老闆到對應的管理畫面親自按「上架/發布」才算數，小碳任務這裡只負責
// 列出來、提供「前往查看」的捷徑。
async function completeCarbonTask(id, resultText, actionType, actionPayload) {
  const supabase = getSupabase();
  const { error } = await supabase.from('carbon_tasks').update({
    status: 'completed', result_text: resultText,
    action_type: actionType || null, action_payload: actionPayload || null,
    executed_at: actionType ? new Date().toISOString() : null
  }).eq('id', id);
  if (error) throw new Error('更新小碳任務失敗：' + error.message);
}
async function failCarbonTask(id, errorText) {
  const supabase = getSupabase();
  const { error } = await supabase.from('carbon_tasks').update({ status: 'failed', error_text: errorText }).eq('id', id);
  if (error) throw new Error('更新小碳任務失敗：' + error.message);
}
async function reviewCarbonTask(id, adminStatus) {
  const supabase = getSupabase();
  const { error } = await supabase.from('carbon_tasks').update({ admin_status: adminStatus, reviewed_at: new Date().toISOString() }).eq('id', id);
  if (error) throw new Error('更新小碳任務失敗：' + error.message);
}
async function fetchCarbonTasks(limit) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('carbon_tasks').select('*').order('created_at', { ascending: false }).limit(limit || 50);
  if (error) throw new Error('查詢小碳任務失敗：' + error.message);
  return (data || []).map(mapCarbonTask);
}
// 小碳晨報（schema.sql PART 48）：伺服器排程（api/push.js runBriefingCron()）每天早上
// 自動產生一筆，這裡只讀、不寫。查不到當天的就回傳null（伺服器還沒跑、金鑰沒設定、
// 或今天沒有排程成功都算在內，呼叫端要自己處理「沒有晨報」這個情況，不當作錯誤）。
async function fetchTodayBriefing() {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('carbon_briefings').select('*').eq('briefing_date', todayStr()).maybeSingle();
  if (error) throw new Error('查詢小碳晨報失敗：' + error.message);
  return data ? { date: data.briefing_date, text: data.text, createdAt: data.created_at } : null;
}

// 「尚未月結確認」名單用：只抓指定月份已完成任務的精簡欄位（沒有店點），一樣分頁避開1000筆上限。
// 同一個月份在這個 session 只查一次（state._settleCache），首頁提醒與勞報單頁共用。
async function fetchCompletedTripsLite(monthStr) {
  const supabase = getSupabase();
  const PAGE = 1000;
  const trips = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('assignments')
      .select('driver_id, trip_date, fare, payroll_fare_snapshot, extra_pay')
      .eq('status', 'completed').gte('trip_date', monthStr + '-01').lte('trip_date', monthEndStr(monthStr))
      .order('id').range(from, from + PAGE - 1);
    if (error) throw new Error('讀取月結名單失敗：' + error.message);
    (data || []).forEach(r => trips.push({
      driverId: r.driver_id, date: r.trip_date, fare: Number(r.fare),
      payrollFareSnapshot: r.payroll_fare_snapshot != null ? Number(r.payroll_fare_snapshot) : null,
      extraPay: Number(r.extra_pay || 0)
    }));
    if (!data || data.length < PAGE) break;
  }
  return trips;
}
async function getSettleTrips(monthStr, force) {
  if (force || !state._settleCache || state._settleCache.month !== monthStr) {
    state._settleCache = { month: monthStr, trips: await fetchCompletedTripsLite(monthStr) };
  }
  return state._settleCache.trips;
}

// 「無需月結」標記：某位夥伴某個月不需要月結（不影響任何金額），從尚未月結名單與首頁提醒消失，可恢復。
async function ensureSettleSkips() {
  if (state._settleSkips) return state._settleSkips;
  const supabase = getSupabase();
  const { data, error } = await supabase.from('settle_skips').select('driver_id, statement_month');
  if (error) throw new Error('讀取無需月結標記失敗：' + error.message);
  state._settleSkips = new Set((data || []).map(r => `${r.driver_id}|${r.statement_month.slice(0, 7)}`));
  return state._settleSkips;
}
function settleSkipped(driverId, monthStr) {
  return !!(state._settleSkips && state._settleSkips.has(`${driverId}|${monthStr}`));
}
async function addSettleSkip(driverId, monthStr) {
  const supabase = getSupabase();
  const { error } = await supabase.from('settle_skips').insert({ driver_id: driverId, statement_month: `${monthStr}-01` });
  if (error) throw new Error('標記無需月結失敗：' + error.message);
  (await ensureSettleSkips()).add(`${driverId}|${monthStr}`);
}
async function removeSettleSkip(driverId, monthStr) {
  const supabase = getSupabase();
  const { error } = await supabase.from('settle_skips').delete().eq('driver_id', driverId).eq('statement_month', `${monthStr}-01`);
  if (error) throw new Error('恢復失敗：' + error.message);
  (await ensureSettleSkips()).delete(`${driverId}|${monthStr}`);
}

// 某個月份「還沒被月結／區間勞報單涵蓋、也沒標無需月結」的夥伴與趟數、報酬總額（精簡趟資料＋已載入的調整項）。
// 2026-11-11：加上代墊/所得額（扣稅門檻基礎）跟clean旗標，給批次月結確認用——clean=true表示這個月
// 完全沒有任何已開出的勞報單涵蓋到，才能安全地用「整個月」當期間一鍵開單（開單前會做overlap檢查，
// 這裡clean只是先篩選，實際安全性還是靠confirmPeriodStatement()自己的檢查把關，雙重保險）。
function unsettledRows(monthStr, liteTrips) {
  return state.data.drivers.map(d => {
    if (settleSkipped(d.id, monthStr)) return null;
    const allTripsThisMonth = liteTrips.filter(t => t.driverId === d.id);
    const trips = allTripsThisMonth.filter(t => !findCoveringStatement(d.id, t.date));
    if (!trips.length) return null;
    const tripTotal = trips.reduce((sum, t) => sum + tripPay(t), 0);
    const adjustments = state.data.adjustments.filter(a => a.driverId === d.id && a.month === monthStr && !findCoveringStatement(d.id, adjustmentEffectiveDate(a)));
    const { net } = statementNetFromAdjustments(tripTotal, adjustments);
    const reimbursement = adjustments.filter(a => a.type === 'reimbursement').reduce((s, a) => s + Math.abs(Number(a.amount) || 0), 0);
    const taxable = Math.max(0, net - reimbursement);
    return { d, trips: trips.length, net, reimbursement, taxable, clean: trips.length === allTripsThisMonth.length };
  }).filter(Boolean);
}
// 批次月結確認：把clean=true（這個月完全沒開過勞報單）、所得額在門檻以下的夥伴，整個月一次性
// 開立區間勞報單（期間＝該月1日～月底，給付日＝今天）。逐一呼叫confirmPeriodStatement()，單筆
// 失敗不中斷其他筆，回傳成功／失敗清單讓畫面顯示結果。
async function batchConfirmSettlements(monthStr, driverIds, monthAssignments) {
  const succeeded = [], failed = [];
  for (const driverId of driverIds) {
    try {
      const live = driverRange(driverId, monthStr + '-01', monthEndStr(monthStr), monthAssignments);
      await confirmPeriodStatement(driverId, monthStr + '-01', monthEndStr(monthStr), todayStr(), live);
      succeeded.push(driverId);
    } catch (err) {
      failed.push({ driverId, message: err.message });
    }
  }
  return { succeeded, failed };
}
// 夥伴報酬固定次月15號撥款（例如11月報酬12/15撥）：給定任一天，算出「這天如果拿去
// 預支，應該算在哪個月的帳上」——當月的錢要等到次月15號才撥，所以15號（含）以前，
// 上個月的錢都還沒撥，都算上個月；16號起上個月已經撥完，才換成當月。
// settleReminderMonth()／defaultSettleMonth()／createAdjustment() 的預支歸屬都共用這支，
// 只是餵進去的日期不同（前兩支固定餵今天，createAdjustment 餵調整項自己的日期）。
function monthByPayoutCutoff(dateStr) {
  const [y, m] = dateStr.slice(0, 7).split('-').map(Number);
  const prevMonth = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
  return Number(dateStr.slice(8, 10)) <= 15 ? prevMonth : dateStr.slice(0, 7);
}
// 提示只在每月 1～15 號顯示，且只看上個月；16 號起不論有沒有月結都不顯示。
function settleReminderMonth() {
  const today = todayStr();
  if (Number(today.slice(8, 10)) > 15) return null;
  return monthByPayoutCutoff(today);
}
// 報酬結算頁「結算月份」預設值：跟 settleReminderMonth() 用同一套15號切分，差別是
// 這支一定會回傳月份（不會是 null），給下拉選單當預設值用。
function defaultSettleMonth() {
  return monthByPayoutCutoff(todayStr());
}

// ---------------- 夥伴「已投保職業工會」證明圖檔（僅主控可上傳／查看） ----------------

// 私有 bucket driver-docs，只有 app_admin 有權限（見 schema.sql PART 12），路徑
// {driverId}/union-{時間}.jpg。回傳儲存路徑，由呼叫端寫進 drivers.union_proof_path。
async function uploadDriverUnionProof(driverId, dataUrl) {
  const { bytes, contentType } = dataUrlToBytesAndType(dataUrl);
  const path = `${driverId}/union-${Date.now()}.jpg`;
  const supabase = getSupabase();
  const { error } = await supabase.storage.from('driver-docs').upload(path, bytes, { contentType, upsert: false });
  if (error) throw new Error('上傳工會證明失敗：' + error.message);
  return path;
}

async function getDriverUnionProofUrl(path) {
  const supabase = getSupabase();
  const { data, error } = await supabase.storage.from('driver-docs').createSignedUrl(path, 300);
  if (error) throw new Error('讀取工會證明失敗：' + error.message);
  return data.signedUrl;
}

async function removeDriverUnionProofFile(path) {
  if (!path) return;
  const supabase = getSupabase();
  await supabase.storage.from('driver-docs').remove([path]);
}

// ---------------- 夥伴身分證正反面（夥伴自拍上傳，勞報單用途，2026-11） ----------------

// 跟工會證明同一個私有bucket driver-docs，但路徑固定 {driverId}/idcard.jpg（不是時間戳記
// 命名）——每次重拍用upsert直接覆蓋同一個檔案，不留舊版本歷史。夥伴只能動自己這個路徑
// （見schema.sql PART 52的driver_*_own_iddoc政策），主控維持PART 12已經設好的全權限。
// dataUrl是前端已經合成好、燒了「僅限信興行銷有限公司勞報使用」浮水印的正反面合併圖
// （見openIdCardCapture()），這裡只負責存檔，不處理圖片內容。
async function uploadDriverIdCard(driverId, dataUrl) {
  const { bytes, contentType } = dataUrlToBytesAndType(dataUrl);
  const path = `${driverId}/idcard.jpg`;
  const supabase = getSupabase();
  const { error } = await supabase.storage.from('driver-docs').upload(path, bytes, { contentType, upsert: true });
  if (error) throw new Error('上傳身分證照片失敗：' + error.message);
  return path;
}

async function getDriverIdCardUrl(path) {
  const supabase = getSupabase();
  const { data, error } = await supabase.storage.from('driver-docs').createSignedUrl(path, 300);
  if (error) throw new Error('讀取身分證照片失敗：' + error.message);
  return data.signedUrl;
}

// 跟upload分開呼叫：萬一upload成功但這步失敗，檔案至少已經在bucket裡，夥伴下次重拍
// 會直接覆蓋，不會卡在「上傳了卻完全沒紀錄」的中間狀態。更新完同步寫回
// state.data.drivers，跟updateDriverProfile()一樣的收尾方式，呼叫端只要renderContent()
// 就能看到最新狀態（不用自己手動改state）。
async function setDriverIdCardPath(driverId, path) {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('drivers').update({ id_card_path: path }).eq('id', driverId).select().single();
  if (error) throw new Error('儲存身分證照片狀態失敗：' + error.message);
  const idx = state.data.drivers.findIndex(d => d.id === driverId);
  if (idx >= 0) state.data.drivers[idx] = mapDriver(data);
}

// 主控每次「查看／下載」某位夥伴的身分證照片都留一筆紀錄（誰、何時，見schema.sql
// PART 52的id_card_views）——PART 35的audit_log只記資料表「寫入」事件，身分證這種
// 高敏感個資額外需要「誰看過」的軌跡。寫入失敗不擋住查看本身，只在console留痕跡。
async function logIdCardView(driverId) {
  try {
    const supabase = getSupabase();
    await supabase.from('id_card_views').insert({ driver_id: driverId });
  } catch (e) { console.error('記錄身分證查看紀錄失敗', e); }
}
