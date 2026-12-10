/**
 * ART-64 (#306): builds the side-by-side comparison page of a benchmark run from its folder, with
 * no model involved. Usage: `bun scripts/build-benchmark-comparison.ts <run folder>`.
 *
 * Reads:
 *   apps/electron/e2e/fixtures/benchmark/prompts.json     the prompts, facts and what to try
 *   <run>/run.json                                         when and how our side ran (optional)
 *   <run>/nexgile/<id>/result.json and *.png               our side (artifacts-benchmark.e2e.ts)
 *   <run>/claude/<id>/*.png and <run>/claude/meta.json     the Claude side, captured by a person
 *   <run>/scores/*.csv                                     reviewers' scores, exported from the page
 *
 * Writes <run>/comparison.html, which references the screenshots by relative path, so the run
 * folder can be zipped or attached as it is. The page has a scoring sheet (5 criteria, 1 to 5,
 * two reviewers) that keeps the scores in the browser and downloads them as CSV; CSVs saved
 * into <run>/scores/ are shown as averages the next time the page is built.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

interface BenchPrompt { id: string; area: string; prompt: string; facts: string[]; interact: string }
interface BenchFile { version: number; widths: number[]; heights: Record<string, number>; prompts: BenchPrompt[] }
interface Score { reviewer: string; prompt: string; side: string; criterion: string; score: number }

export const CRITERIA = [
  { id: 'works', label: 'Works without errors' },
  { id: 'facts', label: 'Every given fact present' },
  { id: 'interactive', label: 'Interactivity works' },
  { id: 'finished', label: 'Looks finished' },
  { id: 'phone', label: 'Phone width OK' },
] as const

export const SIDES = [
  { id: 'nexgile', label: 'Nexgile Code' },
  { id: 'claude', label: 'Claude' },
] as const

const SHOTS = ['1280-light', '1280-dark', '390-light', '390-dark'] as const

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
/** A fact as a reviewer reads it: `1,389.58|1,390` is met by either. */
const factText = (f: string) => f.split('|').join(' or ')
const readJson = <T>(path: string): T | undefined => {
  try { return JSON.parse(readFileSync(path, 'utf8')) as T } catch { return undefined }
}

/** One CSV line's cells; a cell in double quotes may hold commas and doubled quotes. */
export function csvCells(line: string): string[] {
  return [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2] ?? '').trim())
}

/** Parses the page's CSV export: reviewer,prompt,side,criterion,score (a header row is skipped). */
export function parseScores(csv: string): Score[] {
  const out: Score[] = []
  for (const line of csv.split(/\r?\n/)) {
    if (!line.trim()) continue
    const cells = csvCells(line)
    if (cells.length < 5 || cells[0] === 'reviewer') continue
    const score = Number(cells[4])
    if (!Number.isFinite(score) || score < 1 || score > 5) continue
    out.push({ reviewer: cells[0]!, prompt: cells[1]!, side: cells[2]!, criterion: cells[3]!, score })
  }
  return out
}

/** Average per side and criterion, over every prompt and reviewer. */
export function averages(scores: Score[]): Record<string, Record<string, number>> {
  const sums: Record<string, Record<string, [number, number]>> = {}
  for (const s of scores) {
    const side = (sums[s.side] ??= {})
    const cell = (side[s.criterion] ??= [0, 0])
    cell[0] += s.score
    cell[1] += 1
  }
  const out: Record<string, Record<string, number>> = {}
  for (const [side, byCriterion] of Object.entries(sums)) {
    out[side] = {}
    for (const [criterion, [sum, n]] of Object.entries(byCriterion)) out[side]![criterion] = Math.round((sum / n) * 100) / 100
  }
  return out
}

function shotsFor(run: string, side: string, id: string): Record<string, string | undefined> {
  const dir = join(run, side, id)
  const files = existsSync(dir) ? readdirSync(dir) : []
  const out: Record<string, string | undefined> = {}
  for (const shot of SHOTS) {
    const file = files.find(f => f.toLowerCase() === `${shot}.png`) ?? files.find(f => f.toLowerCase().startsWith(shot) && /\.(png|jpe?g|webp)$/i.test(f))
    out[shot] = file ? `${side}/${id}/${file}` : undefined
  }
  return out
}

function figure(src: string | undefined, label: string, sideLabel: string): string {
  if (!src) return `<div class="missing" role="img" aria-label="${esc(`${sideLabel}: ${label} not captured`)}">${esc(label)}<br>not captured</div>`
  return `<a href="${esc(src)}" target="_blank" rel="noopener"><img loading="lazy" src="${esc(src)}" alt="${esc(`${sideLabel}, ${label}`)}"></a>`
}

function sidePanel(run: string, side: (typeof SIDES)[number], p: BenchPrompt): string {
  const shots = shotsFor(run, side.id, p.id)
  const tabs = SHOTS.map((s, i) => `<button type="button" role="tab" aria-selected="${i === 0}" data-shot="${s}">${s.replace('-', ' px, ')}</button>`).join('')
  const frames = SHOTS.map((s, i) => `<div class="shot shot-${s.startsWith('390') ? 'phone' : 'wide'}" data-shot="${s}"${i ? ' hidden' : ''}>${figure(shots[s], s.replace('-', ' px, '), side.label)}</div>`).join('')
  let facts = ''
  if (side.id === 'nexgile') {
    const r = readJson<Record<string, any>>(join(run, 'nexgile', p.id, 'result.json'))
    if (!r) facts = '<p class="meta warn">Not run.</p>'
    else {
      const missing: string[] = r.missing ?? []
      const check = r.check ? `${r.check.ok ? 'passed' : 'failed'}${r.check.fixPass ? ' after a fix pass' : ''}` : 'none'
      facts = `<dl class="meta">
        <div><dt>Result</dt><dd>${esc(r.verdict === 'artifact' ? `${r.type} artifact` : 'no artifact')}</dd></div>
        <div><dt>Turn</dt><dd>${esc(r.seconds)} s, ${esc((r.calls ?? []).length)} tool calls</dd></div>
        <div><dt>Facts</dt><dd class="${missing.length ? 'warn' : 'ok'}">${missing.length ? `missing ${esc(missing.map(factText).join(', '))}` : `all ${esc(p.facts.length)} present`}</dd></div>
        <div><dt>Render check</dt><dd>${esc(check)}</dd></div>
        ${r.contentFile ? `<div><dt>Content</dt><dd><a href="nexgile/${esc(p.id)}/${esc(r.contentFile)}">${esc(r.contentFile)}</a></dd></div>` : ''}
        <div><dt>Chat</dt><dd><a href="nexgile/${esc(p.id)}/chat.png">chat.png</a></dd></div>
      </dl>`
    }
  } else {
    const note = existsSync(join(run, 'claude', p.id, 'notes.txt')) ? readFileSync(join(run, 'claude', p.id, 'notes.txt'), 'utf8').trim() : ''
    facts = `<dl class="meta">${note ? `<div><dt>Notes</dt><dd>${esc(note)}</dd></div>` : ''}<div><dt>Chat</dt><dd>${existsSync(join(run, 'claude', p.id, 'chat.png')) ? `<a href="claude/${esc(p.id)}/chat.png">chat.png</a>` : 'not captured'}</dd></div></dl>`
  }
  return `<section class="side" aria-label="${esc(side.label)}">
    <h3>${esc(side.label)}</h3>
    <div class="tabs" role="tablist" aria-label="${esc(`${side.label} screenshots`)}">${tabs}</div>
    ${frames}
    ${facts}
  </section>`
}

function scoringTable(p: BenchPrompt): string {
  const head = SIDES.flatMap(s => ['A', 'B'].map(r => `<th scope="col">${esc(s.label)}<br><span class="rev" data-reviewer-label="${r}">Reviewer ${r}</span></th>`)).join('')
  const rows = CRITERIA.map(c => `<tr><th scope="row">${esc(c.label)}</th>${SIDES.flatMap(s => ['A', 'B'].map(r => {
    const key = `${p.id}|${s.id}|${c.id}|${r}`
    return `<td><select data-key="${esc(key)}" aria-label="${esc(`${c.label}, ${s.label}, reviewer ${r}`)}"><option value="">–</option>${[1, 2, 3, 4, 5].map(n => `<option>${n}</option>`).join('')}</select></td>`
  })).join('')}</tr>`).join('')
  const total = `<tr class="total"><th scope="row">Total (of 25)</th>${SIDES.flatMap(s => ['A', 'B'].map(r => `<td data-total="${esc(`${p.id}|${s.id}|${r}`)}">–</td>`)).join('')}</tr>`
  return `<table class="score"><thead><tr><th scope="col">Criterion</th>${head}</tr></thead><tbody>${rows}${total}</tbody></table>`
}

function summaryTable(scores: Score[]): string {
  if (!scores.length) return '<p class="meta">No saved scores yet. Score below, press <b>Download scores</b>, and save the CSV into this run\'s <code>scores/</code> folder; the next build shows the averages here.</p>'
  const avg = averages(scores)
  const reviewers = [...new Set(scores.map(s => s.reviewer))]
  const rows = CRITERIA.map(c => `<tr><th scope="row">${esc(c.label)}</th>${SIDES.map(s => `<td>${avg[s.id]?.[c.id] ?? '–'}</td>`).join('')}</tr>`).join('')
  const totals = SIDES.map(s => {
    const vals = CRITERIA.map(c => avg[s.id]?.[c.id]).filter((v): v is number => typeof v === 'number')
    return `<td><b>${vals.length ? (Math.round(vals.reduce((a, b) => a + b, 0) * 100) / 100) : '–'}</b></td>`
  }).join('')
  return `<p class="meta">Saved scores from ${esc(reviewers.join(' and '))}: average per criterion over every prompt (1 to 5).</p>
    <table class="score"><thead><tr><th scope="col">Criterion</th>${SIDES.map(s => `<th scope="col">${esc(s.label)}</th>`).join('')}</tr></thead><tbody>${rows}<tr class="total"><th scope="row">Sum of averages (of 25)</th>${totals}</tr></tbody></table>`
}

export function buildComparison(run: string, bench: BenchFile): string {
  const info = readJson<Record<string, any>>(join(run, 'run.json')) ?? {}
  const claude = readJson<Record<string, any>>(join(run, 'claude', 'meta.json')) ?? {}
  const scoresDir = join(run, 'scores')
  const scores = existsSync(scoresDir) ? readdirSync(scoresDir).filter(f => f.endsWith('.csv')).flatMap(f => parseScores(readFileSync(join(scoresDir, f), 'utf8'))) : []
  const sections = bench.prompts.map((p, i) => `
  <article class="prompt" id="${esc(p.id)}">
    <header>
      <p class="area">${i + 1}. ${esc(p.area)} · <code>${esc(p.id)}</code></p>
      <blockquote>${esc(p.prompt)}</blockquote>
      <p class="meta"><b>Facts:</b> ${p.facts.map(f => `<span class="chip">${esc(factText(f))}</span>`).join(' ')}</p>
      <p class="meta"><b>Try:</b> ${esc(p.interact)}</p>
    </header>
    <div class="pair">${SIDES.map(s => sidePanel(run, s, p)).join('')}</div>
    <details open><summary>Scores</summary>${scoringTable(p)}</details>
  </article>`).join('')
  const nav = bench.prompts.map((p, i) => `<li><a href="#${esc(p.id)}">${i + 1}. ${esc(p.id)}</a></li>`).join('')
  const ourSide = `${esc(info.date ?? 'not run')}${info.model ? `, model ${esc(info.model)}` : ''}${info.commit ? `, app ${esc(String(info.commit).slice(0, 8))}` : ''}`
  const claudeSide = claude.date ? `${esc(claude.date)}, ${esc(claude.plan ?? 'plan not given')}, ${esc(claude.model ?? 'model not given')}` : 'not captured yet (see claude/README.md)'
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Artifacts benchmark</title>
<style>
:root { --bg: #f7f7f5; --card: #ffffff; --ink: #1d1d1b; --muted: #5f5e5a; --line: #deddd8; --accent: #3d5afe; --ok: #1b7f3b; --warn: #b3261e; --chip: #eeede8; }
@media (prefers-color-scheme: dark) { :root { --bg: #161615; --card: #20201e; --ink: #ecebe6; --muted: #a6a59f; --line: #3a3936; --accent: #8c9eff; --ok: #6fcf8f; --warn: #ff8a80; --chip: #2c2b28; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1400px; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 26px; margin: 0 0 4px; } h2 { font-size: 19px; margin: 32px 0 8px; } h3 { font-size: 16px; margin: 0 0 8px; }
code { font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; }
.meta { color: var(--muted); font-size: 13px; margin: 4px 0; }
.warn { color: var(--warn); } .ok { color: var(--ok); }
.chip { display: inline-block; background: var(--chip); border-radius: 6px; padding: 0 6px; margin: 1px 0; color: var(--ink); }
nav ol { display: flex; flex-wrap: wrap; gap: 4px 14px; padding: 0; list-style: none; font-size: 13px; }
a { color: var(--accent); }
.toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 12px 0; }
.toolbar input { width: 9em; } input, select, button { font: inherit; color: var(--ink); background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 3px 8px; }
button { cursor: pointer; } button:focus-visible, select:focus-visible, input:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.prompt { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px; margin: 20px 0; }
.area { margin: 0; font-size: 13px; color: var(--muted); }
blockquote { margin: 6px 0 8px; padding-left: 12px; border-left: 3px solid var(--line); }
.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 12px; }
@media (max-width: 900px) { .pair { grid-template-columns: 1fr; } }
.side { min-width: 0; }
.tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; }
.tabs button { font-size: 12px; padding: 2px 8px; } .tabs button[aria-selected="true"] { background: var(--accent); color: var(--card); border-color: var(--accent); }
.shot img { display: block; width: 100%; height: auto; border: 1px solid var(--line); border-radius: 8px; }
.shot-phone img { max-width: 260px; margin: 0 auto; }
.missing { display: grid; place-items: center; text-align: center; min-height: 160px; border: 1px dashed var(--line); border-radius: 8px; color: var(--muted); font-size: 13px; }
dl.meta { display: grid; grid-template-columns: max-content 1fr; gap: 2px 10px; margin: 8px 0 0; } dl.meta div { display: contents; } dt { font-weight: 600; } dd { margin: 0; overflow-wrap: anywhere; }
details { margin-top: 12px; } summary { cursor: pointer; font-weight: 600; }
.score { border-collapse: collapse; margin-top: 8px; font-size: 13px; display: block; overflow-x: auto; max-width: 100%; }
.score th, .score td { border: 1px solid var(--line); padding: 4px 8px; text-align: center; white-space: nowrap; }
.score th[scope="row"] { text-align: left; } .score .total td, .score .total th { font-weight: 700; }
.rev { font-weight: 400; color: var(--muted); }
</style>
</head>
<body>
<main>
  <h1>Artifacts benchmark: Nexgile Code and Claude</h1>
  <p class="meta">ART-64 (#306). The same ${bench.prompts.length} prompts in both apps (prompts v${bench.version}). Built by <code>scripts/build-benchmark-comparison.ts</code> from the run folder, not by a model.</p>
  <p class="meta"><b>Nexgile Code:</b> ${ourSide}. <b>Claude:</b> ${claudeSide}.</p>
  <h2>Summary</h2>
  ${summaryTable(scores)}
  <h2>Scoring</h2>
  <p class="meta">Score each side 1 (poor) to 5 (as good as it gets) on: ${CRITERIA.map(c => esc(c.label)).join(', ')}. Scores stay in this browser until you download them.</p>
  <div class="toolbar">
    <label>Reviewer A <input id="rev-A" autocomplete="off"></label>
    <label>Reviewer B <input id="rev-B" autocomplete="off"></label>
    <button type="button" id="download">Download scores (CSV)</button>
    <label>Load scores <input type="file" id="load" accept=".csv,text/csv"></label>
  </div>
  <nav aria-label="Prompts"><ol>${nav}</ol></nav>
  ${sections}
</main>
<script>
(() => {
  const STORE = 'art64-scores-v${bench.version}'
  const criteria = ${JSON.stringify(CRITERIA.map(c => c.id))}
  let state = {}
  try { state = JSON.parse(localStorage.getItem(STORE) || '{}') } catch {}
  state.scores = state.scores || {}; state.reviewers = state.reviewers || {}
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(state)) } catch {} }
  const selects = [...document.querySelectorAll('select[data-key]')]
  const totals = () => document.querySelectorAll('[data-total]').forEach(td => {
    const [p, side, r] = td.dataset.total.split('|')
    const vals = criteria.map(c => Number(state.scores[[p, side, c, r].join('|')])).filter(n => n > 0)
    td.textContent = vals.length ? vals.reduce((a, b) => a + b, 0) + (vals.length < criteria.length ? ' (' + vals.length + '/5)' : '') : '–'
  })
  const label = () => ['A', 'B'].forEach(r => document.querySelectorAll('[data-reviewer-label="' + r + '"]').forEach(el => { el.textContent = state.reviewers[r] || 'Reviewer ' + r }))
  const fill = () => { selects.forEach(s => { s.value = state.scores[s.dataset.key] || '' }); ['A', 'B'].forEach(r => { document.getElementById('rev-' + r).value = state.reviewers[r] || '' }); totals(); label() }
  selects.forEach(s => s.addEventListener('change', () => { if (s.value) state.scores[s.dataset.key] = s.value; else delete state.scores[s.dataset.key]; save(); totals() }))
  ;['A', 'B'].forEach(r => document.getElementById('rev-' + r).addEventListener('input', e => { state.reviewers[r] = e.target.value; save(); label() }))
  document.getElementById('download').addEventListener('click', () => {
    const q = v => /[",\\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v
    const rows = ['reviewer,prompt,side,criterion,score']
    for (const [key, score] of Object.entries(state.scores)) {
      const [p, side, c, r] = key.split('|')
      rows.push([q(state.reviewers[r] || 'Reviewer ' + r), p, side, c, score].join(','))
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([rows.join('\\n') + '\\n'], { type: 'text/csv' }))
    a.download = 'scores-' + [state.reviewers.A, state.reviewers.B].filter(Boolean).join('-').replace(/[^\\w-]+/g, '_') + '.csv'
    a.click()
  })
  document.getElementById('load').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0]; if (!file) return
    const text = await file.text()
    const names = {}
    const cells = line => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2] || '').trim())
    for (const line of text.split(/\\r?\\n/).slice(1)) {
      if (!line.trim()) continue
      const [reviewer, p, side, c, score] = cells(line)
      if (!score) continue
      const r = names[reviewer] || (names[reviewer] = Object.keys(names).length ? 'B' : 'A')
      state.reviewers[r] = reviewer
      state.scores[[p, side, c, r].join('|')] = score.trim()
    }
    save(); fill()
  })
  document.querySelectorAll('.side').forEach(side => side.querySelectorAll('[role=tab]').forEach(tab => tab.addEventListener('click', () => {
    side.querySelectorAll('[role=tab]').forEach(t => t.setAttribute('aria-selected', String(t === tab)))
    side.querySelectorAll('.shot').forEach(s => { s.hidden = s.dataset.shot !== tab.dataset.shot })
  })))
  fill()
})()
</script>
</body>
</html>
`
}

if (import.meta.main) {
  const run = resolve(process.argv[2] ?? process.env.BENCH_OUT ?? 'benchmark-out')
  const bench = JSON.parse(readFileSync(resolve(import.meta.dir, '../apps/electron/e2e/fixtures/benchmark/prompts.json'), 'utf8')) as BenchFile
  const out = join(run, 'comparison.html')
  writeFileSync(out, buildComparison(run, bench))
  console.log(`Wrote ${out}`)
}
