/**
 * Two people who have the same settings open save them one after the other (#1148, #1123): the second one's change says what it was
 * made from, is refused with the settings as they are now, and is saved once both changes are together. For every setting of a
 * project that is sent whole, and for the policy of approvals. A program that does not say what it read replaces them, as before.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

let w: OrgsWorld
let owner: Person
let A = ''
let projectId = ''
let specId = ''
const org = () => `/api/v1/orgs/${A}`

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'both')
  A = c.orgA.id
  owner = c.members.A.owner
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      projectId = (await createProject(tx, sctx, actor, { name: 'Both', key: 'BOTH', description: '', visibility: 'organisation' })).id
      specId = (await createSpec(tx, sctx, actor, projectId, { name: 'Pause a contract', type: 'feature' })).spec.id
    },
    { userId: owner.userId },
  )
}, 120_000)

afterAll(async () => {
  await w?.close()
})

type Fields = Record<string, unknown>
interface Settings {
  name: string
  method: 'PUT' | 'PATCH'
  path: () => string
  /** As they are at the start, what the first person makes of them, and the second one, who still sees the start. */
  start: Fields
  first: Fields
  second: Fields
  /** Both changes together. */
  both: Fields
}

const inProject = (rest: string) => () => `${org()}/spec-projects/${projectId}/${rest}`
const STANDARD = { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'en' }
const WARNINGS = { pendingSuggestions: 'warn', openPoints: 'warn', unapprovedPhases: 'warn' }
const DAYS = { S: 1, M: 3, L: 8 }

const SETTINGS: readonly Settings[] = [
  // a rule that is off is left out of the answer: the page may say it is off all the same
  { name: 'the writing standard', method: 'PUT', path: inProject('writing-standard'), start: { ...STANDARD, sourceRequired: false }, first: { ...STANDARD, terminology: true }, second: { ...STANDARD, language: 'de' }, both: { ...STANDARD, terminology: true, language: 'de' } },
  { name: 'the rules of a release', method: 'PUT', path: inProject('release-policy'), start: WARNINGS, first: { ...WARNINGS, openPoints: 'stop' }, second: { ...WARNINGS, unapprovedPhases: 'stop' }, both: { ...WARNINGS, openPoints: 'stop', unapprovedPhases: 'stop' } },
  { name: 'change requests', method: 'PUT', path: inProject('change-request-settings'), start: { required: false, templateId: null }, first: { required: true, templateId: null }, second: { required: false, templateId: null }, both: { required: true, templateId: null } },
  { name: 'urgent fixes', method: 'PUT', path: inProject('urgent-fixes/settings'), start: { label: 'urgent-fix', workingDays: 3, blockAt: null }, first: { label: 'hotfix', workingDays: 3, blockAt: null }, second: { label: 'urgent-fix', workingDays: 3, blockAt: 5 }, both: { label: 'hotfix', workingDays: 3, blockAt: 5 } },
  { name: 'notices about new code', method: 'PUT', path: inProject('new-code/settings'), start: { weekly: true, alert: null }, first: { weekly: false, alert: null }, second: { weekly: true, alert: { files: 5, days: 7 } }, both: { weekly: false, alert: { files: 5, days: 7 } } },
  { name: 'the numbers of the scope board', method: 'PUT', path: inProject('scope/settings'), start: { days: DAYS, mustShare: 60 }, first: { days: { ...DAYS, L: 10 }, mustShare: 60 }, second: { days: DAYS, mustShare: 70 }, both: { days: { ...DAYS, L: 10 }, mustShare: 70 } },
  { name: 'the policy of approvals of a spec', method: 'PATCH', path: () => `${org()}/specs/${specId}/approval-policy`, start: { required: 1 }, first: { required: 2 }, second: { required: 1, blockOnOpenComments: true }, both: { required: 2, blockOnOpenComments: true } },
]

const refused = { status: 409, body: { error: { code: 'conflict', details: { reason: 'settings_changed' } } } }

describe('two people save the same settings', () => {
  for (const s of SETTINGS) {
    test(`${s.name}: the second one is told, and both changes are kept`, async () => {
      const save = (value: Fields, expected?: Fields) => w.call(owner, s.method, s.path(), expected ? { ...value, expected } : value)
      expect(await save(s.first, s.start)).toMatchObject({ status: 200, body: s.first })
      const late = await save(s.second, s.start)
      expect(late).toMatchObject(refused)
      const now = late.body.error.details.current as Fields
      expect(now).toMatchObject(s.first)
      expect(await save(s.both, now)).toMatchObject({ status: 200, body: s.both })
      expect(await save(s.start)).toMatchObject({ status: 200 })
    })
  }

  test('one who still sees the start does not undo it by changing another field of the policy', async () => {
    const path = `${org()}/specs/${specId}/approval-policy`
    const policy = (await w.call(owner, 'PATCH', path, { required: 1, blockOnOpenComments: false })).body
    expect((await w.call(owner, 'PATCH', path, { blockOnOpenComments: true, expected: policy })).status).toBe(200)
    // another field than the one that changed: nothing of the other person is lost, so nobody is asked
    expect(await w.call(owner, 'PATCH', path, { blockOnPendingSuggestions: false, expected: policy })).toMatchObject({ status: 200, body: { blockOnOpenComments: true, blockOnPendingSuggestions: false } })
    expect(await w.call(owner, 'PATCH', path, { blockOnOpenComments: false, blockOnPendingSuggestions: false, expected: policy })).toMatchObject(refused)
  })

  test('requests from other projects: a person who left is named no more, and does not stand in the way', async () => {
    const path = inProject('requests/settings')()
    const start = { allowed: true, personId: null }
    expect(await w.call(owner, 'PUT', path, { allowed: true, personId: owner.userId, expected: start })).toMatchObject({ status: 200 })
    expect(await w.call(owner, 'PUT', path, { allowed: false, personId: null, expected: start })).toMatchObject({ ...refused, body: { error: { details: { current: { allowed: true, personId: owner.userId } } } } })
    await w.t.admin`update spec_projects set settings = jsonb_set(settings, '{requests,personId}', '"01900000-0000-7000-8000-000000000000"') where id = ${projectId}`
    expect(await w.call(owner, 'PUT', path, { allowed: false, personId: null, expected: start })).toMatchObject({ status: 200, body: { allowed: false, person: null } })
  })

  test('the kinds of system: also the first choice of all', async () => {
    const path = inProject('topics')()
    const first = await w.call(owner, 'PUT', path, { systems: ['web_shop'], expected: [] })
    expect(first).toMatchObject({ status: 200, body: { systems: ['web_shop'] } })
    expect(await w.call(owner, 'PUT', path, { systems: ['api'], expected: [] })).toMatchObject({ ...refused, body: { error: { details: { current: ['web_shop'] } } } })
    expect((await w.call(owner, 'PUT', path, { systems: ['api', 'web_shop'], expected: ['web_shop'] })).status).toBe(200)
  })

  test('a template of approvals', async () => {
    const templates = `${org()}/approval-templates`
    const made = (await w.call(owner, 'POST', templates, { name: 'Bank', policy: { approverRoles: ['owner', 'admin'], approvers: [], required: 1, blockOnOpenComments: false, blockOnPendingSuggestions: true, requireRehearsal: false } })).body
    const one = `${templates}/${made.id}`
    const first = await w.call(owner, 'PATCH', one, { policy: { ...made.policy, required: 2 }, expected: made.policy })
    expect(first).toMatchObject({ status: 200, body: { policy: { required: 2 } } })
    const late = await w.call(owner, 'PATCH', one, { name: 'Bank rules', policy: { ...made.policy, blockOnOpenComments: true }, expected: made.policy })
    expect(late).toMatchObject({ ...refused, body: { error: { details: { current: { required: 2 } } } } })
    // a new name alone is no change of the policy
    expect(await w.call(owner, 'PATCH', one, { name: 'Bank rules', expected: made.policy })).toMatchObject({ status: 200, body: { name: 'Bank rules', policy: { required: 2 } } })
    expect(await w.call(owner, 'PATCH', one, { policy: { ...late.body.error.details.current, blockOnOpenComments: true }, expected: late.body.error.details.current })).toMatchObject({ status: 200, body: { policy: { required: 2, blockOnOpenComments: true } } })
  })
})
