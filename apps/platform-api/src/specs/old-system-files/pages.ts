/**
 * OLD-7: the rules as pages: a zip with `index.html` and a page for each area, for any web server or to be opened from the folder. They
 * hold everything themselves: no script, no font, no picture and no address that is loaded, and the header of each says so to the browser.
 *
 * Texts of documents, code and handbooks are escaped, and only an address that begins with https:// or http:// is a link.
 */
import { strToU8, zipSync, type Zippable } from 'fflate'
import { onPaper } from '../../languages/in-place.ts'
import type { Translate } from '../doc-files/words.ts'
import type { DataDifference, DataRule, OldSystemData } from './form.ts'
import { headLines, labelled, languageOf, minute, number, ruleName, shortCommit, slugOf, STILL, titleOf, Words } from './words.ts'

const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g
const ENTITY: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const html = (text: string): string => text.replace(CONTROLS, '').replace(/[&<>"']/g, (c) => ENTITY[c]!)
const STYLE = `
:root{color-scheme:light dark;--ink:#1d2527;--soft:#55636a;--line:#d5dcde;--ground:#fff;--box:#f3f6f6;--link:#0b6b5f}
@media (prefers-color-scheme:dark){:root{--ink:#e8edee;--soft:#a5b2b6;--line:#3a4548;--ground:#14191a;--box:#1e2527;--link:#6fd0c0}}
*{box-sizing:border-box}
body{margin:0;background:var(--ground);color:var(--ink);font:16px/1.55 system-ui,sans-serif}
main,header,footer{max-width:62rem;margin:0 auto;padding:1rem 1.25rem}
h1{font-size:1.6rem;line-height:1.25;margin:.5rem 0}h2{font-size:1.2rem;margin:2rem 0 .5rem}h3{font-size:1rem;margin:0}
a{color:var(--link)}a:focus-visible{outline:2px solid var(--link);outline-offset:2px}
dl{display:grid;grid-template-columns:minmax(9rem,14rem) 1fr;gap:.35rem 1rem;margin:.75rem 0}dt{color:var(--soft)}dd{margin:0;overflow-wrap:anywhere}
table{border-collapse:collapse;width:100%}th,td{text-align:start;vertical-align:top;padding:.45rem .6rem;border-bottom:1px solid var(--line);overflow-wrap:anywhere}th{color:var(--soft);font-weight:600}td.n,th.n{text-align:end}
.wide{overflow-x:auto}
article{border:1px solid var(--line);border-radius:.6rem;padding:.9rem 1.1rem;margin:.8rem 0;break-inside:avoid}article:target{outline:2px solid var(--link)}
.said{white-space:pre-wrap;overflow-wrap:anywhere}.rule{margin:.35rem 0 .6rem}.careful{margin:.35rem 0 .6rem;padding-inline-start:.7rem;border-inline-start:3px solid var(--link)}
ul{margin:0;padding-inline-start:1.1rem}article dl{font-size:.92rem;margin:.4rem 0 0}
code{font:.88em ui-monospace,monospace;overflow-wrap:anywhere}
footer{color:var(--soft);font-size:.85rem;border-top:1px solid var(--line);margin-top:2rem}
@media (max-width:40rem){dl{grid-template-columns:1fr;gap:0}dd{margin-bottom:.5rem}}
@media print{a{color:inherit}main,header,footer{max-width:none}}
`

interface Page {
  path: string
  title: string
  body: string
}

/** The folder names of the areas: "012-late-payment". */
const fileOf = (name: string, nth: number, all: number): string => {
  const slug = slugOf(name)
  return `areas/${String(nth + 1).padStart(String(all).length, '0')}${slug ? `-${slug}` : ''}.html`
}

export const pagesOf = (data: OldSystemData, t: Translate): Uint8Array<ArrayBuffer> => onPaper(data, (held) => zipOf(held, t))

function zipOf(data: OldSystemData, t: Translate): Uint8Array<ArrayBuffer> {
  const w = new Words(t)
  const title = titleOf(data, t)
  const language = languageOf(data)
  /** A text of a person, an agent or a file: in its own language and direction, with its line breaks. */
  const said = (text: string): string => `<span${language.startsWith('en') ? '' : ` lang="${html(language)}"`} dir="auto" class="said">${html(text)}</span>`
  const files = new Map(data.areas.map((a, i) => [a.id, fileOf(a.name, i, data.areas.length)]))
  const titles = new Map(data.areas.map((a) => [a.id, a.title]))
  const rules = new Map(data.rules.map((r) => [r.id, r]))

  const link = (l: { repository: string; path: string; from: number; to: number; commit: string | null; url: string | null }) => {
    const place = `<code>${html(`${data.repositories.length > 1 ? `${l.repository}, ` : ''}${w.place(l)}`)}</code>`
    const at = l.commit === null ? '' : ` <code>${html(shortCommit(l.commit))}</code>`
    return `<li>${l.url && /^https?:\/\//.test(l.url) ? `<a href="${html(l.url)}">${place}</a>` : place}${at}</li>`
  }
  const facts = (rows: ReadonlyArray<readonly [string, string]>) => {
    const some = rows.filter(([, value]) => value !== '')
    return some.length === 0 ? '' : `<dl>${some.map(([label, value]) => `<dt>${html(label)}</dt><dd>${value}</dd>`).join('')}</dl>`
  }
  const list = (items: readonly string[]) => (items.length === 0 ? '' : `<ul>${items.join('')}</ul>`)
  const by = (who: string | null, at: string) => html([...(who === null ? [] : [who]), minute(at)].join(', '))

  const careful = (r: DataRule): string[] => w.codeToday(r).map(said)

  const ruleHtml = (r: DataRule, home: string) => `<article id="${r.id}"><h3>${html(ruleName(r))}</h3><p class="rule">${said(r.text)}</p>${careful(r).map((words) => `<p class="careful"><strong>${html(labelled(t('specs.codeToday.label')))}</strong>${words}</p>`).join('')}${facts([
    [t('specs.oldSystemFiles.file.column.heading'), r.heading ? said(r.heading) : ''],
    [t('specs.oldSystemFiles.file.column.state'), `${html(w.stateOf(r))}${r.confirmed ? `, ${by(r.confirmed.by, r.confirmed.at)}` : ''}`],
    [t('specs.oldSystemFiles.file.column.otherwise'), list(r.otherwise.map((o) => `<li>${by(o.by, o.at)}: ${said(w.otherwise(o))}</li>`))],
    [t('specs.oldSystemFiles.file.column.reason'), r.reason ? said(r.reason) : ''],
    [t('specs.oldSystemFiles.file.column.kind'), html(w.kind(r.kind))],
    [t('specs.oldSystemFiles.file.column.code'), list(r.code.map(link))],
    [t('specs.oldSystemFiles.file.column.readText'), r.codeRead?.text ? said(r.codeRead.text) : ''],
    [t('specs.oldSystemFiles.file.column.readCode'), list((r.codeRead?.code ?? []).map(link))],
    [t('specs.oldSystemFiles.file.column.checked'), html(w.checked(r))],
    [t('specs.oldSystemFiles.file.column.handbook'), `${html(w.handbook(r))}${r.handbook?.quote ? `<br>${said(r.handbook.quote)}` : ''}`],
    [t('specs.oldSystemFiles.file.column.differs'), list(r.differences.map((n) => `<li><a href="${home}differences.html#d${n}">${html(w.difference(data.differences[n - 1]!.kind))}</a></li>`))],
    [t('specs.oldSystemFiles.file.column.sources'), html(w.sources(r))],
    [t('specs.oldSystemFiles.file.column.tests'), list(r.tests.map((c) => `<li>${html(c.key)} ${said(c.title)}</li>`))],
  ])}</article>`

  const differenceHtml = (d: DataDifference) => {
    const rule = d.rule === null ? undefined : rules.get(d.rule)
    return `<article id="d${d.number}"><h3>${d.number}. ${html(w.difference(d.kind))}</h3>${facts([
      [t('specs.oldSystemFiles.file.column.question'), d.title ? said(d.title) : ''],
      [t('specs.oldSystemFiles.file.column.id'), rule ? `<a href="${files.get(rule.area)}#${rule.id}">${html(ruleName(rule))}</a>` : ''],
      [t('specs.oldSystemFiles.file.column.area'), d.area ? html(titles.get(d.area) ?? '') : ''],
      [t('specs.oldSystemFiles.file.column.today'), d.today.text ? said(d.today.text) : ''],
      [t('specs.oldSystemFiles.file.column.since'), d.today.changed ? said(w.since(d, rule)) : ''],
      [t('specs.oldSystemFiles.file.column.codeToday'), rule ? careful(rule).join('<br>') : ''],
      [t('specs.oldSystemFiles.file.column.code'), list(d.today.code.map(link))],
      [t('specs.oldSystemFiles.file.column.quote'), d.leftOut ? html(t('specs.oldSystemFiles.file.leftOut')) : d.handbook[0]?.quote ? said(d.handbook[0].quote) : ''],
      [t('specs.oldSystemFiles.file.column.handbook'), list(d.handbook.map((h) => `<li>${html(w.passage(h))}</li>`))],
      [t('specs.oldSystemFiles.file.column.amount'), d.amount === null ? '' : number(d.amount)],
      [t('specs.oldSystemFiles.file.column.decision'), `${html(w.decision(d))}${d.decision ? `, ${by(d.decision.by, d.decision.at)}` : ''}${d.decision?.reason ? `<br>${said(d.decision.reason)}` : ''}`],
      [t('specs.oldSystemFiles.file.column.openPoint'), d.openPoint === null ? '' : String(d.openPoint)],
    ])}</article>`
  }

  const table = (head: ReadonlyArray<{ title: string; isNumber?: boolean }>, rows: ReadonlyArray<readonly string[]>) =>
    `<div class="wide"><table><thead><tr>${head.map((h) => `<th scope="col"${h.isNumber ? ' class="n"' : ''}>${html(h.title)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${head[i]!.isNumber ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`

  const areas = table(
    [
      { title: t('specs.oldSystemFiles.file.column.area') },
      { title: t('specs.oldSystemFiles.file.column.version'), isNumber: true },
      { title: t('specs.oldSystemFiles.file.column.rules'), isNumber: true },
      { title: t('specs.oldSystemFiles.file.column.confirmed'), isNumber: true },
      { title: t('specs.oldSystemFiles.file.column.differences'), isNumber: true },
    ],
    data.areas.map((a) => [`<a href="${files.get(a.id)}">${html(a.title)}</a>`, number(a.version), number(a.rules), number(a.confirmed), number(a.differences)]),
  )
  const graded = data.sample?.grades ?? []
  const pages: Page[] = [
    {
      path: 'index.html',
      title,
      body: [
        `<dl>${headLines(data, t).map(({ label, text }) => `<dt>${html(label)}</dt><dd>${html(text)}</dd>`).join('')}</dl>`,
        `<h2>${html(t('specs.oldSystemFiles.file.sheet.areas'))}</h2>${areas}`,
        `<h2>${html(t('specs.oldSystemFiles.file.proof'))}</h2><ul><li><a href="differences.html">${html(t('specs.oldSystemFiles.file.sheet.differences'))}</a></li><li><a href="sample.html">${html(t('specs.oldSystemFiles.file.sheet.sample'))}</a></li></ul>`,
      ].join(''),
    },
    ...data.areas.map((a): Page => ({ path: files.get(a.id)!, title: a.title, body: data.rules.filter((r) => r.area === a.id).map((r) => ruleHtml(r, '../')).join('') })),
    {
      path: 'differences.html',
      title: t('specs.oldSystemFiles.file.sheet.differences'),
      body: data.differences.length === 0 ? `<p>${html(t('specs.oldSystemFiles.file.noDifferences'))}</p>` : data.differences.map(differenceHtml).join(''),
    },
    {
      path: 'sample.html',
      title: t('specs.oldSystemFiles.file.sheet.sample'),
      body:
        graded.length === 0
          ? `<p>${html(data.sample && data.sample.endedAt === null ? t('specs.oldSystemFiles.file.sampleOpen') : t('specs.oldSystemFiles.file.noSample'))}</p>`
          : table(
              [
                { title: t('specs.oldSystemFiles.file.column.number'), isNumber: true },
                { title: t('specs.oldSystemFiles.file.column.text') },
                { title: t('specs.oldSystemFiles.file.column.area') },
                { title: t('specs.oldSystemFiles.file.column.answer') },
                { title: t('specs.oldSystemFiles.file.column.gradedBy') },
              ],
              graded.flatMap((g) => g.answers.map((a) => [number(g.place), `${g.ref ? `${html(g.ref)} ` : ''}${said(g.text)}`, said(g.area), `${html(w.answer(a.answer))}${a.right ? `<br>${said(a.right)}` : ''}`, by(a.by, a.at)])),
            ),
    },
  ]

  const zip: Zippable = {}
  for (const page of pages) {
    const home = page.path.includes('/') ? '../' : ''
    const isIndex = page.path === 'index.html'
    zip[page.path] = [
      strToU8(
        [
          '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
          `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><meta name="referrer" content="no-referrer">`,
          `<title>${html(isIndex ? title : `${page.title}, ${title}`)}</title><style>${STYLE}</style></head><body>`,
          `<header>${isIndex ? '' : `<nav><a href="${home}index.html">${html(title)}</a></nav>`}<h1>${html(page.title)}</h1></header><main>${page.body}</main>`,
          `<footer>${html(t('specs.oldSystemFiles.file.head.made'))}: ${html(minute(data.madeAt))}. ${html(t('specs.oldSystemFiles.file.head.check'))}: <code>${data.check}</code></footer></body></html>\n`,
        ].join(''),
      ),
      { level: 6, mtime: STILL },
    ]
  }
  return zipSync(zip) as Uint8Array<ArrayBuffer>
}
