/**
 * The threat model of Studio, the Runtime and the packages (SHP-4, #1440): docs/security/agents-threat-model.md.
 *
 * A page about security is worth something as long as it is true. So each threat has to say who tries it, what
 * holds it back, what is left and who owns it; each has a test, or names the issue that still builds something; and
 * each test that it names has to exist under this name. Each attack of the folders `security` stands at the threat
 * that it tries. What the text says is for people to judge.
 */

import { describe, expect, it } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { renderMermaidSVG } from 'beautiful-mermaid'
import { AREA_PARTS } from '../../packages/agent-spec/src/parts/area-parts.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const PAGE = 'docs/security/agents-threat-model.md'

/** The issues of the plans #1351, #1959 and #2112: how many each epic has. Of the last one, those that own a threat. */
const PLAN: Record<string, number> = {
  ...{ AFD: 5, PKG: 6, RTM: 10, GTW: 8, ONT: 8, KDL: 5, STU: 12, ADK: 7, EVL: 4, TMS: 2, CNS: 5, SHP: 6 },
  ...{ ORG: 4, CHN: 5, MEM: 4, BAS: 3, SBX: 4, OBS: 6, DAT: 6, FIL: 9, CNX: 13, QUA: 6, OPN: 5, MDL: 4, KBS: 10, CHT: 6, SAF: 8, LIB: 5, FIN: 5, FLW: 10, HST: 2 },
  ...{ TOL: 5, REM: 4, STP: 7, TLK: 3, GRD: 7, BLD: 11, END: 5, APP: 4 },
}
const FIELDS = ['Who', 'Holds it back', 'Tested by', 'Not there yet', 'Left', 'Owner']
const PROOF = /\[[a-z-]+\]\(([^)]+)\) "([^"]*(?:"[^";]*"[^";]*)*)"/g

/** As the page and its links write a path, on every system. */
const slashed = (path: string): string => path.replaceAll('\\', '/')

/** The text of a file, an empty one for a folder. */
const read = (path: string): string | undefined => {
  const at = join(ROOT, path)
  if (!existsSync(at)) return undefined
  return statSync(at).isDirectory() ? '' : readFileSync(at, 'utf8')
}

interface Threat {
  id: string
  title: string
  fields: Map<string, string>
}

function threatsOf(page: string): Threat[] {
  const body = page.split('\n## The threats\n')[1]?.split('\n## ')[0] ?? ''
  return body.split('\n#### ').slice(1).map(part => {
    const [head = '', ...lines] = part.split('\n')
    const fields = new Map<string, string>()
    for (const line of lines) {
      const field = line.match(/^- \*\*([^*]+):\*\* (.+)$/)
      if (field) fields.set(field[1]!, field[2]!)
    }
    return { id: head.split('. ')[0]!, title: head.slice(head.indexOf('. ') + 2), fields }
  })
}

const rowsOf = (page: string, letter: string): string[] => [...page.matchAll(new RegExp(`^\\| (${letter}\\d+) \\|`, 'gm'))].map(m => m[1]!)

export function problemsOf(page: string, fileOf: (path: string) => string | undefined = read): string[] {
  const problems: string[] = []
  const attackers = new Set(rowsOf(page, 'A'))
  const threats = threatsOf(page)
  if (threats.length === 0) problems.push('the page has no threats')
  const seen = new Set<string>()
  const attacked = new Set<string>()
  for (const { id, title, fields } of threats) {
    const say = (text: string) => problems.push(`${id}: ${text}`)
    if (!/^[A-Z]\d+$/.test(id) || !title) say('the heading is not "<letter><number>. <what somebody tries>"')
    if (seen.has(id)) say('is there twice')
    seen.add(id)
    for (const name of fields.keys()) if (!FIELDS.includes(name)) say(`has a part "${name}" that no threat has`)
    for (const name of ['Who', 'Holds it back', 'Left', 'Owner']) if (!fields.get(name)?.trim()) say(`does not say "${name}"`)

    const who = fields.get('Who') ?? ''
    const named = who.match(/\bA\d+\b/g) ?? []
    if (named.length === 0 && !who.startsWith('nobody')) say('names no attacker')
    for (const attacker of named) attackers.has(attacker) ? attacked.add(attacker) : say(`names the attacker ${attacker}, who is not in the table`)

    const tested = fields.get('Tested by')
    const missing = fields.get('Not there yet')
    if (!tested && !missing) say('has neither a test nor something that is not there yet')
    if (missing && !/\b[A-Z]{3}-\d+\b/.test(missing)) say('does not say which issue builds what is not there yet')
    if (tested) {
      const proofs = [...tested.matchAll(PROOF)]
      if (proofs.length === 0 || tested.replace(PROOF, '').replace(/[;\s]/g, '') !== '') say('"Tested by" is not a list of [file](path) "name of the test"')
      for (const [, link = '', name = ''] of proofs) {
        const path = slashed(join(dirname(PAGE), link))
        const text = fileOf(path)
        if (text === undefined) say(`its test ${path} is gone`)
        else if (!text.includes(name)) say(`${path} has no test "${name}"`)
      }
    }
    for (const owner of (fields.get('Owner') ?? '').split(', ')) if (!/^[A-Z]{3}-\d+$/.test(owner)) say(`the owner "${owner}" is not an issue`)
  }
  for (const attacker of attackers) if (!attacked.has(attacker)) problems.push(`${attacker} attacks nothing`)
  for (const code of new Set(page.match(/\b[A-Z]{3}-\d+\b/g) ?? [])) {
    const [epic = '', number = ''] = code.split('-')
    if (!(Number(number) >= 1 && Number(number) <= (PLAN[epic] ?? 0))) problems.push(`${code} is not an issue of the plans #1351 and #1959`)
  }
  for (const [, target = ''] of page.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
    if (!/^https?:/.test(target) && fileOf(slashed(join(dirname(PAGE), target))) === undefined) problems.push(`the link ${target} leads nowhere`)
  }
  const diagram = page.match(/```mermaid\n([\s\S]*?)```/)?.[1]
  try {
    renderMermaidSVG(diagram ?? '')
  } catch (error) {
    problems.push(`the diagram cannot be drawn: ${(error as Error).message}`)
  }
  return problems
}

const FOLDERS = ['packages/agent-runtime/security', 'apps/agent-runtime/security']
/** The attacks in a real browser stand with the other tests of the Console. */
const IN_A_BROWSER = 'apps/agent-console/e2e/attacks.e2e.ts'

/** The names of the attack tests, with their files. A test begins with the number of its threat, or with "the" or "after" when it is about the tests. */
export function attacksIn(text: string): string[] {
  return [...text.matchAll(/^\s*(?:test|it)\((['"`])((?:\\.|(?!\1).)*)\1/gm)].map(m => m[2]!)
}

export function attackProblems(page: string, files: Record<string, string>): string[] {
  const problems: string[] = []
  const threats = new Map(threatsOf(page).map(threat => [threat.id, threat.fields.get('Tested by') ?? '']))
  let attacks = 0
  for (const [path, text] of Object.entries(files)) {
    for (const name of attacksIn(text)) {
      if (/^(?:the|after) /.test(name)) continue
      attacks++
      const id = name.split(' ')[0]!
      if (!threats.has(id)) problems.push(`${path}: "${name}" does not begin with a threat of the page`)
      else if (!threats.get(id)!.includes(`(../../${path}) "${name}"`)) problems.push(`${id} does not name its attack "${name}"`)
    }
  }
  const said = Number(page.match(/holds (\d+) attacks/)?.[1])
  if (said !== attacks) problems.push(`the page says ${said} attacks, and there are ${attacks}`)
  return problems
}

const FOR_CUSTOMERS = 'docs/agents/security.md'

/** What is left at a threat has to stand on the page for customers, with its number in brackets: (O1) or (O1, O4). */
export function customerProblems(page: string, forCustomers: string): string[] {
  const threats = threatsOf(page)
  const said = new Set([...forCustomers.matchAll(/\(([A-Z]\d+(?:, [A-Z]\d+)*)\)/g)].flatMap(m => m[1]!.split(', ')))
  const left = threats.filter(({ fields }) => fields.get('Left') !== 'Nothing that we know.').map(({ id }) => id)
  return [
    ...left.filter(id => !said.has(id)).map(id => `${FOR_CUSTOMERS} does not say what is left at ${id}`),
    ...[...said].filter(id => !threats.some(threat => threat.id === id)).map(id => `${FOR_CUSTOMERS} names ${id}, which is no threat`),
    ...[...said].filter(id => threats.some(threat => threat.id === id) && !left.includes(id)).map(id => `${FOR_CUSTOMERS} names ${id}, where nothing is left`),
  ]
}

/** The rows of "Before you switch on a part": the part, and what it opens. */
export const partsIn = (forCustomers: string): Map<string, string> =>
  new Map([...(forCustomers.split('\n## Before you switch on a part\n')[1] ?? '').split('\n## ')[0]!.matchAll(/^\| \[([^\]]+)\]\([^)]+\) \| ([^|]+) \| [^|]+ \|$/gm)].map(([, part, opens]) => [part!, opens!]))

/** Whoever turns a part of an area on reads first what it opens: with the number of what is left, or that it is nothing new. */
export function partProblems(forCustomers: string, parts: readonly string[]): string[] {
  const rows = partsIn(forCustomers)
  return [
    ...parts.filter(part => !rows.has(part)).map(part => `${FOR_CUSTOMERS} does not say what the part "${part}" opens`),
    ...[...rows.keys()].filter(part => !parts.includes(part)).map(part => `${FOR_CUSTOMERS} names the part "${part}", which is none`),
    ...[...rows].filter(([, opens]) => !/^Nothing new\./.test(opens) && !/\([A-Z]\d+(?:, [A-Z]\d+)*\)$/.test(opens)).map(([part]) => `the part "${part}" has no number of what is left, and does not say "Nothing new."`),
  ]
}

describe('the threat model of the agents', () => {
  const page = read(PAGE)!

  it('says for each threat who, what holds it back, which test proves it, what is left and who owns it', () => {
    expect(problemsOf(page)).toEqual([])
  })

  it('has the attacks that SHP-4 asks for', () => {
    expect(threatsOf(page).length).toBeGreaterThanOrEqual(40)
    expect(rowsOf(page, 'A').length).toBe(9)
  })

  it('has everything that is left on the page for customers too, in plain words', () => {
    const forCustomers = read(FOR_CUSTOMERS)!
    expect(customerProblems(page, forCustomers)).toEqual([])
    expect(forCustomers).toContain('The limits are the size of the damage')
    for (const [, target = ''] of forCustomers.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) expect(read(slashed(join(dirname(FOR_CUSTOMERS), target))), target).toBeDefined()
  })

  it('sees what the page for customers leaves out, and what it makes up', () => {
    expect(customerProblems(page, '(O1, X9) and (L2)').slice(-2)).toEqual([`${FOR_CUSTOMERS} names X9, which is no threat`, `${FOR_CUSTOMERS} names L2, where nothing is left`])
    expect(customerProblems(page, '')).toContain(`${FOR_CUSTOMERS} does not say what is left at O1`)
  })

  it('says for each part of an area what it opens, before somebody switches it on', () => {
    expect(partProblems(read(FOR_CUSTOMERS)!, Object.values(AREA_PARTS).map(({ title }) => title.en))).toEqual([])
  })

  it('sees a part that nobody has thought about, and one that is gone', () => {
    const table = '\n## Before you switch on a part\n\n| [Files](files.md) | A file from outside (N5) | A program |\n| [Old](old.md) | Something | Nothing |\n\n## Next\n\n| [Chat](chat.md) | Later (O1) | Nothing |\n'
    expect(partProblems(table, ['Files', 'Chat'])).toEqual([`${FOR_CUSTOMERS} does not say what the part "Chat" opens`, `${FOR_CUSTOMERS} names the part "Old", which is none`, 'the part "Old" has no number of what is left, and does not say "Nothing new."'])
  })

  it('names each attack test at the threat that it tries', () => {
    const files = FOLDERS.filter(folder => existsSync(join(ROOT, folder))).flatMap(folder => readdirSync(join(ROOT, folder)).filter(name => name.endsWith('.integration.ts')).map(name => `${folder}/${name}`))
    expect(attackProblems(page, Object.fromEntries([...files, IN_A_BROWSER].map(path => [path, read(path)!])))).toEqual([])
  })

  it('sees an attack that no threat names', () => {
    const text = '\n## The threats\n\n#### O1. A letter\n\n- **Tested by:** [attack](../../a/x.integration.ts) "O1 a letter"\n\n## Attack tests\n\nThe folder holds 1 attacks.\n'
    const file = `test('O1 a letter', () => {})\ntest('the world is right', () => {})\n`
    expect(attackProblems(text, { 'a/x.integration.ts': file })).toEqual([])
    expect(attackProblems(text, { 'a/x.integration.ts': `${file}test('O1 another', () => {})\ntest("X9 what", () => {})\n` })).toEqual(['O1 does not name its attack "O1 another"', 'a/x.integration.ts: "X9 what" does not begin with a threat of the page', 'the page says 1 attacks, and there are 3'])
  })

  it('is found from the pages that somebody reads first', () => {
    for (const path of ['docs/security/threat-model.md', 'docs/agents/runtime.md']) expect(read(path)?.includes('agents-threat-model.md'), path).toBe(true)
  })

  describe('a page that is no longer true', () => {
    const threat = '\n## The threats\n\n#### O1. A letter gives an order\n\n- **Who:** A1\n- **Holds it back:** The list of tools.\n- **Tested by:** [step](../../packages/step.test.ts) "says "no" to it"; [step](../../packages/step.test.ts) "another"\n- **Left:** Small amounts.\n- **Owner:** GTW-1, SHP-3\n'
    const good = `| # | Who |\n| --- | --- |\n| A1 | Somebody outside |\n\n\`\`\`mermaid\nflowchart LR\n  a["A"] --> b["B"]\n\`\`\`\n${threat}`
    const files: Record<string, string> = { 'packages/step.test.ts': `it('says "no" to it'); it('another')` }
    const check = (text: string) => problemsOf(text, path => files[path])

    it('is not said of one that is', () => expect(check(good)).toEqual([]))

    for (const [what, from, to, said] of [
      ['a test that somebody renamed', '"another"', '"the old name"', 'O1: packages/step.test.ts has no test "the old name"'],
      ['a test file that is gone', '[step](../../packages/step.test.ts) "another"', '[old](../../packages/old.test.ts) "another"', 'O1: its test packages/old.test.ts is gone'],
      ['words in place of a test', '; [step](../../packages/step.test.ts) "another"', ' and by hand', 'O1: "Tested by" is not a list of [file](path) "name of the test"'],
      ['no test and nothing missing', /- \*\*Tested by.*\n/, '', 'O1: has neither a test nor something that is not there yet'],
      ['something missing that nobody builds', /- \*\*Tested by.*\n/, '- **Not there yet:** the policies\n', 'O1: does not say which issue builds what is not there yet'],
      ['nothing left', '- **Left:** Small amounts.\n', '', 'O1: does not say "Left"'],
      ['an attacker that nobody knows', '- **Who:** A1', '- **Who:** A1, A7', 'O1: names the attacker A7, who is not in the table'],
      ['an attacker who does nothing', '| A1 | Somebody outside |', '| A1 | Somebody outside |\n| A2 | An employee |', 'A2 attacks nothing'],
      ['an owner who is no issue', 'GTW-1, SHP-3', 'GTW-1, the team', 'O1: the owner "the team" is not an issue'],
      ['an issue that the plan does not have', 'GTW-1, SHP-3', 'GTW-9', 'GTW-9 is not an issue of the plans #1351 and #1959'],
      ['a part with a wrong name', '- **Left:**', '- **Tested:** no\n- **Left:**', 'O1: has a part "Tested" that no threat has'],
    ] as const) it(what, () => expect(check(good.replace(from, to))).toContain(said))

    it('the same number twice', () => expect(check(good + threat.split('\n').slice(3).join('\n'))).toContain('O1: is there twice'))
    it('a diagram that cannot be drawn', () => expect(check(good.replace('flowchart LR', 'flowchrt')).join()).toContain('the diagram cannot be drawn'))
  })
})
