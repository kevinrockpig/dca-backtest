// 計算的測試：在 repo 根目錄執行 node --test（不需要安裝任何套件）
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  DCA_DEFAULTS,
  REFERENCE_WEIGHTS,
  catchupMonths,
  futureRows,
  gkSimulation,
  grow,
  monthlyPlan,
  myBacktest,
  normalizeSettings,
  usdOrders,
  weightsTotal,
} from '../dca.js'

// 與 vitest 相同寫法的小工具（toBeCloseTo 預設比到小數 2 位）
const expect = (a) => ({
  toBe: (b) => assert.equal(a, b),
  toEqual: (b) => assert.deepEqual(a, b),
  toBeCloseTo: (b, digits = 2) => assert.ok(Math.abs(a - b) < 10 ** -digits / 2, `${a} 不接近 ${b}`),
  toBeGreaterThan: (b) => assert.ok(a > b, `${a} 應大於 ${b}`),
  toBeLessThan: (b) => assert.ok(a < b, `${a} 應小於 ${b}`),
  toBeNull: () => assert.equal(a, null),
  toHaveLength: (n) => assert.equal(a.length, n),
  toMatchObject: (o) => Object.entries(o).forEach(([k, v]) => assert.deepEqual(a[k], v)),
})

const settings = (over = {}) => normalizeSettings({ ...DCA_DEFAULTS, ...over })

describe('normalizeSettings', () => {
  it('缺的用預設、鎖定時一律是參考組合', () => {
    const s = normalizeSettings({ monthly: '30000', locked: true, w0050: 90, scenario: 'x' })
    expect(s.monthly).toBe(30000)
    expect(s.w0050).toBe(REFERENCE_WEIGHTS.w0050)
    expect(s.scenario).toBe('conservative')
  })

  it('解除鎖定才用自己的比例；負數與非數字不採用', () => {
    const s = normalizeSettings({ locked: false, w0050: 60, wVOO: 20, wVT: 0, wQQQM: 20, hold0050: -5, years: 'abc' })
    expect([s.w0050, s.wVOO, s.wQQQM]).toEqual([60, 20, 20])
    expect(weightsTotal(s)).toBe(100)
    expect(s.hold0050).toBe(0)
    expect(s.years).toBe(DCA_DEFAULTS.years)
  })
})

describe('monthlyPlan', () => {
  it('0050 占比高於目標時是補齊期：0050 只放目標的一半，其餘依 3:2 放 VOO、QQQM', () => {
    const p = monthlyPlan(settings({ monthly: 25000, hold0050: 636000, holdUS: 25000 }))
    expect(p.catching).toBe(true)
    expect([p.m0050, p.mVOO, p.mQQQM, p.mVT]).toEqual([6300, 11300, 7500, 0])
    expect(p.usShare).toBeCloseTo(25000 / 661000)
    expect(p.usTarget).toBeCloseTo(0.5)
  })

  it('還沒有持股或已達目標時照目標比例', () => {
    const p = monthlyPlan(settings({ monthly: 20000 }))
    expect(p.catching).toBe(false)
    expect([p.m0050, p.mVOO, p.mQQQM]).toEqual([10000, 6000, 4000])
  })
})

describe('myBacktest', () => {
  const grid = [
    { key: '5/3/0/2|10', value_wan: 913.5, irr: 0.2119, max_drawdown: -0.2658, worst_paper_loss: -0.0632 },
    { key: '5/3/0/2|5', value_wan: 293.1, irr: 0.274, max_drawdown: -0.24, worst_paper_loss: -0.15 },
    { key: '6/2/0/2|10', value_wan: 950, irr: 0.22, max_drawdown: -0.27, worst_paper_loss: -0.07 },
  ]
  const invested = { 5: 150, 10: 300 }

  it('取出你的比例那一組，金額依每月投入換算', () => {
    const rows = myBacktest(grid, invested, settings({ monthly: 50000 }))
    expect(rows.map((r) => r.years)).toEqual([5, 10])
    expect(rows[1]).toMatchObject({ invested_wan: 600, value_wan: 1827, irr: 0.2119 })
  })

  it('合計不是 100% 時沒有結果', () => {
    expect(myBacktest(grid, invested, settings({ locked: false, w0050: 60, wVOO: 30, wQQQM: 20 }))).toEqual([])
  })
})

describe('試算', () => {
  it('grow：沒有報酬時就是本金加投入', () => {
    expect(grow(100, 10, 0, 12)).toBe(220)
    expect(grow(0, 1000, 0.07, 12)).toBeGreaterThan(12000)
  })

  it('補齊與遺產稅門檻：已有持股時要幾個月，沒有美股目標時不適用', () => {
    const { parity, estate } = catchupMonths(settings({ monthly: 25000, hold0050: 636000, holdUS: 25000 }))
    expect(parity).toBeGreaterThan(48)
    expect(parity).toBeLessThan(60)
    expect(estate).toBeGreaterThan(parity)
    expect(catchupMonths(settings({ locked: false, w0050: 100, wVOO: 0, wQQQM: 0 }))).toEqual({ parity: -1, estate: -1 })
    expect(catchupMonths(settings()).parity).toBe(0)
  })

  it('未來情境：至少 20 年、樂觀 > 中性 > 保守 > 本金', () => {
    const rows = futureRows(settings({ years: 10 }))
    expect(rows).toHaveLength(21)
    const last = rows.at(-1)
    expect(last.optimistic).toBeGreaterThan(last.base)
    expect(last.base).toBeGreaterThan(last.conservative)
    expect(last.conservative).toBeGreaterThan(last.invested_wan)
  })
})

describe('gkSimulation', () => {
  const s = settings({ monthly: 25000, hold0050: 636000, holdUS: 25000, years: 25, spend: 30, inflation: 2 })

  it('第一年大跌後，第二年提領率碰到上限而少領 10%', () => {
    const r = gkSimulation(s)
    expect(r.iwr).toBeCloseTo(0.034, 3)
    expect(r.rows[1].gk).toBeCloseTo(r.rows[0].gk * 0.9, 6) // 負報酬的下一年不調漲，再少領 10%
    expect(r.rows[1].fixed).toBeCloseTo(r.rows[0].fixed * 1.02, 6)
    expect(r.gkLeft).toBeGreaterThan(r.fixedLeft)
    expect(r.reservoir).toBeCloseTo(r.w0 * 3, 6)
  })

  it('報酬一直很好時多領（下限）', () => {
    const r = gkSimulation(s, Array(30).fill(0.12))
    expect(r.rows.some((x, i) => i > 0 && x.gk > r.rows[i - 1].gk * 1.05)).toBe(true)
    expect(r.fixedDepletedYear).toBeNull()
  })
})

describe('美股填美元', () => {
  it('幣別與匯率不合理時用預設', () => {
    const s = normalizeSettings({ currency: 'JPY', fx: 3 })
    expect(s.currency).toBe('TWD')
    expect(s.fx).toBe(DCA_DEFAULTS.fx)
    expect(normalizeSettings({ currency: 'USD', fx: 32.5 }).fx).toBe(32.5)
  })

  it('每檔四捨五入到 10 美元，列出約當台幣、105% 圈存與合計差額', () => {
    const s = settings({ monthly: 25000, hold0050: 636000, holdUS: 25000, currency: 'USD', fx: 32 })
    const o = usdOrders(monthlyPlan(s), s)
    // VOO 11,300 元 ÷ 32 = 353 美元 → 350；QQQM 7,500 元 ÷ 32 = 234 美元 → 230
    expect(o.rows.map((r) => [r.name, r.usd, r.twd, r.hold])).toEqual([
      ['VOO', 350, 11200, 11760],
      ['QQQM', 230, 7360, 7728],
    ])
    expect(o.total).toBe(6300 + 11200 + 7360)
    expect(o.diff).toBe(o.total - 25000)
  })

  it('金額很小時至少 10 美元', () => {
    const s = settings({ monthly: 1000, locked: false, w0050: 90, wVOO: 10, wQQQM: 0, currency: 'USD', fx: 33 })
    expect(usdOrders(monthlyPlan(s), s).rows).toEqual([{ key: 'wVOO', name: 'VOO', usd: 10, twd: 330, hold: 347 }])
  })

  it('遺產稅門檻依匯率換算', () => {
    const base = { monthly: 25000, hold0050: 636000, holdUS: 25000 }
    expect(catchupMonths(settings({ ...base, fx: 30 })).estate).toBeLessThan(catchupMonths(settings({ ...base, fx: 36 })).estate)
  })
})
