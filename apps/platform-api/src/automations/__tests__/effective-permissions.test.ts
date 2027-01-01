/**
 * SAG-04 steps 3 and 13 without a database (rules.ts): what a run may do from its run-as person's role and the
 * restrictions they agreed to, which edits touch a risky setting, who runs an automation after an edit and who must
 * press Take over, and an automation's state.
 */
import { describe, expect, test } from 'bun:test'
import { AutomationRestrictions, DEFAULT_AUTOMATION_RESTRICTIONS, SPECS_ROLES, type AutomationAction, type AutomationRestrictions as Restrictions, type AutomationTrigger } from '@nexgile/platform-client'
import { automationActionsOf, roleMayUseRiskySettings } from '../authz.ts'
import { automationState, effectivePermissions, nextRunAs, permitsAction, riskyChanges, sameJson, startersWidened, type RunAsState } from '../rules.ts'

const R = (over: Partial<Restrictions> = {}): Restrictions => AutomationRestrictions.parse({ ...over })
const ALICE = '0190a1b2-0000-7000-8000-00000000000a'
const BOB = '0190a1b2-0000-7000-8000-00000000000b'
const CAROL = '0190a1b2-0000-7000-8000-00000000000c'

const webhook = (url = 'https://hooks.example.com/a'): AutomationAction => ({ type: 'webhook', url, method: 'POST', headers: {}, bodyTemplate: '' })
const job: AutomationAction = { type: 'agent_job', kind: 'refine' }
const task: AutomationAction = { type: 'cloud_task', prompt: 'Tidy the backlog', useTriggerWorkItem: false }

describe('effectivePermissions', () => {
  test('every role: an agent job needs document.suggest (Commenter and above), a task and a webhook Editor and above', () => {
    const table = SPECS_ROLES.map((role) => {
      const p = effectivePermissions(ALICE, role, R())
      return [role, p.mayRunAgentJob, p.mayStartCloudTask, p.maySendWebhook]
    })
    expect(table).toEqual([
      ['owner', true, true, true],
      ['admin', true, true, true],
      ['editor', true, true, true],
      ['commenter', true, false, false],
      ['viewer', false, false, false],
    ])
  })

  test('no role, or no run-as person: nothing is permitted, whatever the restrictions allow', () => {
    const wide = R({ mayChangeWorkItemStatus: true, mayOpenPullRequests: true, cloudTaskPermissionMode: 'allow-all' })
    for (const p of [effectivePermissions(ALICE, null, wide), effectivePermissions(null, 'owner', wide)]) {
      expect([p.mayRunAgentJob, p.mayStartCloudTask, p.maySendWebhook, p.mayChangeWorkItemStatus, p.mayOpenPullRequests]).toEqual([false, false, false, false, false])
    }
  })

  test('restrictions only narrow: status changes and pull requests need both the restriction and Editor and above', () => {
    const on = R({ mayChangeWorkItemStatus: true, mayOpenPullRequests: true })
    expect(effectivePermissions(ALICE, 'editor', on)).toMatchObject({ mayChangeWorkItemStatus: true, mayOpenPullRequests: true })
    expect(effectivePermissions(ALICE, 'editor', R())).toMatchObject({ mayChangeWorkItemStatus: false, mayOpenPullRequests: false })
    // a Commenter run-as person never gets them, even when an Admin turned them on
    expect(effectivePermissions(ALICE, 'commenter', on)).toMatchObject({ mayChangeWorkItemStatus: false, mayOpenPullRequests: false })
  })

  test('carries the mode, cost, hosts and sources, as copies', () => {
    const r = R({ cloudTaskPermissionMode: 'ask', maxCostUsdPerRun: 0.5, webhookAllowedHosts: ['hooks.example.com'], allowedSourceSlugs: ['github'] })
    const p = effectivePermissions(ALICE, 'admin', r)
    expect(p).toEqual({
      runAsUserId: ALICE,
      projectRole: 'admin',
      mayRunAgentJob: true,
      mayStartCloudTask: true,
      maySendWebhook: true,
      mayChangeWorkItemStatus: false,
      mayOpenPullRequests: false,
      cloudTaskPermissionMode: 'ask',
      maxCostUsd: 0.5,
      webhookAllowedHosts: ['hooks.example.com'],
      allowedSourceSlugs: ['github'],
    })
    p.webhookAllowedHosts.push('evil.example.com')
    expect(r.webhookAllowedHosts).toEqual(['hooks.example.com'])
  })

  test('permitsAction follows the action type', () => {
    const commenter = effectivePermissions(ALICE, 'commenter', R())
    expect([permitsAction(commenter, job), permitsAction(commenter, task), permitsAction(commenter, webhook())]).toEqual([true, false, false])
    const editor = effectivePermissions(ALICE, 'editor', R())
    expect([permitsAction(editor, job), permitsAction(editor, task), permitsAction(editor, webhook())]).toEqual([true, true, true])
  })
})

describe('who may do what (authz.ts)', () => {
  test('read: every role; manage: Editor and above; risky settings: Admin and Owner; no role: nothing', () => {
    expect(SPECS_ROLES.map((r) => [r, [...(automationActionsOf(r) ?? [])].sort(), roleMayUseRiskySettings(r)])).toEqual([
      ['owner', ['automations.manage', 'automations.read'], true],
      ['admin', ['automations.manage', 'automations.read'], true],
      ['editor', ['automations.manage', 'automations.read'], false],
      ['commenter', ['automations.read'], false],
      ['viewer', ['automations.read'], false],
    ])
    expect(automationActionsOf(null)).toBeNull()
    expect(roleMayUseRiskySettings(null)).toBe(false)
  })
})

describe('CWK-6: startersWidened', () => {
  const label = (startedBy?: { roles: Array<'owner' | 'admin' | 'editor'>; people?: string[] }): AutomationTrigger => ({ type: 'work_item_labeled', labels: ['build it'], ...(startedBy ? { startedBy: { people: [], ...startedBy } } : {}) })
  const other: AutomationTrigger = { type: 'work_item_created' }
  test('a role or a person more, the condition gone, or another trigger in its place: more people than before', () => {
    const owners = [label({ roles: ['owner'], people: ['ann'] })]
    for (const next of [[label()], [label({ roles: ['owner', 'editor'], people: ['ann'] })], [label({ roles: ['owner'], people: ['ann', 'bob'] })], [other], [], [...owners, label()]]) expect([next, startersWidened(owners, next)]).toEqual([next, true])
  })
  test('the same, fewer, or another label for the same people is not', () => {
    const owners = [label({ roles: ['owner', 'admin'], people: ['ann'] })]
    for (const next of [owners, [label({ roles: ['owner'] })], [label({ roles: [], people: ['ann'] })], [...owners, other], [{ ...owners[0]!, labels: ['go'] } as AutomationTrigger]]) expect([next, startersWidened(owners, next)]).toEqual([next, false])
  })
  test('where everybody who edits could start it, or nobody by a label, nothing gets wider', () => {
    for (const prev of [[label()], [label({ roles: ['owner', 'admin', 'editor'], people: ['ann'] })], [other], []]) expect(startersWidened(prev, [label({ roles: ['editor'], people: ['bob'] })])).toBe(false)
  })
})

describe('riskyChanges', () => {
  test('a new automation: every risky setting it uses', () => {
    expect(riskyChanges(null, { action: job, restrictions: R() })).toEqual([])
    expect(
      riskyChanges(null, {
        action: webhook(),
        restrictions: R({ cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true, mayChangeWorkItemStatus: true, allowedSourceSlugs: ['github'] }),
      }),
    ).toEqual(['cloudTaskPermissionMode', 'mayOpenPullRequests', 'mayChangeWorkItemStatus', 'allowedSourceSlugs', 'webhook_action'])
    // `ask` is not allow-all
    expect(riskyChanges(null, { action: task, restrictions: R({ cloudTaskPermissionMode: 'ask' }) })).toEqual([])
  })

  test("an Editor's edit that keeps an Admin's risky settings changes nothing risky", () => {
    const prev = { action: webhook(), restrictions: R({ mayOpenPullRequests: true, webhookAllowedHosts: ['hooks.example.com', 'b.example.com'] }) }
    expect(riskyChanges(prev, { ...prev })).toEqual([])
    // removing an allowed host narrows
    expect(riskyChanges(prev, { action: webhook(), restrictions: R({ mayOpenPullRequests: true, webhookAllowedHosts: ['hooks.example.com'] }) })).toEqual([])
    // the cost and the runs a day are not risky
    expect(riskyChanges(prev, { action: webhook(), restrictions: { ...prev.restrictions, maxCostUsdPerRun: 0.2, maxRunsPerDay: 2 } })).toEqual([])
  })

  test('the stored action in jsonb key order is the same action (an Editor sending it back changes nothing risky)', () => {
    const stored = JSON.parse('{"url":"https://hooks.example.com/a","type":"webhook","method":"POST","headers":{},"bodyTemplate":""}') as AutomationAction
    expect(sameJson(stored, webhook())).toBe(true)
    expect(riskyChanges({ action: stored, restrictions: R() }, { action: webhook(), restrictions: R() })).toEqual([])
    // arrays keep their order; nested objects compare by keys
    expect(sameJson({ a: [1, 2] }, { a: [2, 1] })).toBe(false)
    expect(sameJson({ h: { b: 1, a: { y: 1, x: 2 } } }, { h: { a: { x: 2, y: 1 }, b: 1 } })).toBe(true)
    expect(sameJson({ a: 1 }, { a: 1, b: undefined })).toBe(true)
    expect(sameJson({ a: null }, {})).toBe(false)
  })

  test('a changed webhook, an added host or a risky value turned on is risky', () => {
    const prev = { action: webhook(), restrictions: R({ webhookAllowedHosts: ['hooks.example.com'] }) }
    expect(riskyChanges(prev, { action: webhook('https://hooks.example.com/b'), restrictions: prev.restrictions })).toEqual(['webhook_action'])
    expect(riskyChanges(prev, { action: webhook(), restrictions: R({ webhookAllowedHosts: ['hooks.example.com', 'other.example.com'] }) })).toEqual(['webhook_action'])
    expect(riskyChanges({ action: job, restrictions: R() }, { action: webhook(), restrictions: R() })).toEqual(['webhook_action'])
    expect(riskyChanges(prev, { action: webhook(), restrictions: { ...prev.restrictions, mayChangeWorkItemStatus: true } })).toEqual(['mayChangeWorkItemStatus'])
    // turning a risky value off is a change of that value too (only an Admin set it; only an Admin changes it)
    expect(riskyChanges({ action: task, restrictions: R({ allowedSourceSlugs: ['github', 'gitlab'] }) }, { action: task, restrictions: R({ allowedSourceSlugs: ['github'] }) })).toEqual(['allowedSourceSlugs'])
  })
})

describe('nextRunAs', () => {
  const state = (over: Partial<RunAsState> = {}): RunAsState => ({
    runAsUserId: ALICE,
    pendingRunAsUserId: null,
    restrictions: R(),
    acceptedRestrictions: R(),
    ...over,
  })

  test('naming yourself takes it over at once, with the restrictions as they now are', () => {
    const wide = R({ mayOpenPullRequests: true })
    const out = nextRunAs(state({ pendingRunAsUserId: CAROL }), BOB, { runAsUserId: BOB, restrictions: wide })
    expect(out).toEqual({ runAsUserId: BOB, pendingRunAsUserId: null, restrictions: wide, acceptedRestrictions: wide, tookOver: true, request: null })
  })

  test('naming another member asks them; runs keep the previous person meanwhile', () => {
    const out = nextRunAs(state(), BOB, { runAsUserId: CAROL })
    expect(out).toMatchObject({ runAsUserId: ALICE, pendingRunAsUserId: CAROL, tookOver: false, request: { userId: CAROL, reason: 'new_person' } })
    // asking the same person again sends nothing new
    expect(nextRunAs({ ...state(), pendingRunAsUserId: CAROL }, BOB, { runAsUserId: CAROL }).request).toBeNull()
  })

  test('naming the current run-as person withdraws a request to someone else', () => {
    const out = nextRunAs(state({ pendingRunAsUserId: CAROL }), BOB, { runAsUserId: ALICE })
    expect(out).toMatchObject({ runAsUserId: ALICE, pendingRunAsUserId: null, request: null })
  })

  test('a risky widening by someone else keeps what was agreed and asks the run-as person again', () => {
    const wide = R({ mayOpenPullRequests: true, maxRunsPerDay: 5 })
    const out = nextRunAs(state(), BOB, { restrictions: wide })
    expect(out.restrictions).toEqual(wide)
    // narrowed where the edit narrows (5 runs a day), kept where it widens (no pull requests)
    expect(out.acceptedRestrictions).toEqual({ ...DEFAULT_AUTOMATION_RESTRICTIONS, maxRunsPerDay: 5 })
    expect(out).toMatchObject({ runAsUserId: ALICE, pendingRunAsUserId: ALICE, tookOver: false, request: { userId: ALICE, reason: 'wider_restrictions' } })
    // a second widening while the request waits asks nobody new
    const again = nextRunAs({ ...out }, BOB, { restrictions: R({ mayOpenPullRequests: true, cloudTaskPermissionMode: 'ask' }) })
    expect([again.pendingRunAsUserId, again.request]).toEqual([ALICE, null])
  })

  test('narrowing back to what was agreed ends the wait', () => {
    const waiting = nextRunAs(state(), BOB, { restrictions: R({ mayOpenPullRequests: true }) })
    const back = nextRunAs(waiting, BOB, { restrictions: R() })
    expect([back.pendingRunAsUserId, back.request, back.acceptedRestrictions]).toEqual([null, null, R()])
  })

  test('the run-as person widening their own automation agrees by doing it', () => {
    const wide = R({ allowedSourceSlugs: ['github'] })
    const out = nextRunAs(state(), ALICE, { restrictions: wide })
    expect(out).toMatchObject({ runAsUserId: ALICE, pendingRunAsUserId: null, acceptedRestrictions: wide, tookOver: false, request: null })
    // and ends their own wider-restrictions wait
    const waiting = nextRunAs(state(), BOB, { restrictions: wide })
    expect(nextRunAs(waiting, ALICE, { restrictions: wide })).toMatchObject({ pendingRunAsUserId: null, acceptedRestrictions: wide })
  })

  test('a widening while another person is asked: that person agrees to the restrictions when they press Take over', () => {
    const asked = nextRunAs(state(), BOB, { runAsUserId: CAROL })
    const out = nextRunAs(asked, BOB, { restrictions: R({ mayChangeWorkItemStatus: true }) })
    expect(out).toMatchObject({ runAsUserId: ALICE, pendingRunAsUserId: CAROL, request: null })
    expect(out.acceptedRestrictions.mayChangeWorkItemStatus).toBe(false)
  })

  test('narrowing applies at once and asks nobody', () => {
    const agreed = R({ mayOpenPullRequests: true, webhookAllowedHosts: ['a.example.com', 'b.example.com'] })
    const narrow = R({ webhookAllowedHosts: ['a.example.com'] })
    const out = nextRunAs(state({ restrictions: agreed, acceptedRestrictions: agreed }), BOB, { restrictions: narrow })
    expect(out).toMatchObject({ pendingRunAsUserId: null, request: null, acceptedRestrictions: narrow })
  })

  test('an automation without a run-as person (deleted account): a widening asks nobody', () => {
    const out = nextRunAs(state({ runAsUserId: null }), BOB, { restrictions: R({ mayOpenPullRequests: true }) })
    expect([out.runAsUserId, out.pendingRunAsUserId, out.request]).toEqual([null, null, null])
    expect(out.acceptedRestrictions.mayOpenPullRequests).toBe(false)
  })
})

describe('automationState', () => {
  test('off first, also while the organisation is paused; then the pause of the organisation, then its own', () => {
    expect(automationState({ enabled: true, pausedReason: null }, false)).toBe('active')
    expect(automationState({ enabled: false, pausedReason: 'failing' }, false)).toBe('disabled')
    expect(automationState({ enabled: true, pausedReason: 'run_as_left' }, false)).toBe('paused')
    expect(automationState({ enabled: false, pausedReason: 'failing' }, true)).toBe('disabled')
    expect(automationState({ enabled: true, pausedReason: 'failing' }, true)).toBe('org_paused')
    // RPL-9: the system of its project was switched off: nobody can change it there, and an organisation that goes on does not help
    expect(automationState({ enabled: true, pausedReason: 'failing' }, true, true)).toBe('project_read_only')
    expect(automationState({ enabled: false, pausedReason: null }, true, true)).toBe('disabled')
  })
})
