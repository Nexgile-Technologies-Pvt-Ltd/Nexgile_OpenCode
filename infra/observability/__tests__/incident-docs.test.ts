import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const section = (text: string, heading: string) => {
  const start = text.indexOf(`\n## ${heading}\n`)
  if (start < 0) return ''
  const next = text.indexOf('\n## ', start + 4)
  return text.slice(start, next < 0 ? undefined : next)
}

// OPS-04 step 8 (#463): what the incident process has to say, so an edit cannot drop it unnoticed
describe('the incident process (docs/runbooks)', () => {
  const ir = read('docs/runbooks/incident-response.md')

  test('incident-response.md defines the three severities', () => {
    const table = section(ir, 'Severities')
    expect(table).toMatch(/\| SEV1 \| The product is down, or data is exposed or lost, for many customers \|/)
    expect(table).toMatch(/\| SEV2 \| A major feature is degraded, or one customer is fully down \|/)
    expect(table).toMatch(/\| SEV3 \| A minor problem with a workaround \|/)
  })

  test('the rota, its escalation after 15 minutes and the hours', () => {
    const onCall = section(ir, 'On call')
    expect(onCall).toContain('at least two people')
    expect(onCall).toMatch(/waits 15 minutes for an acknowledgement, then notifies the secondary/)
    expect(onCall).toContain('09:00 to 21:00 IST every day, nights best effort')
    expect(onCall).toMatch(/24 hours, a SEV1 acknowledged within 15 minutes/)
  })

  test('the steps: declare, a channel, the status page within 15 min, updates every 30 min, resolve, a postmortem in 5 business days', () => {
    const steps = section(ir, 'Running an incident')
    const order = ['**Acknowledge**', '**Declare.**', '**Status page** within 15 minutes', '**Mitigate first.**', '**Update** the status page at least every 30 minutes', '**Escalate**', '**Pause the launch**', '**Resolve**', '**Follow up.**']
    const at = order.map((s) => steps.indexOf(s))
    expect(at.every((i) => i >= 0)).toBe(true)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(steps).toContain('incident channel')
    expect(steps).toMatch(/blameless postmortem within 5 business days/)
  })

  test('the status page texts promise updates as often as the process does', () => {
    expect(read('docs/runbooks/comms-templates.md')).toMatch(/at least every 30 minutes while the incident lasts/)
  })

  test('postmortem-template.md is blameless and has the timeline, the four measures and action items', () => {
    const pm = read('docs/runbooks/postmortem-template.md')
    expect(pm).toContain('**Blameless.**')
    for (const heading of ['## Summary', '## Impact', '## Timeline (UTC)', '## Detection', '## Cause', '## Runbooks', '## Action items']) expect(pm).toContain(heading)
    for (const measure of ['Time to detect', 'Time to acknowledge', 'Time to the status page', 'Time to mitigate']) expect(pm).toContain(measure)
  })

  test("game-days.md logs what step 7 names, and only game days are dated rows (the launch gate's G12 counts them)", () => {
    const gd = read('docs/runbooks/game-days.md')
    const log = section(gd, 'Log')
    expect(log).toContain('| Date | Environment | Scenario | People (roles) | Acknowledged after | Status page after | Mitigated after | What the runbook lacked | Issues |')
    // scripts/launch/checks/repo.ts loggedWithin: every table row with a date counts as a game day
    const datedRows = gd.split('\n').filter((l) => l.startsWith('|') && /\d{4}-\d{2}-\d{2}/.test(l))
    const logRows = log.split('\n').filter((l) => l.startsWith('|') && /\d{4}-\d{2}-\d{2}/.test(l))
    expect(datedRows).toEqual(logRows)
    for (const row of logRows) expect(row).toMatch(/^\| \d{4}-\d{2}-\d{2} \| (staging|production) \|/)
  })
})
