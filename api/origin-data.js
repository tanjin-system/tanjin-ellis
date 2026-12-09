// 任務起點專屬查詢頁（origin.html）的資料來源。前端只帶著 token 呼叫這支 API，驗證與查詢都在這裡用
// service role 做；資料庫對 anon 角色完全鎖死（見 schema PART 36），所以即使有人直接打 Supabase 也拿不到資料，
// 一定要經過這支函式。只回傳「看行程」需要的欄位：車次名稱、班次、店點順序與名稱、通路名稱。
// 不含：夥伴費用、請款金額、各通路拆賬、里程、夥伴姓名電話——這些欄位這裡的 SQL 選取範圍本來就沒有取用，
// 不是前端藏起來而已。
// 回應帶 s-maxage 讓 Vercel 邊緣快取 30 秒：同一個起點被反覆打開，資料庫也最多每 30 秒被問一次。
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false }
});

function taipeiToday() { return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); }

// 車次代號(routes.seq)是文字（例如「第一車」「第十車」「第七車（星期一）」），不是數字，直接照
// 字串排序會變成「第一車」「第十車」排在「第二車」前面這種亂序（因為是逐字元比較，不是比大小）。
// 這裡把開頭的中文數字解析出來，照真正的車次順序排，解析不出數字的（理論上不該發生）排到最後。
const CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function seqNumber(seq) {
  const m = /^第([一二三四五六七八九十]+)車/.exec(seq || '');
  if (!m) return 9999;
  const s = m[1];
  if (CN_NUM[s] != null) return CN_NUM[s];
  if (s[0] === '十') return 10 + (CN_NUM[s[1]] || 0); // 十一~十九
  if (s[1] === '十') return (CN_NUM[s[0]] || 0) * 10 + (s[2] ? (CN_NUM[s[2]] || 0) : 0); // 二十、二十一...
  return 9999;
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method Not Allowed' });
  const token = String(req.query.token || '').trim();
  if (!token) return res.status(400).json({ error: '缺少存取權杖' });

  const { data: origin, error: oErr } = await supabase.from('origins').select('id, address, label').eq('access_token', token).maybeSingle();
  if (oErr) { console.error('origin-data lookup failed:', oErr.message); return res.status(500).json({ error: '伺服器錯誤，請稍後再試' }); }
  if (!origin) return res.status(404).json({ error: '連結無效或已停用，請向主控確認最新連結。' });

  const today = taipeiToday();
  try {
    const { data: routes, error: rErr } = await supabase.from('routes')
      .select('id, name, seq, shift, created_at, route_versions(id, start_date, end_date, route_version_points(sequence_no, drop_points(code, address, channels(name))))')
      .eq('origin_id', origin.id).eq('status', 'active').order('shift').order('created_at');
    if (rErr) throw new Error(rErr.message);
    // 資料庫查出來的順序只是暫時的（依shift／建立時間），這裡才是真正決定畫面顯示順序的地方：
    // 同一班次內，照車次代號的實際數字排，不是照建立先後。
    (routes || []).sort((a, b) => (a.shift || '').localeCompare(b.shift || '') || seqNumber(a.seq) - seqNumber(b.seq) || (a.seq || '').localeCompare(b.seq || ''));

    const stopsOf = (version) => version ? (version.route_version_points || [])
      .slice().sort((a, b) => a.sequence_no - b.sequence_no)
      .map(p => ({ store: (p.drop_points && (p.drop_points.code || p.drop_points.address)) || '', channel: (p.drop_points && p.drop_points.channels && p.drop_points.channels.name) || '' }))
      : [];

    // 2026-12-08：原本只挑「start_date 最新的一版」，但出發點通常是前一天就把隔天的事準備好，
    // 如果主控一次排好「12/9單日異動、12/10又轉回來」這種夾在中間的版本，「挑最新」會從頭到尾
    // 都顯示12/10那版，12/9當天打開查詢頁也看不到異動——整個單日異動對出發點來說是隱形的。
    // 改成把「今天以後還有效」的版本全部回傳（含還沒開始生效的），讓前端自己照日期組合、讓
    // 使用者挑日期查看，並且能提醒哪一天跟其他天不一樣，不再靠後端幫忙猜「該顯示哪一版」。
    const items = (routes || []).map(r => {
      const versions = (r.route_versions || [])
        .filter(v => v.end_date == null || v.end_date >= today)
        .slice().sort((a, b) => a.start_date.localeCompare(b.start_date))
        .map(v => ({ start: v.start_date, end: v.end_date, stops: stopsOf(v) }));
      return { id: r.id, name: r.name, shift: r.shift, versions };
    }).filter(r => r.versions.some(v => v.stops.length));

    res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=15');
    // originId／每個車次的 id 都只是內部的 UUID，沒有金額或個資意義，前端用來做「本機資料存取 key」
    // 跟「行程有沒有被主控調整過」的比對，不會因為 token 重新產生而跟著變。
    return res.status(200).json({ originId: origin.id, originLabel: origin.label || origin.address, originAddress: origin.address, today, routes: items });
  } catch (e) {
    console.error('origin-data query failed:', e.message);
    return res.status(500).json({ error: '伺服器錯誤，請稍後再試' });
  }
};
