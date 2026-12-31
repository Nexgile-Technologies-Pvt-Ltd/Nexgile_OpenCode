/**
 * The page of numbers (MSR-4): one HTML file made of the runs that are kept. It opens from the file system, without a
 * server and without a request to anybody. `bun run specs:depth report` writes it; `compare` writes the page of two runs.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { PAGES_SHOWN, rowsOf, type Comparison, type PagePair } from './compare.ts'
import type { Verdict } from './gate.ts'
import { type Nights } from './nights/keep.ts'
import type { PageData } from './nights/page-app.ts'
import { PRODUCT_TITLES, type Night } from './nights/shape.ts'
import { sayEven, sayValue } from './say.ts'
import { NUMBERS } from './targets.ts'

const HERE = join(import.meta.dir, 'nights')
const TOKENS = resolve(import.meta.dir, '..', '..', 'packages', 'ui', 'src', 'styles', 'tokens.css')
export const REPOSITORY = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode'

const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
/** JSON that can stand in a `<script>`: nothing in it can end the element. */
const inScript = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')

/** The tokens of the application that the style names, light and dark. */
export function tokensFor(style: string, css: string = readFileSync(TOKENS, 'utf8')): string {
  const block = (selector: string) => {
    const from = css.indexOf(`\n${selector} {`)
    const known = new Map<string, string>()
    for (const [, name, value] of css.slice(from, css.indexOf('\n}', from)).matchAll(/(--[\w-]+):\s*([^;]+);/g)) known.set(name!, value!)
    return known
  }
  const [light, dark] = [block(':root'), block('.dark')]
  const wanted = new Set<string>()
  const want = (text: string) => {
    for (const [, name] of text.matchAll(/var\((--[\w-]+)/g)) {
      if (wanted.has(name!)) continue
      if (!light.has(name!)) throw new Error(`${TOKENS} has no ${name}`)
      wanted.add(name!)
      want(light.get(name!)!)
      want(dark.get(name!) ?? '')
    }
  }
  want(style)
  const say = (from: ReadonlyMap<string, string>) => [...wanted].flatMap((name) => (from.has(name) ? [`${name}: ${from.get(name)};`] : [])).join(' ')
  return `:root { color-scheme: light dark; ${say(light)} }\n@media (prefers-color-scheme: dark) { :root { ${say(dark)} } }`
}

const html = (title: string, body: string, style: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<title>${escaped(title)}</title>
<style>${style}</style>
</head>
<body>
${body}
</body>
</html>
`

async function bundled(): Promise<string> {
  const made = await Bun.build({ entrypoints: [join(HERE, 'page-app.ts')], target: 'browser', minify: true })
  if (!made.success) throw new Error(made.logs.map(String).join('\n'))
  // a string of the program must not end the element either
  return (await made.outputs[0]!.text()).replaceAll('</script', '<\\/script')
}

/** The page of every run in `nights`, the oldest first. */
export async function nightsPage({ nights, broken }: Nights, release: Verdict): Promise<string> {
  const css = readFileSync(join(HERE, 'page.css'), 'utf8')
  const app = await bundled()
  const data: PageData = {
    nights: nights.map(({ evidence: _evidence, ...night }): Night => night),
    broken,
    release: { state: release.state, problems: release.problems, notes: release.notes },
    repository: REPOSITORY,
  }
  const sentences = nights.flatMap((n) => (n.evidence ? [`<script type="text/plain" data-night="${escaped(n.id)}">${gzipSync(JSON.stringify(n.evidence), { level: 9 }).toString('base64')}</script>`] : []))
  return html(
    'How deep, how right and how dear',
    [`<main><p>This page needs JavaScript.</p></main>`, `<script type="application/json" id="data">${inScript(data)}</script>`, ...sentences, `<script type="module">${app}</script>`].join('\n'),
    `${tokensFor(css + app)}\n${css}`,
  )
}

// ── two runs beside each other ─────────────────────────────────────────────

/** So many equal lines stay around a change */
const AROUND = 2
const day = (night: Night): string => `${night.at.slice(0, 16).replace('T', ', ')} UTC`

function pairHtml(pair: PagePair): string {
  const rows = rowsOf(pair)
  const near = rows.map((_, i) => rows.slice(Math.max(0, i - AROUND), i + AROUND + 1).some((r) => r.kind !== 'same'))
  const cells: string[] = []
  for (let i = 0; i < rows.length; i++) {
    if (!near[i]) {
      const from = i
      while (i + 1 < rows.length && !near[i + 1]) i++
      cells.push(`<div class="skip">${i - from + 1} ${i === from ? 'line is' : 'lines are'} the same</div>`)
      // the skipped row takes both columns, so the next one begins on the left again
      continue
    }
    const { kind, left, right } = rows[i]!
    const cell = (side: { text: string } | undefined, as: string) => (side ? `<div${kind === 'same' ? '' : ` class="${as}"`}>${escaped(side.text) || '&nbsp;'}</div>` : '<div class="void"></div>')
    cells.push(cell(left, 'gone'), cell(right, 'came'))
  }
  const [a, b] = [pair.before?.name, pair.after?.name]
  const name = a === undefined ? `${b} (new)` : b === undefined ? `${a} (not written any more)` : a === b ? a : `${a} → ${b}`
  return `<details open><summary><h3 style="display: inline">${escaped(name)}</h3> <span class="quiet small">${PRODUCT_TITLES[pair.product]}, ${pair.criteria[0]} → ${pair.criteria[1]} criteria, ${pair.changed.toLocaleString('en-US')} words differ</span></summary><div class="pair">${cells.join('')}</div></details>`
}

export function comparisonPage({ before, after, changes, pages, same }: Comparison): string {
  const css = readFileSync(join(HERE, 'page.css'), 'utf8')
  const chip = { better: '<span class="chip good">better</span>', worse: '<span class="chip low">worse</span>', same: '', other: '' }
  const rows = changes
    .toSorted((a, b) => ['worse', 'better', 'same', 'other'].indexOf(a.way) - ['worse', 'better', 'same', 'other'].indexOf(b.way))
    .map((c) => {
      const { unit } = after.numbers[c.id]!
      const by = c.by === null || !Number.isFinite(c.by) || c.by === 0 ? '' : `${c.by > 0 ? '+' : '−'}${Math.round(Math.abs(c.by) * 100)} %`
      return `<tr><td><b>${NUMBERS[c.id].title}</b></td><td>${sayValue({ unit, value: c.from })}</td><td><b>${sayValue({ unit, value: c.to })}</b></td><td class="quiet">${by}${c.even ? `<span class="small" style="display: block">${escaped(sayEven(c, unit))}</span>` : ''}</td><td>${chip[c.way]}</td></tr>`
    })
  const shown = pages?.slice(0, PAGES_SHOWN) ?? []
  const body = `<main class="stack">
<div><h1>Two runs beside each other</h1><p class="quiet">Before: ${day(before)}, commit ${escaped(before.commit.slice(0, 7))}, ${escaped(before.model)}. After: ${day(after)}, commit ${escaped(after.commit.slice(0, 7))}, ${escaped(after.model)}.</p></div>
<section class="card"><table><thead><tr><th>What is counted</th><th>Before</th><th>After</th><th>Change</th><th></th></tr></thead><tbody>${rows.join('')}</tbody></table></section>
<section class="card"><h2>${pages === null ? 'The pages' : `The pages that changed most${pages.length > shown.length ? `, ${shown.length} of ${pages.length}` : ''}`}</h2>${pages === null ? '<p class="quiet">The pages of one of these runs are not on this machine, so only the numbers are compared.</p>' : `<p class="quiet small">Left before, right after. ${same} ${same === 1 ? 'page is' : 'pages are'} the same.</p>${shown.map(pairHtml).join('')}`}</section>
</main>`
  return html('Two runs beside each other', body, `${tokensFor(css)}\n${css}`)
}
