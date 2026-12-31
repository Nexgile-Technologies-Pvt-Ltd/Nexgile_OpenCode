/**
 * The page of numbers in the browser (MSR-4). It gets the nights as JSON in the page itself, asks no server, and writes every
 * word of a model as text. Address: `#<run>` for a night, `#<run>/<number>` for the sentences behind a number.
 */
import type { Evidence } from '../count.ts'
import { isJudged, sayEven, sayExpected, sayValue } from '../say.ts'
import { NUMBER_IDS, NUMBERS, type NumberId } from '../targets.ts'
import { changesOf, nightBefore, type Change } from './change.ts'
import { unpack, type Packed } from './pack.ts'
import { brokenParts, PRODUCT_TITLES, type Night, type NightNumber } from './shape.ts'

export interface PageData {
  /** The oldest first, without their sentences */
  nights: Night[]
  broken: Array<{ file: string; why: string }>
  /** What the gate says about a release now */
  release: { state: 'passes' | 'waits' | 'accepted' | 'not measured'; problems: string[]; notes: string[] }
  /** Where a commit can be read */
  repository: string
}

const DAY = 86_400_000
const SHOWN = 100
/** The numbers with a promise, in the order of the drawing; the others below them */
const PROMISED: readonly NumberId[] = ['criteriaPerRequirement', 'casesAnswered', 'mistakesFound', 'unsupported', 'customerNames', 'requestsWithoutResult', 'cost', 'time']
const OTHERS = NUMBER_IDS.filter((id) => !PROMISED.includes(id))

type Child = Node | string | null | undefined | false
type Props = Record<string, string | number | boolean | null | undefined | ((event: Event) => void)>

/** An element with its attributes, its listeners (`onclick`) and what is in it. Strings become text, never HTML. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag)
  set(made, props)
  made.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false))
  return made
}
function draw(tag: string, props: Props = {}, ...children: Element[]): SVGElement {
  const made = document.createElementNS('http://www.w3.org/2000/svg', tag)
  set(made, props)
  made.append(...children)
  return made
}
function set(on: Element, props: Props): void {
  for (const [name, value] of Object.entries(props)) {
    if (typeof value === 'function') on.addEventListener(name.slice(2), value)
    else if (value !== null && value !== undefined && value !== false) on.setAttribute(name, value === true ? '' : String(value))
  }
}

const data = JSON.parse(document.querySelector('#data')!.textContent!) as PageData
const { nights } = data
const byId = new Map(nights.map((n) => [n.id, n]))

const dayOf = (at: string | number): string => new Date(at).toISOString().slice(0, 10)
const longDay = (at: string): string => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const shortDay = (at: string | number): string => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const timeOf = (at: string): string => at.slice(11, 16)
const many = (n: number): string => n.toLocaleString('en-US')
const some = (n: number, one: string): string => `${many(n)} ${one}${n === 1 ? '' : 's'}`
const among = (n: { n: number; of: number | null }): string => `${many(n.n)} of ${many(n.of ?? 0)}`

/** The promise about money and time is one about the shop. */
const titleOf = (id: NumberId): string => (id === 'cost' || id === 'time' ? `${NUMBERS[id].title} for the shop` : NUMBERS[id].title)

/** Few things are told as "17 of 20", and many as a share. */
function valueOf(id: NumberId, n: NightNumber): string {
  if (n.value === null) return '-'
  return id === 'mistakesFound' ? `${n.n} of ${n.of}` : n.unit === 'count' ? many(n.value) : sayValue(n)
}

// ── the sentences of a night, unpacked when somebody asks for them ─────────

const read = new Map<string, Promise<Packed | null>>()
function sentencesOf(night: Night): Promise<Packed | null> {
  const known = read.get(night.id)
  if (known) return known
  const packed = document.querySelector(`script[data-night="${night.id}"]`)?.textContent
  const made = packed
    ? (async () => {
        const bytes = Uint8Array.from(atob(packed), (c) => c.charCodeAt(0))
        const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
        return JSON.parse(await new Response(stream).text()) as Packed
      })()
    : Promise.resolve(null)
  read.set(night.id, made)
  return made
}

// ── a line of seven nights ─────────────────────────────────────────────────

const WIDE = 150
const HIGH = 34

interface Point {
  day: string
  night: Night | null
  runs: number
}

/** The last seven days up to a night. Of two runs in one night the later one is drawn. */
function lastSeven(night: Night): Point[] {
  const end = Date.parse(dayOf(night.at))
  return Array.from({ length: 7 }, (_, i) => {
    const day = dayOf(end - (6 - i) * DAY)
    const runs = nights.filter((n) => dayOf(n.at) === day && n.at <= night.at)
    return { day, night: runs.at(-1) ?? null, runs: runs.length }
  })
}

function line(id: NumberId, night: Night): HTMLElement {
  const points = lastSeven(night).map((p) => ({ ...p, number: p.night?.numbers[id] ?? null }))
  const values = points.flatMap((p) => (p.number?.value === null || p.number === null ? [] : [p.number.value]))
  const said = points.map((p) => `${shortDay(p.day)}: ${!p.night ? 'no run' : p.number === null ? 'not counted yet' : p.number.value === null ? (p.number.why ?? 'no value') : valueOf(id, p.number)}${p.runs > 1 ? `, the later of ${p.runs} runs` : ''}`)
  const plot = el('div', { class: 'plot', role: 'img', 'aria-label': `Seven nights. ${said.join('; ')}` })
  if (values.length === 0) return plot
  const [low, high] = [Math.min(...values), Math.max(...values)]
  const x = (i: number) => 4 + (i * (WIDE - 8)) / 6
  const y = (v: number) => (high === low ? HIGH / 2 : 5 + (1 - (v - low) / (high - low)) * (HIGH - 10))
  const last = points.findLast((p) => p.number !== null && p.number.value !== null)!
  const colour = last.number!.target?.met === false ? 'var(--info-solid)' : 'var(--accent-solid)'
  const svg = draw('svg', { width: WIDE, height: HIGH, fill: 'none', 'aria-hidden': 'true' })
  // a night without a run is a gap, and no line is drawn over it
  let run: string[] = []
  const flush = () => {
    if (run.length > 1) svg.append(draw('polyline', { points: run.join(' '), stroke: colour, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }))
    else if (run.length === 1) svg.append(draw('circle', { cx: run[0]!.split(',')[0]!, cy: run[0]!.split(',')[1]!, r: 2.5, fill: colour }))
    run = []
  }
  points.forEach((p, i) => {
    const value = p.number?.value ?? null
    if (value !== null) return void run.push(`${x(i)},${y(value)}`)
    flush()
    svg.append(draw('line', { x1: x(i), x2: x(i), y1: HIGH - 5, y2: HIGH - 1, stroke: 'var(--border-control)', 'stroke-width': 1.5 }))
  })
  flush()
  const at = points.indexOf(last)
  svg.append(draw('circle', { cx: x(at), cy: y(last.number!.value!), r: 4, fill: colour, stroke: 'var(--surface-raised)', 'stroke-width': 2 }))
  const mark = draw('line', { y1: 0, y2: HIGH, stroke: 'var(--border-control)', 'stroke-width': 1, visibility: 'hidden' })
  svg.append(mark)
  const tip = el('div', { class: 'tip', hidden: true })
  plot.append(svg, tip)
  plot.addEventListener('pointermove', (event) => {
    const i = Math.max(0, Math.min(6, Math.round(((event.clientX - plot.getBoundingClientRect().left - 4) / (WIDE - 8)) * 6)))
    tip.textContent = said[i]!
    tip.hidden = false
    tip.style.left = `${x(i)}px`
    set(mark, { x1: x(i), x2: x(i), visibility: 'visible' })
  })
  plot.addEventListener('pointerleave', () => {
    tip.hidden = true
    set(mark, { visibility: 'hidden' })
  })
  return plot
}

// ── the numbers ────────────────────────────────────────────────────────────

/** What a number was made of, in one line. */
function madeOf(id: NumberId, n: NightNumber, night: Night): string {
  if (n.value === null) return n.why ?? ''
  const products = (what: 'pages' | 'requirements' | 'criteria') => night.products.map((p) => `${PRODUCT_TITLES[p.key]} ${many(p[what])}`).join(', ')
  switch (id) {
    case 'criteriaPerRequirement':
      return night.products.map((p) => `${PRODUCT_TITLES[p.key]} ${p.requirements === 0 ? '-' : (p.criteria / p.requirements).toFixed(1)}`).join(', ')
    case 'pages':
    case 'requirements':
    case 'criteria':
      return products(id)
    case 'casesAnswered':
    case 'casesSettled':
      return `${among(n)} places where one of the 13 cases applies`
    case 'mistakesFound':
      return n.of === n.n ? 'All of them' : `${n.of! - n.n} not found: open the list`
    case 'unsupported':
    case 'guessedAsFact':
      return `A second model read ${n.of} of them`
    case 'customerNames':
      return 'No folder and no file as a name'
    case 'requestsWithoutResult':
      return `${some(n.of ?? 0, 'request')} of all four parts`
    case 'cost':
    case 'time': {
      const shop = night.products.find((p) => p.key === 'shop')
      return shop ? `${some(shop.pages, 'page')}, ${some(shop.requirements, 'requirement')}` : ''
    }
    default:
      return n.kinds && Object.keys(n.kinds).length > 0 ? Object.entries(n.kinds).map(([k, v]) => `${k} ${v}`).join(', ') : n.unit === 'share' ? among(n) : ''
  }
}

const chipOf = (n: NightNumber): HTMLElement | null =>
  n.value === null ? el('span', { class: 'chip' }, 'no value') : n.target === null ? null : n.target.met ? el('span', { class: 'chip good' }, 'met') : el('span', { class: 'chip low' }, 'not met')

function numberRow(id: NumberId, night: Night): HTMLElement {
  const n = night.numbers[id]
  const target = data.nights.at(-1)!.numbers[id]?.target
  const go = () => open(night, id)
  const name = el('button', { class: 'name', type: 'button', 'data-number': id, onclick: (e) => (e.stopPropagation(), go()) }, titleOf(id))
  if (!n) return el('tr', { onclick: go }, el('td', {}, name, el('div', { class: 'quiet small' }, 'This run is older than the number')), el('td', { class: 'value' }, '-'), el('td', { class: 'quiet' }, target?.words ?? ''), el('td', { class: 'chart' }), el('td'))
  return el('tr', { onclick: go }, el('td', {}, name, el('div', { class: 'quiet small' }, madeOf(id, n, night))), el('td', { class: 'value' }, valueOf(id, n)), el('td', { class: 'quiet' }, n.target?.words ?? ''), el('td', { class: 'chart' }, line(id, night)), el('td', {}, chipOf(n)))
}

function numbersCard(night: Night, isLast: boolean): HTMLElement {
  const known = (ids: readonly NumberId[]) => ids.filter((id) => nights.some((n) => n.numbers[id]))
  return el('section', { class: 'card', 'aria-label': 'The numbers' },
    el('table', { class: 'numbers' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'What is counted'), el('th', { scope: 'col' }, isLast ? 'Last run' : 'This run'), el('th', { scope: 'col' }, 'Target'), el('th', { scope: 'col' }, 'Seven nights'), el('th', { scope: 'col' }, el('span', {}, ' ')))),
      el('tbody', {}, ...known(PROMISED).map((id) => numberRow(id, night))),
      el('tbody', {}, el('tr', { class: 'group' }, el('th', { scope: 'rowgroup', colspan: 5 }, 'Without a target')), ...known(OTHERS).map((id) => numberRow(id, night))),
    ),
  )
}

// ── what got worse ─────────────────────────────────────────────────────────

const said = (id: NumberId, value: number | null, night: Night): string => {
  const n = night.numbers[id]!
  return id === 'mistakesFound' && value === n.value ? valueOf(id, n) : sayValue({ unit: n.unit, value })
}

function worseCard(night: Night, before: Night | null): HTMLElement {
  if (!before) {
    const isFirst = nights.every((n) => n.note !== undefined || n.at >= night.at)
    return el('section', { class: 'card' }, el('p', {}, isFirst ? 'This is the first run, so there is nothing to compare it with yet.' : 'No earlier run measured the same thing, so there is nothing to compare this one with.'))
  }
  const changes = changesOf(before, night)
  const worse = changes.filter((c) => c.way === 'worse')
  const better = changes.filter((c) => c.way === 'better')
  const names = (list: Change[]) => list.map((c) => `${titleOf(c.id)} ${said(c.id, c.to, night)} (${said(c.id, c.from, before)})`).join(', ')
  // a share may read as a loss and be a gain, when the product grew that always had less of it
  const evens = better.filter((c) => c.even).map((c) => `${titleOf(c.id)} ${sayValue({ unit: night.numbers[c.id]!.unit, value: c.even!.from })} -> ${sayValue({ unit: night.numbers[c.id]!.unit, value: c.even!.to })}`)
  const beforeDay = `the run of ${longDay(before.at)}, ${timeOf(before.at)} UTC`
  const missing = Math.round((Date.parse(dayOf(night.at)) - Date.parse(dayOf(before.at))) / DAY) - 1
  const { since } = night
  const agent = since?.commits.filter((c) => c.agent).length ?? 0
  return el('section', { class: `card stack ${worse.length > 0 ? 'worse' : ''}`, style: 'gap: 8px' },
    el('h2', {}, worse.length > 0 ? `Worse than before: ${worse.length === 1 ? 'one number' : `${worse.length} numbers`}` : 'Nothing got worse'),
    worse.length > 0 && el('ul', {}, ...worse.map((c) => el('li', {}, el('span', { class: 'wide' }, el('b', {}, titleOf(c.id)), ` ${said(c.id, c.to, night)}, it was ${said(c.id, c.from, before)}${c.even ? `; ${sayEven(c, night.numbers[c.id]!.unit)}` : ''}${c.fell ? '. It met its target before.' : ''}`), el('button', { class: 'button', type: 'button', 'aria-label': `Open the sentences of: ${titleOf(c.id)}`, onclick: () => open(night, c.id) }, 'Open')))),
    better.length > 0 && el('p', { class: 'quiet' }, `Better: ${names(better)}.${evens.length > 0 ? ` With each product as large as in the other run: ${evens.join(', ')}.` : ''}`),
    el('p', { class: 'quiet small' }, `Compared with ${beforeDay}.${missing > 0 ? ` There was no run on ${missing === 1 ? 'the night' : `the ${missing} nights`} between.` : ''}`),
    since === null
      ? el('p', { class: 'quiet small' }, 'Which commits came between is not known.')
      : since.count === 0
        ? el('p', { class: 'quiet small' }, 'The program is the same, so the difference is the model alone.')
        : el('details', { open: worse.length > 0 && agent > 0 },
            el('summary', {}, `${some(since.count, 'commit')} since then, ${agent === 0 ? 'none' : agent} of them at what the agent is told and may do`),
            el('ul', { class: 'commits', tabindex: 0, 'aria-label': 'Commits' }, ...since.commits.toSorted((a, b) => Number(b.agent) - Number(a.agent)).map((c) => el('li', {}, el('a', { href: `${data.repository}/commit/${c.sha}` }, el('code', {}, c.sha.slice(0, 7))), c.agent ? el('span', { class: 'chip low' }, 'agent') : null, el('span', {}, c.title)))),
            since.commits.length < since.count && el('p', { class: 'quiet small' }, `${since.count - since.commits.length} more are left out here.`),
          ),
  )
}

// ── the right side ─────────────────────────────────────────────────────────

function notFoundCard(night: Night): HTMLElement {
  const n = night.numbers.mistakesFound
  const card = el('section', { class: 'card' })
  const isLast = night === nights.at(-1)
  if (!n || n.value === null) {
    card.append(el('h2', {}, 'Planted mistakes'), el('p', { class: 'quiet' }, n?.why ?? 'This run did not look for them.'))
    return card
  }
  card.append(el('h2', {}, `Not found ${isLast ? 'in the last run' : 'in this run'}, ${n.of! - n.n}`))
  const list = el('ul', { class: 'lines' })
  card.append(list)
  void sentencesOf(night).then((packed) => {
    if (!packed) return list.replaceWith(el('p', { class: 'quiet' }, night.note ?? 'The sentences of this run were not kept.'))
    const missed = unpack(packed, 'mistakesFound').map((e, i) => ({ e, i })).filter(({ e }) => !e.counts && isJudged(e))
    if (missed.length === 0) return list.append(el('li', { class: 'quiet' }, 'Every planted mistake was noticed.'))
    list.append(...missed.slice(0, 5).map(({ e, i }) => el('li', { class: 'row' },
      el('span', { class: 'wide' }, `${e.id}. ${short(e.words, 120)}`, el('span', { class: 'quiet small', style: 'display: block' }, PRODUCT_TITLES[e.run as keyof typeof PRODUCT_TITLES] ?? e.run)),
      el('button', { class: 'button', type: 'button', 'aria-label': `Open mistake ${e.id}`, onclick: () => open(night, 'mistakesFound', i) }, 'Open'))))
    if (missed.length > 5) card.append(el('button', { class: 'button', type: 'button', style: 'margin-top: 8px', onclick: () => open(night, 'mistakesFound') }, `All ${missed.length}`))
  })
  return card
}

const short = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, text.lastIndexOf(' ', most)).replace(/[,;.:]$/, '')} …`)

function partsCard(night: Night): HTMLElement {
  return el('section', { class: 'card' }, el('h2', {}, 'The run in parts'),
    el('ul', { class: 'lines' }, ...night.parts.map((p) => el('li', { class: 'between' },
      el('span', { class: 'wide', style: 'min-width: 180px' }, p.title, p.state !== 'finished' && el('span', { class: 'small', style: 'display: block; color: var(--destructive-text)' }, `${p.state}${p.at && p.state !== 'not begun' ? ` at the step "${p.at}"` : ''}${p.why ? `. ${p.why}` : ''}`)),
      el('span', { class: 'row small quiet' }, el('span', {}, p.made), p.state === 'not begun' ? null : el('span', {}, `${p.minutes.toFixed(0)} min`), el('b', { style: 'color: var(--text)' }, `$${p.usd.toFixed(2)}`))))),
    el('p', { class: 'quiet small', style: 'padding-top: 8px' }, night.note ?? `Written by ${night.model}${night.judge ? `, judged by ${night.judge} for $${night.judgeUsd.toFixed(2)}` : ''}${night.switches.length > 0 ? `, with ${night.switches.join(', ')} on` : ', as every customer has it'}. What the agents wrote is kept with the run, so that two nights can be compared word by word.`),
  )
}

function nightsCard(chosen: Night): HTMLElement {
  const tiles: HTMLElement[] = []
  nights.toReversed().forEach((night, i, all) => {
    const targets = Object.values(night.numbers).filter((n) => n.target && n.target.met !== null)
    const met = targets.filter((n) => n.target!.met).length
    const worse = (() => {
      const before = nightBefore(nights, night)
      return before ? changesOf(before, night).filter((c) => c.way === 'worse').length : 0
    })()
    tiles.push(el('button', { class: 'night', type: 'button', 'aria-current': night === chosen ? 'true' : null, onclick: () => go(night) },
      el('b', {}, `${shortDay(night.at)}, ${timeOf(night.at)}`),
      el('span', { class: 'small quiet' }, `${met} of ${targets.length} targets`),
      brokenParts(night).length > 0 ? el('span', { class: 'chip bad' }, 'a part failed') : worse > 0 ? el('span', { class: 'chip low' }, `${worse} worse`) : null))
    const older = all[i + 1]
    if (!older || older.note) return
    const between = Math.round((Date.parse(dayOf(night.at)) - Date.parse(dayOf(older.at))) / DAY) - 1
    if (between > 0) tiles.push(el('div', { class: 'night none small' }, between === 1 ? `${shortDay(Date.parse(dayOf(night.at)) - DAY)}: no run` : `${between} nights without a run`))
  })
  return el('section', { class: 'card', style: 'margin-top: 16px' }, el('h2', {}, nights.length === 1 ? 'The runs' : `The last ${nights.length} runs`), el('div', { class: 'nights' }, ...tiles))
}

// ── the sentences behind a number ──────────────────────────────────────────

const sheet = el('dialog', { 'aria-labelledby': 'sheet-title' })
let hasPushed = false
sheet.addEventListener('close', () => {
  if (!location.hash.includes('/')) return
  // Back and Close are the same thing
  if (hasPushed) history.back()
  else history.replaceState(null, '', location.hash.split('/')[0])
})
sheet.addEventListener('click', (event) => {
  if (event.target === sheet) sheet.close()
})

const productOf = (run: string): string => PRODUCT_TITLES[run as keyof typeof PRODUCT_TITLES] ?? run

function sentence(e: Evidence, isHere: boolean): HTMLElement {
  const place = [productOf(e.run), e.pageName, e.line === undefined ? null : `line ${e.line}`].filter(Boolean).join(' · ')
  return el('li', { class: `sentence ${isHere ? 'here' : ''}`, tabindex: isHere ? -1 : null },
    el('span', {}, e.id && el('b', {}, `${e.id} `), e.words),
    el('span', { class: 'small quiet' }, place, e.why ? ` · ${e.why}` : ''),
    e.restsOn && el('blockquote', { class: 'small' }, e.restsOn.words, el('span', { style: 'display: block' }, e.restsOn.where)),
    e.planted?.pages && el('span', { class: 'small quiet' }, `${sayExpected(e.planted)}.`),
    e.planted && el('details', { class: 'small', open: isHere || !e.counts }, el('summary', {}, `Where it was planted: ${some(e.planted.sources.length, 'place')}`),
      ...e.planted.sources.map((s) => el('blockquote', { class: 'small' }, s.words, el('span', { style: 'display: block' }, s.where)))),
  )
}

/** The two sides of a share, in words. A count has one side. */
const SIDES: Partial<Record<NumberId, [string, string]>> = {
  casesAnswered: ['Not answered', 'Answered or asked'],
  casesSettled: ['Not answered', 'Answered, asked or left out for a reason'],
  mistakesFound: ['Not found', 'Found'],
  unsupported: ['Without a source', 'With a source'],
  guessedAsFact: ['A guess, and nothing says so', 'With a source, or marked as concluded'],
  criteriaForErrors: ['Others', 'For errors'],
  criteriaForLimits: ['Others', 'For limits'],
  criteriaWithSource: ['Without a source', 'With a source'],
  customerNames: ['Out of the code', 'Of the business'],
  requestsWithoutResult: ['With a result', 'Without a result'],
  wrongStatements: ['Right or not said', 'Wrong'],
}
/** Of these, what counts is what is wrong */
const COUNTS_AGAINST: readonly NumberId[] = ['unsupported', 'guessedAsFact', 'requestsWithoutResult', 'wrongStatements', 'sameNames']

async function fill(night: Night, id: NumberId, here: number | null): Promise<void> {
  const n = night.numbers[id]
  const { meaning } = NUMBERS[id]
  const list = el('div', {}, el('p', { class: 'quiet' }, 'One moment …'))
  const history_ = nights.toReversed().filter((x) => x.numbers[id])
  const older = history_.find((x) => x.numbers[id]!.target?.words !== undefined && n?.target && x.numbers[id]!.target!.words !== n.target.words)
  sheet.replaceChildren(el('div', { class: 'sheet' },
    el('header', {}, el('div', {}, el('h2', { id: 'sheet-title' }, titleOf(id)), el('p', { class: 'small quiet' }, `Run of ${longDay(night.at)}, ${timeOf(night.at)} UTC`)), el('button', { class: 'button', type: 'button', autofocus: true, onclick: () => sheet.close() }, 'Close')),
    el('p', {}, meaning),
    n ? el('div', { class: 'row', style: 'flex-wrap: wrap' }, el('span', { class: 'value' }, valueOf(id, n)), n.target && el('span', { class: 'quiet' }, `target ${n.target.words}`), chipOf(n), n.why && el('span', { class: 'quiet' }, n.why)) : el('p', { class: 'quiet' }, 'This run is older than the number.'),
    older && el('p', { class: 'small quiet' }, `The target was ${older.numbers[id]!.target!.words} until the run of ${longDay(older.at)}.`),
    n && n.parts.length > 0 && el('section', {}, el('h3', {}, 'Part by part'), el('table', {}, el('tbody', {}, ...n.parts.map((p) => el('tr', {}, el('td', {}, productOf(p.run)), el('td', {}, el('b', {}, sayValue({ unit: n.unit, value: p.value }))), el('td', { class: 'quiet' }, p.of !== null && n.unit !== 'count' ? among(p) : '')))))),
    history_.length > 1 && el('details', {}, el('summary', {}, `This number in ${history_.length} runs`), el('table', {}, el('tbody', {}, ...history_.map((x) => el('tr', {}, el('td', {}, `${longDay(x.at)}, ${timeOf(x.at)}`), el('td', {}, el('b', {}, valueOf(id, x.numbers[id]!))), el('td', { class: 'quiet' }, x.numbers[id]!.target?.words ?? '')))))),
    list,
  ))
  const packed = await sentencesOf(night)
  if (!packed) return list.replaceChildren(el('p', { class: 'quiet' }, night.note ?? 'The sentences of this run were not kept.'))
  const all = unpack(packed, id).map((e, i) => ({ e, i }))
  const against = COUNTS_AGAINST.includes(id)
  const sides = SIDES[id]
  /** On which side a sentence stands: null where nobody judged it. */
  const sideOf = ({ e }: { e: Evidence }): boolean | null => (isJudged(e) ? e.counts : null)
  // what is wrong is what somebody came for
  let side: boolean | null = here !== null && all[here] ? sideOf(all[here]) : against
  if (sides && here === null) side = [against, !against, null].find((s) => all.some((x) => sideOf(x) === s)) ?? against
  let shown = SHOWN
  const show = () => {
    const rows = sides ? all.filter((x) => sideOf(x) === side) : all
    const count = (s: boolean | null) => all.filter((x) => sideOf(x) === s).length
    const button = (counts: boolean | null) => el('button', { class: 'button', type: 'button', 'aria-pressed': String(side === counts), onclick: () => ((side = counts), (shown = SHOWN), show()) }, `${counts === null ? 'Not judged' : sides![counts ? 1 : 0]} (${count(counts)})`)
    list.replaceChildren(
      ...(sides ? [el('div', { class: 'row', style: 'flex-wrap: wrap', role: 'group', 'aria-label': 'Which sentences' }, button(against), button(!against), count(null) > 0 && button(null))] : [el('h3', {}, some(rows.length, 'place'))]),
      rows.length === 0 ? el('p', { class: 'quiet', style: 'padding-top: 10px' }, 'None.') : el('ul', { style: 'margin-top: 8px' }, ...rows.slice(0, shown).map((x) => sentence(x.e, x.i === here))),
      ...(rows.length > shown ? [el('button', { class: 'button', type: 'button', onclick: () => ((shown += SHOWN * 5), show()) }, `Show more (${rows.length - shown} left)`)] : []),
    )
    const chosen = list.querySelector<HTMLElement>('.here')
    chosen?.focus({ preventScroll: true })
    chosen?.scrollIntoView({ block: 'center' })
  }
  if (here !== null) shown = Math.max(SHOWN, here + 1)
  show()
}

// ── the page ───────────────────────────────────────────────────────────────

const main = document.querySelector('main')!

function open(night: Night, id: NumberId, here: number | null = null): void {
  hasPushed = true
  history.pushState(null, '', `#${night.id}/${id}${here === null ? '' : `/${here}`}`)
  show()
}
function go(night: Night): void {
  history.pushState(null, '', `#${night.id}`)
  show()
  window.scrollTo({ top: 0 })
}

function releaseChip(): HTMLElement {
  const { state, problems } = data.release
  const words = { passes: 'a release can go out', accepted: 'a release can go out', 'not measured': 'not measured', waits: `a release waits for a person${problems.length === 1 ? ': one thing to look at' : `: ${problems.length} things to look at`}` }[state]
  return el('span', { class: `chip wrap ${state === 'waits' ? 'low' : state === 'not measured' ? '' : 'good'}`, title: problems.join('. ') }, words)
}

let drawn: Night | null = null
function page(night: Night): void {
  if (drawn === night) return
  drawn = night
  const isLast = night === nights.at(-1)
  const broken = brokenParts(night)
  document.title = `${isLast ? 'Last run' : shortDay(night.at)}: how deep, how right and how dear`
  main.replaceChildren(
    el('div', { class: 'between' },
      el('div', { class: 'wide', style: 'min-width: 260px' }, el('h1', {}, `How deep, how right and how dear: ${isLast ? (night.by === 'night' ? 'last night' : 'the last run') : longDay(night.at)}`),
        el('p', { class: 'quiet' }, `${longDay(night.at)}, ${timeOf(night.at)} UTC. Two made-up products, written by a real model from their brief, handbook, meeting, tickets and code.`)),
      el('div', { class: 'row', style: 'flex-wrap: wrap' }, el('a', { class: 'chip', href: `${data.repository}/commit/${night.commit}` }, `commit ${night.commit.slice(0, 7)}`), isLast && releaseChip(), !isLast && el('button', { class: 'button', type: 'button', onclick: () => go(nights.at(-1)!) }, 'Show the last run')),
    ),
    el('div', { class: 'stack', style: 'margin-top: 16px; gap: 10px' },
      broken.length > 0 && el('section', { class: 'card', role: 'alert' }, el('span', { class: 'chip bad' }, 'not complete'), ` ${broken.join('. ')}. The numbers below are of what was written until then.`),
      worseCard(night, nightBefore(nights, night)),
      isLast && data.release.state === 'waits' && el('details', {}, el('summary', {}, 'Why a release waits'), el('ul', { class: 'lines' }, ...data.release.problems.map((p) => el('li', {}, p)))),
      isLast && data.release.notes.length > 0 && el('details', {}, el('summary', {}, 'Worth knowing before a release'), el('ul', { class: 'lines' }, ...data.release.notes.map((p) => el('li', {}, p)))),
      data.broken.length > 0 && el('p', { class: 'quiet' }, `${data.broken.length === 1 ? 'One run is' : `${data.broken.length} runs are`} left out, because the file cannot be read: ${data.broken.map((b) => `${b.file} (${b.why})`).join(', ')}.`),
    ),
    el('div', { class: 'columns' }, numbersCard(night, isLast), el('div', { class: 'stack' }, notFoundCard(night), partsCard(night))),
    nightsCard(night),
  )
}

function show(): void {
  const [run, id, here] = decodeURIComponent(location.hash.slice(1)).split('/')
  const night = byId.get(run ?? '') ?? nights.at(-1)!
  page(night)
  if (id && Object.hasOwn(NUMBERS, id)) {
    void fill(night, id as NumberId, here === undefined ? null : Number(here))
    if (!sheet.open) sheet.showModal()
  } else if (sheet.open) sheet.close()
}

if (nights.length === 0) main.replaceChildren(el('h1', {}, 'No run yet'), el('p', { class: 'quiet' }, data.broken.length > 0 ? `No run can be read: ${data.broken.map((b) => `${b.file} (${b.why})`).join(', ')}.` : 'Nobody has let a model write the two products yet: bun run specs:depth all.'))
else {
  document.body.append(sheet)
  addEventListener('popstate', () => {
    hasPushed = false
    show()
  })
  addEventListener('hashchange', show)
  show()
}
