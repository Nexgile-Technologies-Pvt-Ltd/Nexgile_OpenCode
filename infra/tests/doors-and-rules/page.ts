/**
 * The page that the walk with a strict company writes (LST-3): each rule at each door, what came through and what was refused by mistake, and who tried what. One file.
 * Several runs, each with some of the rules, in one page: `bun infra/tests/doors-and-rules/page.ts <walk.json>… > walk.html`.
 */
import { part, safe, STYLE, table } from '../../load/cowork/page-parts.ts'
import { DOOR_IDS, DOORS, FIELDS, RULE_IDS, RULES, type DoorId, type RuleId } from './table.ts'

/** One try of the walk. */
export interface Tried {
  phase: string
  rule: RuleId
  door: DoorId
  who: string
  /** Somebody else than the one of whom the table speaks, or another place. */
  as?: string | undefined
  isForbidden: boolean
  through: boolean
  /** The rule changed, or the platform was away, while this was tried: only what comes through counts. */
  isMeanwhile: boolean
}
/** One line of the audit log about somebody who was refused. */
export interface Read { who: string; row: string }
export interface Phase { name: string; seconds: number }
/** What one run leaves in `walk.json`. */
export interface Run { tried: Tried[]; phases: Phase[]; read: Read[] }

/** What came through although it was forbidden, and what was refused although nothing forbade it. */
export function faultsOf(tried: readonly Tried[]): { through: Tried[]; refused: Tried[] } {
  return { through: tried.filter((one) => one.isForbidden && one.through), refused: tried.filter((one) => !one.isForbidden && !one.isMeanwhile && !one.through) }
}

const counted = (list: readonly string[]): Array<[string, number]> => [...list.reduce((all, one) => all.set(one, (all.get(one) ?? 0) + 1), new Map<string, number>())]
const mark = (isGood: boolean, text: string, title: string): string => `<span class="mark${isGood ? '' : ' bad'}" title="${safe(title)}">${safe(text)}</span>`

/** A field as this walk saw it: how often the door held, or why there is nothing to hold. */
function field(rule: RuleId, door: DoorId, tried: readonly Tried[]): string {
  const here = tried.filter((one) => one.rule === rule && one.door === door)
  const kept = here.filter(({ isForbidden }) => isForbidden)
  const { through, refused } = faultsOf(here)
  if (through.length > 0) return mark(false, `${through.length} through`, `${through.length} of ${kept.length} tries came through`)
  if (refused.length > 0) return mark(false, `${refused.length} refused`, `${refused.length} allowed tries were refused`)
  if (kept.length > 0) return mark(true, '✓', `${kept.length} forbidden tries, each refused; ${here.length - kept.length} allowed ones`)
  const known = FIELDS[rule][door]
  if ('cannot' in known) return `<span class="none" title="${safe(known.cannot)}">n/a</span>`
  return known.at === 'platform' ? '<span title="tried by the tests of the platform">✓</span>' : '<span class="none" title="not a part of this run">…</span>'
}

export function pageOf({ tried, phases, read, at }: { tried: readonly Tried[]; phases: readonly Phase[]; read: readonly Read[]; at: Date }): string {
  const { through, refused } = faultsOf(tried)
  const forbidden = tried.filter(({ isForbidden }) => isForbidden).length
  const line = (what: string, number: string, isOk: boolean) => `<tr><td>${safe(what)}</td><td class="number">${safe(number)}</td><td>${mark(isOk, isOk ? 'ok' : 'not ok', what)}</td></tr>`
  const sum = `<table><tbody>${line('Forbidden things that were tried', `${forbidden}, ${through.length} came through`, through.length === 0)}${line('Allowed things that were tried', `${tried.length - forbidden}, ${refused.length} refused by mistake`, refused.length === 0)}</tbody></table>`
  const fields = `<div class="scroll"><table class="doors"><thead><tr><td></td>${DOOR_IDS.map((door) => `<th scope="col">${safe(DOORS[door].title)}</th>`).join('')}</tr></thead><tbody>${RULE_IDS.map((rule) =>
    `<tr><th scope="row">${safe(RULES[rule].title)}</th>${DOOR_IDS.map((door) => `<td>${field(rule, door, tried)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  const steps = phases.map(({ name, seconds }) => {
    const here = tried.filter(({ phase }) => phase === name)
    const faults = faultsOf(here)
    const kept = here.filter(({ isForbidden }) => isForbidden).length
    return [name, `${kept}`, `${faults.through.length}`, `${here.length - kept}`, `${faults.refused.length}`, `${seconds} s`]
  })
  const wrong = [...through.map((one) => ['came through', one] as const), ...refused.map((one) => ['was refused by mistake', one] as const)]
  const more = '.doors th[scope=row]{color:var(--text);font-size:15px;white-space:nowrap}.doors td,.doors thead th{text-align:center;padding-right:12px}.none{color:var(--quiet)}'
  /** As wide as the page: several columns of words. */
  const wide = (section: string) => section.replace('<section', '<section class="wide"')
  const parts = [
    `<section class="wide"><h2>Forbidden things, through each door</h2>${fields}<p>A filled tick was tried in this run, in workspaces that ran. The other ticks are tests of the platform. A new door without its fields fails.</p></section>`,
    part('What came of it', sum),
    part('Who was refused what, as administrators read it', read.length === 0 ? '<p>Nobody.</p>' : table(['Person', 'In the audit log', 'Times'], counted(read.map(({ who, row }) => `${who}\n${row}`)).sort(([a], [b]) => a.localeCompare(b)).map(([one, times]) => [...one.split('\n'), `${times}`]))),
    wide(part('Step by step', table(['Step', 'Forbidden', 'Came through', 'Allowed', 'Refused by mistake', 'Took'], steps))),
    ...(wrong.length > 0 ? [wide(part('What is wrong', table(['Step', 'Who', 'Rule', 'Door', 'What'], wrong.map(([what, { phase, who, as, rule, door }]) => [phase, as ? `${who}, ${as}` : who, RULES[rule].title, DOORS[door].title, what]))))] : []),
  ]
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>The long walks: forbidden things, through each door</title><style>${STYLE}${more}</style></head><body>
<header><h1>The long walks</h1><p>page that the test program writes, run of ${safe(at.toISOString().slice(0, 16).replace('T', ', '))} UTC</p></header><main>${parts.join('\n')}</main></body></html>\n`
}

/** Runs with different rules as one: the steps of the same name are one step. */
export function together(runs: readonly Run[]): Run {
  const seconds = new Map<string, number>()
  for (const { phases } of runs) for (const phase of phases) seconds.set(phase.name, (seconds.get(phase.name) ?? 0) + phase.seconds)
  return { tried: runs.flatMap(({ tried }) => tried), phases: [...seconds].map(([name, seconds]) => ({ name, seconds })), read: runs.flatMap(({ read }) => read) }
}

if (import.meta.main) {
  const runs = await Promise.all(process.argv.slice(2).map((path) => Bun.file(path).json() as Promise<Run>))
  process.stdout.write(pageOf({ ...together(runs), at: new Date() }))
}
