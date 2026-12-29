/**
 * SHL-6: what the page of one automation and the page of one run say on the new screens: the fact in the bar, the panel **In
 * short**, a run without what the bar says already, what came of Save beside its button, and when an update stands above the
 * form. The bar itself is pressed in `e2e/specs/specs-automation-page.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { Automation, AutomationRun, RecommendedAutomation } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { AutomationInShort, nextRunWords } from '../AutomationBar'
import { AutomationForm } from '../AutomationForm'
import { RunDetailView } from '../AutomationRunPage'
import { draftOf } from '../model'
import { isUpdateOffered } from '../RecommendedParts'

const ANN = '00000000-0000-4000-8000-0000000000b1'
const T0 = '2026-12-03T09:00:00.000Z'
const NOW = Date.parse('2026-12-04T09:00:00.000Z')
const none = () => undefined
const RESTRICTIONS = { maxCostUsdPerRun: 1, maxRunsPerDay: 24, cloudTaskPermissionMode: 'safe', mayChangeWorkItemStatus: false, mayOpenPullRequests: false, webhookAllowedHosts: [], allowedSourceSlugs: [] }

const automation = (over: Partial<Automation> = {}) =>
  ({
    id: '00000000-0000-4000-8000-00000000a001',
    projectId: '00000000-0000-4000-8000-000000000501',
    name: 'Nightly refine',
    enabled: true,
    state: 'active',
    pausedReason: null,
    trigger: { type: 'schedule', cron: '0 9 * * 1-5', timezone: 'Europe/London' },
    action: { type: 'agent_job', kind: 'refine' },
    restrictions: RESTRICTIONS,
    acceptedRestrictions: RESTRICTIONS,
    runAs: { userId: ANN, name: 'Ann Editor', acceptedAt: T0 },
    pendingRunAs: null,
    nextRunAt: '2026-12-04T10:00:00.000Z',
    lastRun: null,
    recommended: null,
    createdAt: T0,
    updatedAt: T0,
    ...over,
  }) as Automation

const run = (over: Partial<AutomationRun> = {}) =>
  ({
    id: '00000000-0000-4000-8000-00000000b001',
    automationId: '00000000-0000-4000-8000-00000000a001',
    status: 'succeeded',
    test: false,
    skippedReason: null,
    triggerSummary: { type: 'schedule', dueAt: T0 },
    chainDepth: 0,
    effectivePermissions: null,
    agentJobId: null,
    threadRef: null,
    webhookStatus: null,
    costUsd: null,
    errorCode: null,
    requestedBy: null,
    createdAt: T0,
    startedAt: T0,
    finishedAt: T0,
    ...over,
  }) as AutomationRun

describe('the bar of one automation', () => {
  const said = (over: Partial<Automation>) => {
    const words = nextRunWords(automation(over), NOW, 'en')
    return words && en(words.key, words.values)
  }

  test('says when it runs next, and that a time is past; nothing about one that waits for an event, is off or is paused', () => {
    expect(said({})).toBe('Next run in 1 hour')
    const once = { trigger: { type: 'once', runAt: T0 }, nextRunAt: null } as Partial<Automation>
    expect(said(once)).toBe('Its time is past')
    expect(said({ ...once, triggers: [once.trigger!, { type: 'document_edited' }] as Automation['triggers'] })).toBeNull()
    expect(said({ trigger: { type: 'document_edited' } as Automation['trigger'], nextRunAt: null })).toBeNull()
    // what is off, or paused by the organisation or by its own failures, does not run at the time that is still written down
    for (const state of ['disabled', 'org_paused', 'paused'] as const) expect(said({ state })).toBeNull()
  })
})

describe('In short', () => {
  const inShort = (over: Partial<Automation> = {}, triggers = 'Weekdays at 09:00', count = 1) => render(<AutomationInShort automation={automation(over)} triggers={triggers} count={count} />)

  test('names what starts it and whom it runs as, also when that person is gone or nobody runs it', () => {
    const html = inShort()
    expect(html).toContain('data-automation-triggers="1"')
    expect(textOf(html)).toContain('Weekdays at 09:00')
    expect(textOf(html)).toContain('Runs as Ann Editor')
    expect(textOf(inShort({ runAs: { userId: ANN, name: null, acceptedAt: T0 } as Automation['runAs'] }))).toContain(en('specs.automations.person.deleted'))
    expect(textOf(inShort({ runAs: null }))).toContain(en('specs.automations.runAs.nobody'))
    expect(html).not.toContain('data-automation-over')
    expect(textOf(inShort({ trigger: { type: 'once', runAt: T0 } as Automation['trigger'], nextRunAt: null }))).toContain('Choose a new time to run it again.')
  })

  test('shows words of a person as words', () => {
    expect(inShort({ runAs: { userId: ANN, name: '<b>Ann</b>', acceptedAt: T0 } as Automation['runAs'] }, '<i>A push</i>')).not.toMatch(/<[bi]>/)
  })
})

describe('one run', () => {
  const view = (over: Partial<AutomationRun>, hasBar: boolean) =>
    render(
      <RunDetailView orgSlug="acme-dev" projectKey="NEX" run={run(over)} automation={automation()} orgPause={null} work={{ job: null, specSlug: null, cloudRun: null }} hasBar={hasBar} />,
    )

  test('leaves out what its bar says: the way back and the status; the reason and the mark of a test stay', () => {
    const before = view({}, false)
    expect(before).toContain('data-run-back=""')
    expect(before).toContain('data-run-status="succeeded"')
    const now = view({}, true)
    expect(now).not.toContain('data-run-back')
    expect(now).not.toContain('data-run-status')
    // nothing is left over the facts, not even an empty line
    expect(now).toMatch(/data-automation-run-page="[^"]*"><dl/)
    const failed = view({ status: 'failed', errorCode: 'webhook_unreachable' }, true)
    expect(textOf(failed)).toContain('The endpoint could not be reached in time.')
    expect(failed).not.toContain('data-run-status')
    expect(view({ test: true }, true)).toContain('data-run-test=""')
  })
})

test('what came of Save stands beside its button, after the fields, in the bar that stays in sight', () => {
  const html = render(
    <AutomationForm
      draft={{ ...draftOf(null, ANN, 'UTC'), name: 'x' }}
      onChange={none}
      fields={[]}
      canManage
      canSetRisky
      runAsName={null}
      members={[]}
      specs={[]}
      repositories={[]}
      busy={false}
      isNew
      said={<p data-said="">Saved.</p>}
      onSubmit={none}
      onCancel={none}
    />,
  )
  // both in the bar that stays in sight while the form scrolls
  expect(html).toMatch(/<\/fieldset><div class="sticky bottom-0 [^>]*data-automation-end=""><p data-said="">Saved\.<\/p><div[^>]*><button[^>]*data-automation-save=""/)
})

test('an update stands above the form only while there is one to decide about', () => {
  const from = (version: number, latestVersion: number | null) => ({ recommended: { entryId: 'weekly', version, latestVersion, updateAvailable: false } }) as unknown as Pick<Automation, 'recommended'>
  const read = (version: number | null) => ({ status: 'ready' as const, entry: version === null ? null : ({ id: 'weekly', version } as RecommendedAutomation) })
  expect(isUpdateOffered({ recommended: null } as Pick<Automation, 'recommended'>, read(2))).toBe(false)
  // until the catalogue is read, the automation's own answer
  expect(isUpdateOffered(from(1, 2), { status: 'loading' })).toBe(true)
  expect(isUpdateOffered(from(2, 2), { status: 'loading' })).toBe(false)
  // the catalogue knows better: a newer version, or that the entry is gone
  expect(isUpdateOffered(from(2, 2), read(3))).toBe(true)
  expect(isUpdateOffered(from(1, 2), read(1))).toBe(false)
  expect(isUpdateOffered(from(1, 2), read(null))).toBe(false)
  expect(isUpdateOffered(from(1, null), { status: 'loading' })).toBe(false)
})
