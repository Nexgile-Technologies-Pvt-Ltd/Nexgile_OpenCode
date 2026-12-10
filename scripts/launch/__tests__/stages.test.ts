/**
 * OPS-10 steps 6 and 7: docs/launch/cloud.md and specs.md each have one "Current stage" line naming a stage, a line
 * for every sign-off `CHECKS` asks of the product, the pause rules, and a History table; beta-onboarding.md has its
 * sections. The parser behind them is tested on its own.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseSignoffs, SIGNOFF_FILES } from '../signoffs'
import { LAUNCH_STAGES, missingSignoffLines, readCurrentStage, signoffTemplate, stageToCheck } from '../stages'
import { PRODUCTS } from '../types'

const ROOT = join(import.meta.dir, '..', '..', '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

describe('readCurrentStage', () => {
  test('reads the one "Current stage" line, with or without backticks', () => {
    expect(readCurrentStage('# Cloud\n\nCurrent stage: closed-beta\n')).toEqual({ ok: true, stage: 'closed-beta' })
    expect(readCurrentStage('Current stage: `internal`')).toEqual({ ok: true, stage: 'internal' })
    expect(LAUNCH_STAGES).toEqual(['internal', 'closed-beta', 'open-beta', 'ga', 'paid'])
  })

  test('refuses a missing file, no line, two lines and an unknown stage, naming the file', () => {
    expect(readCurrentStage(null, 'docs/launch/cloud.md')).toEqual({ ok: false, problem: 'docs/launch/cloud.md does not exist' })
    expect(readCurrentStage('# Cloud', 'docs/launch/cloud.md')).toEqual({ ok: false, problem: 'docs/launch/cloud.md has no "Current stage: <stage>" line' })
    expect(readCurrentStage('Current stage: ga\nCurrent stage: paid', 'f.md')).toEqual({ ok: false, problem: 'f.md has 2 "Current stage" lines; keep one' })
    expect(readCurrentStage('Current stage: beta', 'f.md')).toEqual({ ok: false, problem: 'f.md: "beta" is not a stage (internal, closed-beta, open-beta, ga, paid)' })
  })

  test('after launch the current stage is the one checked; internal has nothing to check', () => {
    expect(stageToCheck('internal')).toBeNull()
    expect(stageToCheck('open-beta')).toBe('open-beta')
  })
})

describe('the sign-off template', () => {
  test('one unticked line per sign-off of the product, which the sign-off parser reads back', () => {
    const cloud = signoffTemplate('cloud')
    expect(cloud).toContain('- [ ] G08 Pen test retest letter')
    expect(cloud).toContain('- [ ] GA06 On-call rota has at least 3 people')
    expect(cloud.some((l) => / S0\d /.test(l))).toBe(false)
    expect(signoffTemplate('specs')).toContain('- [ ] S05 Specs retest letter')
    const parsed = parseSignoffs(cloud.join('\n'))
    expect(parsed.map((l) => `- [ ] ${l.id} ${l.label}`)).toEqual(cloud)
    expect(parsed.every((l) => !l.checked)).toBe(true)
  })

  test('a ticked, dated line counts as the line; a label of another row does not', () => {
    const lines = signoffTemplate('cloud').filter((l) => !l.includes('G08'))
    expect(missingSignoffLines('cloud', lines.join('\n'))).toEqual(['- [ ] G08 Pen test retest letter'])
    expect(missingSignoffLines('cloud', [...lines, '- [x] G08 pen test retest letter. (checked by A, 2027-01-10, #1)'].join('\n'))).toEqual([])
    expect(missingSignoffLines('cloud', [...lines, '- [ ] G10 Pen test retest letter'].join('\n'))).toEqual(['- [ ] G08 Pen test retest letter'])
  })
})

describe('docs/launch', () => {
  for (const product of PRODUCTS) {
    const file = SIGNOFF_FILES[product]
    test(`${file}: a valid current stage, every sign-off line, the history`, () => {
      const text = read(file)
      expect(readCurrentStage(text, file)).toMatchObject({ ok: true })
      expect(missingSignoffLines(product, text)).toEqual([])
      expect(text).toContain('## History')
      expect(text).toMatch(/\| Date \| Change \| Record \|/)
    })
  }

  test('cloud.md has the stages with their limits, the GA criteria, the stage change and the pause rules', () => {
    const text = read('docs/launch/cloud.md')
    for (const stage of LAUNCH_STAGES) expect(text).toContain(`(\`${stage}\`)`)
    expect(text).toContain('10 organisations, 50 people, `PLATFORM_MAX_RUNNING_RUNNERS` 20 or less')
    expect(text).toContain('100 organisations, at most 25 new a week')
    expect(text).toContain('### GA criteria')
    expect(text).toContain('## Changing stage')
    const pausing = text.slice(text.indexOf('## Pausing'), text.indexOf('## Sign-offs'))
    expect(pausing).toContain('cross-tenant exposure')
    expect(pausing).toContain('severity 1 incident that lasts more than 1 hour')
    expect(pausing).toContain('error budget')
    expect(pausing).toContain('bun run admin flags kill cloud.signup')
  })

  // Step 7: OPS-04's incident process links the pause rules. Its runbook comes with OPS-04 M3; once it exists, it fails
  // here until it links them.
  test("the incident process links cloud.md's pause rules once OPS-04 adds it", () => {
    const linksPausing = (text: string) => /\]\((?:\.\.\/launch\/|\/?docs\/launch\/)cloud\.md#pausing\)/.test(text)
    expect(linksPausing('Pause sign-ups by [the pause rules](../launch/cloud.md#pausing).')).toBe(true)
    expect(linksPausing('Pause sign-ups by the pause rules in docs/launch/cloud.md.')).toBe(false)
    expect(linksPausing('[Cloud](../launch/cloud.md)')).toBe(false)
    const runbook = 'docs/runbooks/incident-response.md'
    if (existsSync(join(ROOT, runbook))) expect(linksPausing(read(runbook)), `${runbook} links ../launch/cloud.md#pausing`).toBe(true)
  })

  test('beta-onboarding.md has the getting-started steps and the sections of step 9', () => {
    const text = read('docs/launch/beta-onboarding.md')
    for (const heading of ['## Getting started', '## Support during the beta', '## Inviting an organisation', '## Welcome message', '## What to expect', '## Feedback and the weekly check-in', '## Taking your data and leaving']) {
      expect(text).toContain(heading)
    }
    for (const step of ['**Sign in.**', '**Install the GitHub App.**', '**Connect a repository.**', '**Add an AI key.**', '**Start a task.**']) expect(text).toContain(step)
    expect(text).toContain('NEXGILE_WEB_PUBLIC_FEEDBACK_URL')
  })
})
