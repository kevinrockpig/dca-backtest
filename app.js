// 頁面：讀設定（瀏覽器）→ 計算（dca.js）→ 填數字、畫圖（D3）。資料在 data/dca.json
import {
  DCA_ASSETS,
  REFERENCE_NAME,
  REFERENCE_WEIGHTS,
  WEIGHT_KEYS,
  catchupMonths,
  futureRows,
  gkSimulation,
  loadSettings,
  monthlyPlan,
  myBacktest,
  normalizeSettings,
  saveSettings,
  usdOrders,
  weightsTotal,
} from './dca.js'

const d3 = window.d3
const YEARS = [5, 10, 15, 20]
const COLORS = ['var(--accent)', 'var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)']
const $ = (sel) => document.querySelector(sel)
const $$ = (sel) => [...document.querySelectorAll(sel)]

// ---------- 格式 ----------
const num = (v, digits = 0) =>
  v == null || !Number.isFinite(v) ? '—' : v.toLocaleString('zh-TW', { maximumFractionDigits: digits, minimumFractionDigits: digits })
const wan = (v, digits = 0) => (v == null || !Number.isFinite(v) ? '—' : `${num(v, digits)} 萬`)
const pct = (v, digits = 1) => (v == null || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(digits).replace('-', '−')}%`)
const FMT = { wan, pct, pct0: (v) => pct(v, 0), text: (v) => (v == null ? '—' : String(v)) }
const monthsText = (m) => (m === -1 ? '不適用' : m === 0 ? '已達到' : m == null ? '40 年內不會' : `約 ${(m / 12).toFixed(1)} 年`)
const setText = (sel, text) => {
  const el = $(sel)
  if (el) el.textContent = text
}

// ---------- 狀態 ----------
let data = null
const state = loadSettings()
let riskYears = 10
let lastFx = state.fx // 上一個有效的匯率：美元模式改匯率時，美股持有的美元金額不變
let saveTimer = null

function save() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    const ok = saveSettings(state)
    $$('[data-save]').forEach((el) => (el.hidden = el.dataset.save !== (ok ? 'saved' : 'failed')))
  }, 400)
}

// ---------- 輸入欄 ----------
// 美股市值另外處理：美元模式時欄位填美元，存下的仍是台幣
const NUMBER_FIELDS = { monthly: '#in-monthly', hold0050: '#in-hold0050', years: '#in-years', spend: '#in-spend', inflation: '#in-inflation' }
const usd = () => normalizeSettings(state).currency === 'USD'

function fillInputs() {
  const s = normalizeSettings(state)
  Object.entries(NUMBER_FIELDS).forEach(([k, sel]) => {
    if (document.activeElement !== $(sel)) $(sel).value = s[k]
  })
  $('#in-monthly-range').value = Math.max(5000, Math.min(50000, s.monthly))
  const inUS = s.currency === 'USD'
  if (document.activeElement !== $('#in-holdUS')) $('#in-holdUS').value = inUS ? Math.round(s.holdUS / s.fx) : s.holdUS
  $('#in-holdUS').step = inUS ? '10' : '1000'
  setText('#holdUS-label', `目前美股市值（VOO、QQQM、VT 合計，${inUS ? '美元' : '元'}）`)
  if (document.activeElement !== $('#in-fx')) $('#in-fx').value = s.fx
  $$('[data-currency]').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.currency === s.currency)))
  $('#in-scenario').value = s.scenario
  WEIGHT_KEYS.forEach((k) => {
    const el = $(`#in-${k}`)
    el.value = String(s[k])
    el.disabled = s.locked
  })
  const lock = $('#btn-lock')
  lock.textContent = s.locked ? '🔒 照參考組合・解除鎖定自己調整' : '恢復參考組合'
  lock.setAttribute('aria-pressed', String(s.locked))
}

function bindInputs() {
  WEIGHT_KEYS.forEach((k) => {
    const el = $(`#in-${k}`)
    for (let w = 0; w <= 100; w += 10) el.add(new Option(`${w}%`, String(w)))
    el.addEventListener('change', () => {
      state[k] = Number(el.value)
      update()
    })
  })
  Object.entries(NUMBER_FIELDS).forEach(([k, sel]) => {
    $(sel).addEventListener('input', () => {
      if ($(sel).value === '') return
      state[k] = Number($(sel).value)
      if (k === 'monthly') $('#in-monthly-range').value = Math.max(5000, Math.min(50000, state.monthly))
      update()
    })
    $(sel).addEventListener('blur', fillInputs)
  })
  $('#in-holdUS').addEventListener('input', () => {
    if ($('#in-holdUS').value === '') return
    const v = Number($('#in-holdUS').value)
    state.holdUS = usd() ? Math.round(v * normalizeSettings(state).fx) : v
    update()
  })
  $('#in-holdUS').addEventListener('blur', fillInputs)
  $('#in-fx').addEventListener('input', () => {
    if ($('#in-fx').value === '') return
    const fx = Number($('#in-fx').value)
    state.fx = fx
    if (fx >= 10 && fx <= 100) {
      if (usd()) state.holdUS = Math.round((state.holdUS / lastFx) * fx)
      lastFx = fx
    }
    update()
  })
  $('#in-fx').addEventListener('blur', fillInputs)
  $$('[data-currency]').forEach((el) =>
    el.addEventListener('click', () => {
      state.currency = el.dataset.currency
      fillInputs()
      update()
    }),
  )
  $('#in-monthly-range').addEventListener('input', () => {
    state.monthly = Number($('#in-monthly-range').value)
    $('#in-monthly').value = state.monthly
    update()
  })
  $('#in-scenario').addEventListener('change', () => {
    state.scenario = $('#in-scenario').value
    update()
  })
  $('#btn-lock').addEventListener('click', () => {
    state.locked = !normalizeSettings(state).locked
    if (state.locked) Object.assign(state, REFERENCE_WEIGHTS)
    fillInputs()
    update()
  })
  $('#risk-years').addEventListener('change', () => {
    riskYears = Number($('#risk-years').value)
    drawScatter(normalizeSettings(state))
  })
  $('#theme').addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches
    const next = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try {
      localStorage.setItem('dca-theme', next)
    } catch {
      // 瀏覽器停用儲存空間：這次有效，下次回到跟隨系統
    }
    themeButton()
  })
  let width = window.innerWidth
  window.addEventListener('resize', () => {
    if (Math.abs(window.innerWidth - width) > 20) {
      width = window.innerWidth
      update(false)
    }
  })
}

function themeButton() {
  const t = document.documentElement.dataset.theme
  const dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
  $('#theme').textContent = dark ? '☀' : '☾'
  $('#theme').setAttribute('aria-label', dark ? '切換為淺色' : '切換為深色')
}

// ---------- 固定的回測數字 ----------
const bt = (key) => data.backtest.find((r) => r.key === key)

function fillStatic() {
  $$('[data-bt]').forEach((el) => {
    const [name, years, field, fmt] = el.dataset.bt.split('|')
    const row = bt(`${name}|${years}`)
    el.textContent = row ? FMT[fmt](row[field]) : '—'
  })
  const [y, m] = data.asOf.split('-')
  setText('#asof-month', `${y} 年 ${Number(m)} 月`)
  setText('#asof', data.asOf)
  setText('#asof-foot', data.asOf)
  $$('.legend i[data-color]').forEach((el) => (el.style.background = COLORS[Number(el.dataset.color)]))
  $$('.wbox').forEach((el) => (el.style.borderLeftColor = COLORS[Number(el.dataset.color)]))
}

// ---------- 每次設定改變 ----------
function update(persist = true) {
  if (!data) return
  if (persist) save()
  const s = normalizeSettings(state)
  const total = weightsTotal(s)
  const plan = monthlyPlan(s)
  const mine = myBacktest(data.grid, data.invested_wan, s, data.monthly)
  const mineBy = Object.fromEntries(mine.map((r) => [r.years, r]))

  // 比例說明
  setText(
    '#wnote',
    s.locked
      ? '目前是回測參考組合（0050 50%、VOO 30%、QQQM 20%），理由見下方說明。'
      : total !== 100
        ? `合計 ${total}%，要剛好 100% 才能回測。`
        : '自己調整中：下面的回測、散布圖都會多一個「你的組合」。',
  )
  $('#wnote').classList.toggle('error', !s.locked && total !== 100)

  // 這個月怎麼扣
  setText('#phase', plan.catching ? '補齊期' : '照目標比例')
  const orders = s.currency === 'USD' ? usdOrders(plan, s) : null
  const split = $('#split')
  const hintLine = (text) => {
    const el = document.createElement('div')
    el.className = 'hint tight'
    el.textContent = text
    return el
  }
  split.replaceChildren(
    ...DCA_ASSETS.filter((a) => plan[a.amount] > 0).map((a) => {
      const box = document.createElement('div')
      box.className = 'slice'
      box.style.borderLeftColor = COLORS[{ w0050: 0, wVOO: 1, wQQQM: 2, wVT: 3 }[a.key]]
      const order = orders?.rows.find((r) => r.key === a.key)
      const big = document.createElement('div')
      big.className = 'big'
      big.textContent = order ? `US$ ${num(order.usd)}` : `${num(plan[a.amount])} 元`
      const name = document.createElement('div')
      name.className = 'name'
      name.textContent = a.name
      box.append(big, name)
      if (order) box.append(hintLine(`約 ${num(order.twd)} 元・${pct(order.twd / s.monthly, 0)}`), hintLine(`圈存約 ${num(order.hold)} 元`))
      else box.append(hintLine(`占本月 ${pct(plan[a.amount] / s.monthly, 0)}`))
      return box
    }),
  )
  const note = $('#usd-note')
  note.hidden = !orders?.rows.length
  if (orders?.rows.length) {
    const gap = orders.diff === 0 ? '剛好等於每月投入' : `比每月投入${orders.diff > 0 ? '多' : '少'} ${num(Math.abs(orders.diff))} 元`
    const total = document.createElement('b')
    total.textContent = `合計約 ${num(orders.total)} 元，${gap}`
    note.replaceChildren(
      total,
      `（匯率 ${s.fx}，美股四捨五入到 10 美元）。`,
      document.createElement('br'),
      '以永豐豐存美股為例：定額要填美元，最低 10 美元、每 10 美元一級；用台幣交割會先圈存「美元金額 × 匯率 × 105%」，照成交扣款後多的退回，帳戶要放到圈存金額。各家券商規則不同，以券商 APP 為準。',
    )
  }
  setText('#mine-irr10', pct(mineBy[10]?.irr))
  setText('#mine-mdd10', pct(mineBy[10]?.max_drawdown, 0))
  setText('#mine-irr20', pct(mineBy[20]?.irr))
  setText('#mine-mdd20', pct(mineBy[20]?.max_drawdown, 0))

  // 補齊
  drawShare(plan)
  setText('#us-share', pct(plan.usShare, 0))
  setText('#us-target', pct(plan.usTarget, 0))
  const c = catchupMonths(s)
  setText('#fx-text', String(s.fx))
  setText('#parity', monthsText(c.parity))
  setText('#estate', monthsText(c.estate) + (c.estate > 0 ? '後' : ''))

  drawPath()
  drawBacktestTable(s, mineBy)
  drawScatter(s, mineBy)
  drawFuture(s)
  drawRetire(s)
}

function drawShare(plan) {
  const el = $('#sharebar')
  el.setAttribute('aria-label', `美股目前占 ${pct(plan.usShare, 0)}，目標 ${pct(plan.usTarget, 0)}`)
  const target = `${Math.min(100, plan.usTarget * 100)}%`
  const track = document.createElement('div')
  track.className = 'track'
  const fill = document.createElement('div')
  fill.className = 'fill'
  fill.style.width = `${Math.min(100, plan.usShare * 100)}%`
  const mark = document.createElement('div')
  mark.className = 'target'
  mark.style.left = target
  track.append(fill, mark)
  const ends = document.createElement('div')
  ends.className = 'ends'
  const a = document.createElement('span')
  a.textContent = '全部 0050'
  const t = document.createElement('span')
  t.className = 'target-label'
  t.style.left = target
  t.textContent = `目標 ${pct(plan.usTarget, 0)}`
  const b = document.createElement('span')
  b.textContent = '全部美股'
  ends.append(a, t, b)
  el.replaceChildren(track, ends)
}

function drawBacktestTable(s, mineBy) {
  const body = $('#bt-body')
  const best = Object.fromEntries(YEARS.map((y) => [y, d3.max(data.backtest.filter((r) => r.years === y), (r) => r.value_wan)]))
  const rows = []
  const tr = (label, cls, cells) => {
    const row = document.createElement('tr')
    if (cls) row.className = cls
    const th = document.createElement('th')
    th.scope = 'row'
    th.textContent = label
    row.appendChild(th)
    cells.forEach((cell) => row.appendChild(cell))
    rows.push(row)
  }
  const cell = (value, irr, bold) => {
    const td = document.createElement('td')
    td.className = 'num'
    const v = document.createElement('span')
    v.textContent = num(value)
    if (bold) v.className = 'best'
    td.appendChild(v)
    if (irr !== undefined) {
      const sub = document.createElement('span')
      sub.className = 'sub'
      sub.textContent = pct(irr)
      td.appendChild(sub)
    }
    return td
  }
  tr('投入本金', 'base', YEARS.map((y) => cell(data.invested_wan[y])))
  data.portfolios.forEach((p) => {
    tr(
      p,
      p === REFERENCE_NAME ? 'hl' : null,
      YEARS.map((y) => {
        const r = bt(`${p}|${y}`)
        return cell(r.value_wan, r.irr, r.value_wan === best[y])
      }),
    )
  })
  if (!s.locked && mineBy[10]) tr('你的組合', 'mine', YEARS.map((y) => cell(mineBy[y]?.value_wan, mineBy[y]?.irr)))
  body.replaceChildren(...rows)
}

// ---------- 圖 ----------
function tooltip(el) {
  return d3.select(el).append('div').attr('class', 'tip').style('display', 'none')
}

function placeTip(tip, el, ev, w) {
  const [px, py] = d3.pointer(ev, el)
  tip
    .style('display', null)
    .style('left', `${Math.max(0, Math.min(px + 12, w - 200))}px`)
    .style('top', `${Math.max(0, py - 70)}px`)
}

function drawScatter(s, mineBy) {
  const el = $('#scatter')
  el.replaceChildren()
  const y = riskYears
  const colorOf = (name) =>
    name === REFERENCE_NAME ? COLORS[1] : name.startsWith('回測最佳') ? COLORS[2] : name.startsWith('VT 版') ? COLORS[3] : 'var(--muted)'
  const pts = data.portfolios
    .filter((p) => p !== 'QQQ')
    .map((p) => bt(`${p}|${y}`))
    .map((r) => ({ ...r, name: r.portfolio === 'QQQM' ? 'QQQ／QQQM' : r.portfolio, color: colorOf(r.portfolio), big: r.portfolio === REFERENCE_NAME }))
  const mine = (mineBy ?? Object.fromEntries(myBacktest(data.grid, data.invested_wan, s, data.monthly).map((r) => [r.years, r])))[y]
  if (!s.locked && mine) pts.push({ ...mine, name: '你的組合', portfolio: '你的組合', color: COLORS[4], big: true })
  const W = Math.max(el.clientWidth, 300)
  const H = 300
  const m = { top: 20, right: 24, bottom: 44, left: 48 }
  const x = d3
    .scaleLinear()
    .domain([d3.min(pts, (r) => -r.max_drawdown) * 0.9, d3.max(pts, (r) => -r.max_drawdown) * 1.05])
    .nice()
    .range([m.left, W - m.right])
  const yS = d3
    .scaleLinear()
    .domain([d3.min(pts, (r) => r.irr) * 0.85, d3.max(pts, (r) => r.irr) * 1.08])
    .nice()
    .range([H - m.bottom, m.top])
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H)
  svg
    .append('g')
    .attr('class', 'grid')
    .attr('transform', `translate(${m.left},0)`)
    .call(d3.axisLeft(yS).ticks(5).tickSize(-(W - m.left - m.right)).tickFormat(''))
  svg
    .append('g')
    .attr('transform', `translate(0,${H - m.bottom})`)
    .call(d3.axisBottom(x).ticks(Math.max(3, Math.floor(W / 110))).tickFormat((v) => (v ? '−' : '') + d3.format('.0%')(v)))
  svg.append('g').attr('transform', `translate(${m.left},0)`).call(d3.axisLeft(yS).ticks(5).tickFormat(d3.format('.0%')))
  svg.append('text').attr('x', W - m.right).attr('y', H - 6).attr('text-anchor', 'end').text('最大回落 →（越左越好）')
  svg.append('text').attr('x', m.left + 6).attr('y', m.top - 8).text('↑ 年化報酬')
  const tip = tooltip(el)
  const near = (r) => x(-r.max_drawdown) > W - 110
  const g = svg.selectAll('g.pt').data(pts).join('g').attr('class', 'pt')
  g.append('circle')
    .attr('cx', (r) => x(-r.max_drawdown))
    .attr('cy', (r) => yS(r.irr))
    .attr('r', (r) => (r.big ? 8 : 6))
    .style('fill', (r) => r.color)
    .style('stroke', 'var(--surface)')
    .style('stroke-width', 2)
  // 組合的點常靠在一起：只標單一標的的名字，組合看圖下的圖例與提示框
  g.append('text')
    .attr('x', (r) => x(-r.max_drawdown) + (near(r) ? -11 : 11))
    .attr('y', (r) => yS(r.irr))
    .attr('dy', '0.35em')
    .attr('text-anchor', (r) => (near(r) ? 'end' : 'start'))
    .text((r) => (r.portfolio.includes('/') || r.portfolio === '你的組合' ? '' : r.name))
  g.append('circle')
    .attr('cx', (r) => x(-r.max_drawdown))
    .attr('cy', (r) => yS(r.irr))
    .attr('r', 16)
    .style('fill', 'transparent')
    .on('pointerenter pointermove', (ev, r) => {
      placeTip(tip, el, ev, W)
      tip.html('')
      tip.append('b').text(r.name)
      tip.append('div').text(`年化 ${pct(r.irr)}・最大回落 ${pct(r.max_drawdown, 0)}`)
      tip.append('div').text(`期末 ${wan(r.value_wan)}（投入 ${wan(r.invested_wan)}）`)
    })
    .on('pointerleave', () => tip.style('display', 'none'))
  const legend = [
    ...(!s.locked && mine ? [['你的組合', COLORS[4]]] : []),
    [REFERENCE_NAME, COLORS[1]],
    ['回測最佳 50/20/30', COLORS[2]],
    ['VT 版 50/30/20', COLORS[3]],
    ['單一標的（圖上有名字）', 'var(--muted)'],
  ]
  $('#scatter-legend').replaceChildren(
    ...legend.map(([name, color]) => {
      const li = document.createElement('li')
      const i = document.createElement('i')
      i.className = 'dot'
      i.style.background = color
      li.append(i, name)
      return li
    }),
  )
}

// 折線圖：series 為 [{ key, label, color, dashed, end }]
function lines(el, rows, xOf, xScale, xFmt, series, tipTitle, digits = 0) {
  el.replaceChildren()
  const W = Math.max(el.clientWidth, 300)
  const H = 280
  const m = { top: 12, right: 72, bottom: 28, left: 64 }
  const x = xScale.domain(d3.extent(rows, xOf)).range([m.left, W - m.right])
  const y = d3
    .scaleLinear()
    .domain([0, d3.max(rows, (r) => d3.max(series, (s) => r[s.key])) || 1])
    .nice()
    .range([H - m.bottom, m.top])
  const svg = d3.select(el).append('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('height', H)
  svg
    .append('g')
    .attr('class', 'grid')
    .attr('transform', `translate(${m.left},0)`)
    .call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.left - m.right)).tickFormat(''))
  svg
    .append('g')
    .attr('transform', `translate(0,${H - m.bottom})`)
    .call(d3.axisBottom(x).ticks(Math.max(3, Math.floor(W / 90))).tickFormat(xFmt))
  svg.append('g').attr('transform', `translate(${m.left},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => `${d3.format(',')(v)} 萬`))
  const last = rows[rows.length - 1]
  const ends = []
  series.forEach((s) => {
    svg
      .append('path')
      .datum(rows)
      .attr('fill', 'none')
      .style('stroke', s.color)
      .attr('stroke-width', s.dashed ? 1.5 : 2.5)
      .attr('stroke-dasharray', s.dashed ? '5 3' : null)
      .attr('d', d3.line().x((r) => x(xOf(r))).y((r) => y(r[s.key])))
    if (s.end) ends.push({ y: y(last[s.key]), text: wan(last[s.key], digits), color: s.color })
  })
  // 線尾的數字：太近時往下推，避免重疊
  ends.sort((a, b) => a.y - b.y)
  ends.forEach((e, i) => {
    if (i && e.y - ends[i - 1].y < 14) e.y = ends[i - 1].y + 14
    svg.append('text').attr('x', W - m.right + 6).attr('y', e.y).attr('dy', '0.35em').style('fill', e.color).text(e.text)
  })
  const tip = tooltip(el)
  const rule = svg.append('line').style('stroke', 'var(--axis)').attr('y1', m.top).attr('y2', H - m.bottom).style('display', 'none')
  const bis = d3.bisector(xOf).center
  svg
    .append('rect')
    .attr('x', m.left)
    .attr('y', m.top)
    .attr('width', W - m.left - m.right)
    .attr('height', H - m.top - m.bottom)
    .style('fill', 'transparent')
    .on('pointerenter pointermove', (ev) => {
      const r = rows[bis(rows, x.invert(d3.pointer(ev, svg.node())[0]))]
      rule.style('display', null).attr('x1', x(xOf(r))).attr('x2', x(xOf(r)))
      placeTip(tip, el, ev, W)
      tip.html('')
      tip.append('b').text(tipTitle(r))
      series.forEach((s) => tip.append('div').text(`${s.label} ${wan(r[s.key], 1)}`))
    })
    .on('pointerleave', () => {
      tip.style('display', 'none')
      rule.style('display', 'none')
    })
}

function drawPath() {
  const parse = d3.utcParse('%Y-%m-%d')
  const rows = data.path20.map((r) => ({ ...r, t: parse(r.date) }))
  lines(
    $('#path-chart'),
    rows,
    (r) => r.t,
    d3.scaleUtc(),
    d3.utcFormat('%Y'),
    [
      { key: 'value_wan', label: '市值', color: COLORS[1], end: true },
      { key: 'invested_wan', label: '投入本金', color: 'var(--muted)', dashed: true },
    ],
    (r) => d3.utcFormat('%Y-%m')(r.t),
  )
}

function drawFuture(s) {
  const rows = futureRows(s)
  const retire = Math.max(1, Math.min(40, Math.round(s.years)))
  lines(
    $('#future-chart'),
    rows,
    (r) => r.year,
    d3.scaleLinear(),
    (v) => `${v} 年`,
    [
      { key: 'optimistic', label: '樂觀 10%', color: COLORS[2], end: true },
      { key: 'base', label: '中性 7%', color: COLORS[1], end: true },
      { key: 'conservative', label: '保守 4%', color: COLORS[3], end: true },
      { key: 'invested_wan', label: '投入本金', color: 'var(--muted)', dashed: true },
    ],
    (r) => `${r.year} 年後`,
  )
  const want = new Set([...YEARS, retire])
  $('#future-body').replaceChildren(
    ...rows
      .filter((r) => want.has(r.year))
      .map((r) => {
        const row = document.createElement('tr')
        if (r.year === retire) row.className = 'hl'
        const th = document.createElement('th')
        th.scope = 'row'
        th.textContent = String(r.year)
        if (r.year === retire) {
          const sub = document.createElement('span')
          sub.className = 'sub'
          sub.textContent = '退休'
          th.appendChild(sub)
        }
        row.appendChild(th)
        ;['invested_wan', 'conservative', 'base', 'optimistic'].forEach((k) => {
          const td = document.createElement('td')
          td.className = 'num'
          td.textContent = num(r[k])
          row.appendChild(td)
        })
        return row
      }),
  )
}

function drawRetire(s) {
  const gk = gkSimulation(s)
  setText('#gk-p0', wan(gk.p0))
  setText('#gk-w0', wan(gk.w0, 1))
  setText('#gk-iwr', pct(gk.iwr))
  setText('#gk-reservoir', wan(gk.reservoir))
  setText('#gk-upper', pct(gk.upper))
  setText('#gk-lower', pct(gk.lower))
  const pick = gk.iwr < 0.03 ? 'low' : gk.iwr <= 0.045 ? 'mid' : 'high'
  $$('[data-iwr]').forEach((el) => (el.hidden = el.dataset.iwr !== pick))
  setText('#gk-min', wan(gk.gkMin, 1))
  setText('#gk-left', wan(gk.gkLeft))
  setText('#fixed-left', gk.fixedDepletedYear ? `第 ${gk.fixedDepletedYear} 年用完` : wan(gk.fixedLeft))
  lines(
    $('#gk-chart'),
    gk.rows,
    (r) => r.year,
    d3.scaleLinear(),
    (v) => `${v} 年`,
    [
      { key: 'gk', label: 'GK', color: COLORS[1], end: true },
      { key: 'fixed', label: '固定提領', color: COLORS[2], dashed: true, end: true },
    ],
    (r) => `退休第 ${r.year} 年`,
    1,
  )
}

// ---------- 開始 ----------
bindInputs()
fillInputs()
themeButton()
fetch('data/dca.json')
  .then((r) => {
    if (!r.ok) throw new Error(r.status)
    return r.json()
  })
  .then((json) => {
    data = json
    fillStatic()
    update(false)
  })
  .catch(() => {
    $('#load-error').hidden = false
  })
