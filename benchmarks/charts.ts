import type { PhaseSummary, TopologySummary } from './run'

// SVG keeps every axis, figure label and mark editable, with no external fonts or raster resources.
const ink = '#1c3540', muted = '#4a626a', grid = '#d6e0e1'
const tierColors = ['#175b65', '#75a9a8', '#c38336', '#864565']
const seriesColors = [tierColors[0], tierColors[3]]
const fixed = (value: number, digits = 1) => value.toFixed(digits)
const esc = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function label(x: number, y: number, value: string, style = 'value', anchor = 'start') {
  return `<text x="${x}" y="${y}" class="${style}" text-anchor="${anchor}">${esc(value)}</text>`
}

function line(x1: number, y1: number, x2: number, y2: number, stroke = grid, width = 1) {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}"/>`
}

function rect(x: number, y: number, width: number, height: number, fill: string) {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`
}

function figure(height: number, title: string, description: string, parts: string[]) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${height}" viewBox="0 0 1000 ${height}" role="img" aria-labelledby="title description" xml:lang="zh-CN">
<title id="title">${esc(title)}</title>
<desc id="description">${esc(description)}</desc>
<style>
text { font-family: Arial, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif; font-variant-numeric: tabular-nums; fill: ${ink}; }
.title { font-size: 31px; font-weight: 700; } .sub { font-size: 19px; fill: ${muted}; }
.section { font-size: 19px; font-weight: 700; } .value { font-size: 19px; }
.tick { font-size: 17px; fill: ${muted}; } .note { font-size: 17px; fill: ${muted}; }
.data { font-size: 18px; font-weight: 700; }
</style>
<rect width="1000" height="${height}" fill="#fff"/>
${parts.join('\n')}
</svg>\n`
}

export function drawAblation(rows: TopologySummary[]) {
  const title = '四级求解器的纯逻辑通关率'
  const parts = [
    label(36, 49, title, 'title'),
    label(36, 82, `每种结构 ${rows[0].boards} 局，各层共用相同首环和雷位。`, 'sub'),
    label(36, 115, '通关率（%）', 'section'),
  ]
  rows.forEach((row, i) => {
    const x = 686 + 130 * i
    parts.push(rect(x, 33, 16, 16, seriesColors[i]), label(x + 24, 48, row.label))
  })
  const left = 83, right = 965, top = 153, bottom = 350
  const y = (value: number) => bottom - (bottom - top) * value / 100
  for (const tick of [0, 25, 50, 75, 100]) {
    parts.push(line(left, y(tick), right, y(tick), tick ? grid : muted), label(left - 12, y(tick) + 6, String(tick), 'tick', 'end'))
  }
  parts.push(line(left, top, left, bottom, muted))
  const tierNames = ['单格直推', '集合差分', '整数消元', '精确枚举']
  for (let t = 0; t < 4; t++) {
    const center = left + (t + 0.5) * (right - left) / 4
    rows.forEach((row, i) => {
      const value = row.tiers[t].winPct, x = center + (i - 0.5) * 80
      parts.push(rect(x - 28, y(value), 56, bottom - y(value), seriesColors[i]),
        label(x, y(value) - 9, fixed(value), 'data', 'middle'))
    })
    parts.push(label(center, 383, 'L' + (t + 1) + ' · ' + tierNames[t], 'section', 'middle'))
  }
  parts.push(line(36, 403, 964, 403), label(36, 431, '横轴为允许使用的最高层级。每次求解从首击开始，无法继续确定推理即停止。', 'note'))
  return figure(450, title, '同一经典雷局分别在 L1、L2、L3 和 L4 上限下求解。柱高为全部种子中的通关百分比。', parts)
}

export function drawTopologies(main: TopologySummary[], control: TopologySummary) {
  const title = '不同碳拓扑的可解率与推理层级'
  const parts = [
    label(36, 49, title, 'title'),
    label(36, 82, `八种预设各 ${main[0].boards} 局。底行为石墨烯固定变异后的配对种子对照。`, 'sub'),
    label(36, 133, '棋盘', 'section'),
    label(212, 133, '全部棋局的通关率（%）', 'section'),
    label(665, 133, '通关局中的最高层级（%）', 'section'),
    rect(26, 449, 946, 40, '#eff5f4'),
  ]
  const left = 214, width = 360
  for (const tick of [0, 25, 50, 75, 100]) {
    const x = left + tick * width / 100
    parts.push(line(x, 177, x, 488, tick ? grid : muted), label(x, 167, String(tick), 'tick', 'middle'))
  }
  for (let i = 0; i < 4; i++) {
    const x = 681 + 81 * i
    parts.push(rect(x - 19, 153, 12, 12, tierColors[i]), label(x - 2, 166, 'L' + (i + 1), 'tick'))
  }
  const rows = [...main, control]
  rows.forEach((row, i) => {
    const cy = i === main.length ? 469 : 200 + 32 * i
    parts.push(label(36, cy + 6, row.label))
    let offset = 0
    row.highestTierAmongWins.forEach(({ count, pct }, t) => {
      const segment = width * count / row.boards
      if (count) parts.push(rect(left + offset, cy - 8, segment, 16, tierColors[t]))
      offset += segment
      parts.push(label(686 + 81 * t, cy + 6, pct === null ? '—' : fixed(pct), 'value', 'middle'))
    })
    parts.push(label(left + offset + 7, cy + 6, fixed(row.tiers[3].winPct), 'data'))
  })
  parts.push(line(36, 499, 964, 499), label(36, 525, '柱段依次累加得到 L1 至 L4 各上限的通关率。柱尾为 L4 通关率。SW 变异种子为 27。', 'note'))
  return figure(540, title, '每行左侧柱段表示各层新解开的棋局占全部开局的比例。右侧以该棋盘的 L4 通关局为分母。', parts)
}

function attemptAxis(maximum: number) {
  const rough = maximum / 4, power = 10 ** Math.floor(Math.log10(rough))
  const step = ([1, 2, 2.5, 5, 10].find(value => value * power >= rough) ?? 10) * power
  return { step, maximum: step * Math.ceil(maximum / step) }
}

export function drawPhaseTransition(rows: PhaseSummary[]) {
  const title = '雷密度与无猜生成代价'
  const parts = [
    label(36, 48, title, 'title'),
    label(36, 80, `C240 · 固定首环 · 每档 ${rows[0].boards} 个种子 · 每局最多 200 次尝试`, 'sub'),
    label(36, 111, '平均尝试（次/局）', 'section'),
  ]
  const first = 226, last = 932, top = 136, bottom = 267
  const limits = attemptAxis(Math.max(...rows.map(row => row.meanAttempts)))
  const y = (value: number) => bottom - (bottom - top) * value / limits.maximum
  for (let i = 0; i <= Math.round(limits.maximum / limits.step); i++) {
    const tick = limits.step * i
    parts.push(line(first - 18, y(tick), last + 16, y(tick), tick ? grid : muted),
      label(first - 31, y(tick) + 6, String(Number(tick.toFixed(2))), 'tick', 'end'))
  }
  parts.push(line(first - 18, top, first - 18, bottom, muted))
  const x = (density: number) => first + (density - rows[0].densityPct) /
    (rows.at(-1)!.densityPct - rows[0].densityPct) * (last - first)
  const points = rows.map(row => x(row.densityPct) + ',' + y(row.meanAttempts)).join(' ')
  parts.push(`<polyline points="${points}" stroke="${tierColors[0]}" stroke-width="3" fill="none"/>`)
  parts.push(label(36, 302, '雷密度（%）', 'section'), line(36, 319, 964, 319))
  parts.push(label(36, 351, '验证通过率（%）'), label(36, 393, '平均生成（ms）'), label(36, 435, 'P95 生成（ms）'))
  for (const row of rows) {
    const cx = x(row.densityPct), cy = y(row.meanAttempts)
    parts.push(`<circle cx="${cx}" cy="${cy}" r="5" fill="${tierColors[0]}" stroke="#fff" stroke-width="1.5"/>`,
      label(cx, cy - 12, fixed(row.meanAttempts, 3).replace(/0$/, ''), 'data', 'middle'),
      line(cx, bottom, cx, bottom + 5, muted), label(cx, 302, fixed(row.densityPct), 'value', 'middle'),
      label(cx, 351, fixed(row.verifiedPct), 'data', 'middle'),
      label(cx, 393, fixed(row.meanMs, 2), 'value', 'middle'), label(cx, 435, fixed(row.p95Ms, 2), 'value', 'middle'))
  }
  return figure(460, title, '折线为全体生成调用的平均尝试次数。下方按同一雷密度给出验证通过率、平均耗时和第 95 百分位耗时。', parts)
}
