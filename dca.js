// 計算：設定（存在瀏覽器）、本月各檔扣多少、補齊期、你的組合的回測、未來情境與 GK 退休提領。
// 回測結果在 data/dca.json，由股票追蹤系統的 python -m research.dca build 產生（每月 2.5 萬為基準，其他金額等比例換算）；
// 未來情境、補齊時間與退休提領用固定報酬的假設，不是預測。測試：node --test

export const DCA_ASSETS = [
  { key: 'w0050', name: '0050', amount: 'm0050' },
  { key: 'wVOO', name: 'VOO', amount: 'mVOO' },
  { key: 'wVT', name: 'VT', amount: 'mVT' },
  { key: 'wQQQM', name: 'QQQM', amount: 'mQQQM' },
]
export const WEIGHT_KEYS = DCA_ASSETS.map((a) => a.key)
// 回測參考組合：0050、VOO、VT、QQQM 每 10% 一格的 286 種組合中，四個期間排名穩定、又不把科技股押得更重的一組（說明見 README.md）
export const REFERENCE_WEIGHTS = { w0050: 50, wVOO: 30, wVT: 0, wQQQM: 20 }
export const REFERENCE_NAME = '參考組合 50/30/20'

// 試算的假設：情境年報酬、退休後的壓力情境（股債約 6:4 的整體報酬）、匯率與美國遺產稅免稅額（非美國人）
export const SCENARIOS = [
  { key: 'conservative', label: '保守', rate: 0.04 },
  { key: 'base', label: '中性', rate: 0.07 },
  { key: 'optimistic', label: '樂觀', rate: 0.1 },
]
export const STRESS_RETURNS = [-0.25, 0.15, 0.08, ...Array(27).fill(0.05)]
export const USD_TWD = 33
export const ESTATE_LIMIT_USD = 60000
export const RESERVOIR_YEARS = 3
// 複委託定期定額（例如豐存美股）的金額以美元輸入：最低 10 美元、每 10 美元一級；台幣交割先圈存「美元金額 × 匯率 × 105%」，多的退回
export const US_STEP = 10
export const TWD_HOLD = 1.05
// GK（Guyton-Klinger）：提領率超過起始的 1.2 倍少領 10%（最後 15 年不適用）、低於 0.8 倍多領 10%
export const GK = { upper: 1.2, lower: 0.8, cut: 0.1, raise: 0.1, noCutLastYears: 15 }

export const DCA_DEFAULTS = {
  monthly: 10000,
  locked: true,
  ...REFERENCE_WEIGHTS,
  hold0050: 0,
  holdUS: 0,
  years: 25,
  spend: 30, // 萬元／年，今天的幣值
  inflation: 2, // %
  scenario: 'conservative',
  currency: 'TWD', // 美股金額怎麼顯示：TWD 台幣、USD 美元
  fx: USD_TWD, // 台幣／1 美元
}

const STORAGE_KEY = 'dca-settings-v1'
const rateOf = (key) => (SCENARIOS.find((s) => s.key === key) ?? SCENARIOS[0]).rate

// 存下的設定（缺的用預設）；鎖定時比例一律是參考組合
export function normalizeSettings(saved) {
  const s = { ...DCA_DEFAULTS }
  const source = saved && typeof saved === 'object' ? saved : {}
  Object.keys(DCA_DEFAULTS).forEach((k) => {
    const v = source[k]
    if (v === undefined || v === null || v === '') return
    if (typeof DCA_DEFAULTS[k] === 'number') {
      const n = Number(v)
      if (Number.isFinite(n) && n >= 0) s[k] = n
    } else if (typeof DCA_DEFAULTS[k] === 'boolean') s[k] = v !== false
    else s[k] = String(v)
  })
  if (!SCENARIOS.some((x) => x.key === s.scenario)) s.scenario = DCA_DEFAULTS.scenario
  if (!['TWD', 'USD'].includes(s.currency)) s.currency = DCA_DEFAULTS.currency
  if (s.fx < 10 || s.fx > 100) s.fx = DCA_DEFAULTS.fx
  if (s.locked) Object.assign(s, REFERENCE_WEIGHTS)
  return s
}

export function loadSettings() {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(STORAGE_KEY)))
  } catch {
    return normalizeSettings(null)
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeSettings(settings)))
    return true
  } catch {
    return false // 瀏覽器停用儲存空間：這次瀏覽仍可使用，只是不會記住
  }
}

export const weightsTotal = (s) => WEIGHT_KEYS.reduce((sum, k) => sum + s[k], 0)

// 這個月怎麼扣：0050 占比高於目標時是補齊期，0050 只放目標的一半，其餘依比例放美股（不用賣出）
export function monthlyPlan(s) {
  const core = s.hold0050 + s.holdUS
  const share0050 = core > 0 ? s.hold0050 / core : 0
  const target0050 = s.w0050 / 100
  const usWeights = s.wVOO + s.wVT + s.wQQQM
  const catching = usWeights > 0 && core > 0 && share0050 > target0050 + 0.005
  const now0050 = catching ? target0050 / 2 : target0050
  const part = (w) => (usWeights > 0 ? ((1 - now0050) * w) / usWeights : 0)
  const round = (v) => Math.round((s.monthly * v) / 100) * 100
  return {
    catching,
    m0050: round(now0050),
    mVOO: round(part(s.wVOO)),
    mVT: round(part(s.wVT)),
    mQQQM: round(part(s.wQQQM)),
    usShare: core > 0 ? 1 - share0050 : 0,
    usTarget: 1 - target0050,
  }
}

// 美股換成美元下單：每檔四捨五入到 10 美元（有扣款就至少 10 美元），並列出約當台幣與台幣交割的圈存金額
export function usdOrders(plan, s) {
  const rows = DCA_ASSETS.filter((a) => a.key !== 'w0050' && plan[a.amount] > 0).map((a) => {
    const usd = Math.max(US_STEP, Math.round(plan[a.amount] / s.fx / US_STEP) * US_STEP)
    return { key: a.key, name: a.name, usd, twd: Math.round(usd * s.fx), hold: Math.round(usd * s.fx * TWD_HOLD) }
  })
  const total = plan.m0050 + rows.reduce((sum, r) => sum + r.twd, 0)
  return { rows, total, diff: total - s.monthly }
}

export const gridKey = (s) => WEIGHT_KEYS.map((k) => Math.round(s[k] / 10)).join('/')

// 你的組合的回測：從網格取出那一組，金額依每月投入等比例換算（年化、回落不受金額影響）
export function myBacktest(grid, investedWan, s, base = 25000) {
  if (weightsTotal(s) !== 100) return []
  const prefix = gridKey(s) + '|'
  const scale = s.monthly / base
  return grid
    .filter((r) => r.key.startsWith(prefix))
    .map((r) => {
      const years = Number(r.key.slice(prefix.length))
      return {
        years,
        invested_wan: Math.round(investedWan[years] * scale * 10) / 10,
        value_wan: Math.round(r.value_wan * scale * 10) / 10,
        irr: r.irr,
        max_drawdown: r.max_drawdown,
        worst_paper_loss: r.worst_paper_loss,
      }
    })
    .sort((a, b) => a.years - b.years)
}

// 每月月初投入 monthly、年報酬 rate，months 個月後的市值
export function grow(start, monthly, rate, months) {
  const g = (1 + rate) ** (1 / 12) - 1
  const annuity = g ? (monthly * ((1 + g) ** months - 1)) / g : monthly * months
  return start * (1 + g) ** months + annuity
}

// 補齊與遺產稅門檻的時間（月）：各檔照中性報酬成長；null 為 40 年內不會、0 為已經達到
export function catchupMonths(s) {
  const g = (1 + rateOf('base')) ** (1 / 12) - 1
  const limit = s.fx * ESTATE_LIMIT_USD
  const target0050 = s.w0050 / 100
  const usWeights = s.wVOO + s.wVT + s.wQQQM
  let a = s.hold0050
  let u = s.holdUS
  const reached = () => a + u === 0 || a / (a + u) <= target0050 + 0.005
  let parity = usWeights === 0 ? -1 : reached() ? 0 : null
  let estate = usWeights === 0 ? -1 : u >= limit ? 0 : null
  for (let m = 1; m <= 480 && (parity === null || estate === null); m++) {
    const now0050 = parity === null ? target0050 / 2 : target0050
    a = a * (1 + g) + s.monthly * now0050
    u = u * (1 + g) + s.monthly * (1 - now0050)
    if (parity === null && reached()) parity = m
    if (estate === null && u >= limit) estate = m
  }
  return { parity, estate }
}

// 未來情境：現有持股加上每月投入，三種年報酬（萬元，名目值）；至少 20 年、最多 40 年
export function futureRows(s) {
  const start = s.hold0050 + s.holdUS
  const n = Math.max(20, Math.min(40, Math.round(s.years)))
  const rows = []
  for (let year = 0; year <= n; year++) {
    const row = { year, invested_wan: Math.round((start + s.monthly * 12 * year) / 1000) / 10 }
    SCENARIOS.forEach((sc) => {
      row[sc.key] = Math.round(grow(start, s.monthly, sc.rate, 12 * year) / 1000) / 10
    })
    rows.push(row)
  }
  return rows
}

// GK 退休提領：退休時資產（你選的情境）在壓力情境下 30 年，GK 規則與每年照通膨固定提領的比較
export function gkSimulation(s, returns = STRESS_RETURNS) {
  const inf = s.inflation / 100
  const years = Math.max(1, Math.min(40, Math.round(s.years)))
  const p0 = grow(s.hold0050 + s.holdUS, s.monthly, rateOf(s.scenario), 12 * years)
  const w0 = s.spend * 10000 * (1 + inf) ** years
  const iwr = p0 > 0 ? w0 / p0 : Infinity
  const rows = []
  let p = p0
  let w = w0
  let pf = p0
  let prev = null
  returns.forEach((r, i) => {
    const t = i + 1
    if (t > 1) {
      if (prev >= 0) w *= 1 + inf // 負報酬的下一年不調漲
      const cwr = p > 0 ? w / p : Infinity
      if (cwr > iwr * GK.upper && returns.length - t + 1 > GK.noCutLastYears) w *= 1 - GK.cut
      else if (cwr < iwr * GK.lower) w *= 1 + GK.raise
    }
    const take = Math.min(w, Math.max(p, 0))
    p = Math.max(0, (p - take) * (1 + r))
    const wf = w0 * (1 + inf) ** (t - 1)
    const takeFixed = Math.min(wf, Math.max(pf, 0))
    pf = Math.max(0, (pf - takeFixed) * (1 + r))
    rows.push({ year: t, gk: take / 10000, fixed: takeFixed / 10000, gkLeft: p / 10000, fixedLeft: pf / 10000 })
    prev = r
  })
  const depleted = rows.find((x) => x.fixedLeft <= 0)
  return {
    rows,
    p0: p0 / 10000,
    w0: w0 / 10000,
    iwr,
    upper: iwr * GK.upper,
    lower: iwr * GK.lower,
    reservoir: (w0 * RESERVOIR_YEARS) / 10000,
    gkMin: Math.min(...rows.map((x) => x.gk)),
    gkLeft: rows.at(-1)?.gkLeft ?? 0,
    fixedLeft: rows.at(-1)?.fixedLeft ?? 0,
    fixedDepletedYear: depleted ? depleted.year : null,
  }
}
