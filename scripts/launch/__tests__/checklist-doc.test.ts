/**
 * OPS-10 step 5: docs/launch/checklist.md is written from `CHECKS` (`bun run launch:check --write-docs`), and `CHECKS`
 * holds every condition of the epic's production-launch gate (#376) and the GA criteria of step 6.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from '../check'
import { CHECKLIST_DOC, renderChecklist } from '../checklist-doc'
import { CHECKS } from '../gate'
import { parseSignoffs, SignoffBook } from '../signoffs'
import { DEFERRED_SECTIONS, STAGES } from '../types'

const range = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1).padStart(2, '0')}`)

describe('docs/launch/checklist.md', () => {
  test('is the render of CHECKS (run `bun run launch:check --write-docs` after changing gate.ts)', () => {
    expect(readFileSync(join(REPO_ROOT, CHECKLIST_DOC), 'utf8')).toBe(renderChecklist())
  })

  test('has one table row per check', () => {
    const rows = renderChecklist().split('\n').filter((l) => /^\| (G|S|P|GA)\d{2} \|/.test(l))
    expect(rows.map((l) => l.split(' | ')[0]!.slice(2))).toEqual(CHECKS.map((c) => c.id).sort((a, b) => order(a) - order(b)))
  })

  test("its example sign-off line is one the parser accepts", () => {
    const line = /```\n(- \[x\] .+)\n```/.exec(renderChecklist())![1]!.replace('<name>', 'Aryan').replace('<link to the private record>', 'https://drive.example/private/x')
    const [parsed] = parseSignoffs(line)
    const check = CHECKS.find((c) => c.id === parsed!.id)!
    expect(new SignoffBook('docs/launch/cloud.md', line, new Date('2027-01-21T00:00:00Z')).answer(check.id, check.signoffs![0]!).outcome).toBe('pass')
  })
})

const GROUPS = ['G', 'S', 'GA', 'P']
const order = (id: string) => GROUPS.indexOf(/^[A-Z]+/.exec(id)![0]) * 100 + Number(id.replace(/^[A-Z]+/, ''))

describe('CHECKS', () => {
  test("every condition of the epic's gate and the GA criteria, once each, in order", () => {
    expect(CHECKS.map((c) => c.id)).toEqual([...range('G', 22), ...range('S', 6), ...range('P', 4), ...range('GA', 7)])
  })

  test('each check names its condition, owners, products, stage and how it is checked', () => {
    for (const c of CHECKS) {
      expect({ id: c.id, ok: c.title.length > 10 && c.issues.length > 0 && c.products.length > 0 && STAGES.includes(c.from) && c.how.length > 10 }).toEqual({ id: c.id, ok: true })
      // A manual row is signed off; an automatic row runs
      if (c.kind === 'manual') expect({ id: c.id, signoffs: (c.signoffs?.length ?? 0) > 0 }).toEqual({ id: c.id, signoffs: true })
      else expect({ id: c.id, run: typeof c.run }).toEqual({ id: c.id, run: 'function' })
      const labels = (c.signoffs ?? []).map((s) => s.label.toLowerCase())
      expect(new Set(labels).size).toBe(labels.length)
    }
  })

  test('the items parked on #580 (OPS-10, #422): each names a section of the issue and what waits there, at most once a section', () => {
    for (const c of CHECKS) {
      for (const d of c.deferred ?? []) expect({ id: c.id, section: d.section in DEFERRED_SECTIONS, what: d.what.length > 8 }).toEqual({ id: c.id, section: true, what: true })
      const sections = (c.deferred ?? []).map((d) => d.section)
      expect({ id: c.id, sections: new Set(sections).size }).toEqual({ id: c.id, sections: sections.length })
    }
    // the rows that wait for nothing on #580: the plan's own issues, CI on main, the ADRs, and the paid and GA rows the owner decides
    expect(CHECKS.filter((c) => !c.deferred?.length).map((c) => c.id)).toEqual(['G01', 'G02', 'G20', 'S01', 'P01', 'P03', 'P04', 'GA03', 'GA04'])
  })

  test('the stage of each group: G and S before the closed beta, GA at GA, P before the first paying customer', () => {
    for (const c of CHECKS) {
      const expected = /^GA/.test(c.id) ? 'ga' : /^P/.test(c.id) ? 'paid' : 'closed-beta'
      expect({ id: c.id, from: c.from }).toEqual({ id: c.id, from: expected })
    }
    expect(CHECKS.filter((c) => c.products.length === 1 && c.products[0] === 'specs').map((c) => c.id)).toEqual(range('S', 6))
    expect(CHECKS.filter((c) => c.products.length === 1 && c.products[0] === 'cloud').map((c) => c.id)).toEqual(['G01', 'GA02'])
  })
})
