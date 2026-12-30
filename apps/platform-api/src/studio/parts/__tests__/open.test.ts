/** RDY-1: how a new part of Studio stands for an organisation, what its own choice changes, and what the command of operators makes of the rules. */
import { describe, expect, test } from 'bun:test'
import { STUDIO_GROUPS } from '@nexgile/agent-spec/parts'
import { STUDIO_GAPS_GROUPS, type FlagKey } from '@nexgile/platform-client'
import { FlagRulesSchema, FlagService, standingOf, staticFlagSource, type FlagChoices, type FlagRules } from '../../../flags/flags.ts'
import { flagDefinition } from '../../../flags/registry.ts'
import { FlagChangeError } from '../../../flags/store.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { closedFor, describeParts, describeWho, openedFor, type PartInOrg } from '../operators.ts'

const [ACME, GLOBEX, INITECH] = ['0193a5b0-0000-7000-8000-000000000a01', '0193a5b0-0000-7000-8000-000000000b02', '0193a5b0-0000-7000-8000-000000000c03']
const KEY = 'studio.gaps.cnx' satisfies FlagKey
const DEF = flagDefinition(KEY)!
const standing = (rules: FlagRules | undefined, orgId: string | null = ACME, env: 'staging' | 'production' = 'production', userId?: string) => standingOf(DEF, rules, env, { orgId, userId: userId ?? null })

describe('how a part stands before the organisation says anything', () => {
  test('closed without rules, and open for who is named, for an environment, or for everybody', () => {
    expect(standing(undefined)).toBe('closed')
    expect(standing({ enabled: true })).toBe('closed')
    expect(standing({ enabled: true, open: { orgs: [ACME] } })).toBe('open')
    expect(standing({ enabled: true, open: { orgs: [ACME] } }, GLOBEX)).toBe('closed')
    expect(standing({ enabled: true, open: { environments: ['staging'] } }, GLOBEX, 'staging')).toBe('open')
    expect(standing({ enabled: true, open: { environments: ['staging'] } }, GLOBEX, 'production')).toBe('closed')
    expect(standing({ enabled: true, open: { everybody: true } }, GLOBEX)).toBe('open')
  })
  test('it is open for organisations only: nobody without one has it', () => {
    expect(standing({ enabled: true, open: { everybody: true } }, null)).toBe('closed')
  })
  test('what Nexgile turned on itself stays on, and what it shut is closed whatever else the rules say', () => {
    expect(standing({ enabled: true, allowOrgs: [ACME], open: { everybody: true } })).toBe('on')
    expect(standing({ enabled: true, percent: 100, open: { everybody: true } })).toBe('on')
    expect(standing({ enabled: true, denyOrgs: [ACME], open: { everybody: true, orgs: [ACME] } })).toBe('closed')
    expect(standing({ enabled: false, open: { everybody: true } })).toBe('closed')
    expect(standing({ enabled: true, environments: ['staging'], open: { everybody: true } })).toBe('closed')
  })
})

async function service(rules: FlagRules | null, choices: Record<string, boolean> = {}, fromStart: string[] = []) {
  const map: FlagChoices = new Map([[KEY, new Map([...new Set([...Object.keys(choices), ...fromStart])].map((orgId) => [orgId, { isOn: choices[orgId] ?? null, fromStart: fromStart.includes(orgId) }]))]])
  const { logger } = createCapturingLogger({ env: 'test', version: 't' })
  const flags = new FlagService({ env: 'production', source: { ...staticFlagSource(new Map(rules ? [[KEY, rules]] : [])), choices: async () => map }, logger })
  await flags.refresh()
  return flags
}
const KIM = '0193a5b0-0000-7000-8000-00000000a0a1'

describe('what the organisation began with', () => {
  test('it is on without a rule and without a choice, and only there', async () => {
    for (const rules of [null, { enabled: true }, { enabled: true, open: { everybody: true } }] as Array<FlagRules | null>) {
      const flags = await service(rules, {}, [ACME])
      expect([ACME, GLOBEX].map((orgId) => flags.isEnabled(KEY, { orgId }))).toEqual([true, false])
      expect([flags.standing(KEY, ACME), flags.isFromStart(KEY, ACME), flags.isFromStart(KEY, GLOBEX), flags.isFromStart(KEY, null)]).toEqual(['on', true, false, false])
      expect(flags.isEnabled(KEY)).toBe(false)
    }
  })
  test('they turn it off and on like any other, and a rule made with it holds meanwhile', async () => {
    const off = await service(null, { [ACME]: false }, [ACME])
    expect([off.isEnabled(KEY, { orgId: ACME }), off.standing(KEY, ACME), off.holds(KEY, { orgId: ACME })]).toEqual([false, 'on', true])
    expect((await service(null, { [ACME]: true }, [ACME])).isEnabled(KEY, { orgId: ACME })).toBe(true)
  })
  test('what Nexgile shut is shut there too: for them, for this environment, for everybody', async () => {
    for (const rules of [{ enabled: false }, { enabled: true, denyOrgs: [ACME] }, { enabled: true, environments: ['staging'] }] as FlagRules[]) {
      const flags = await service(rules, { [ACME]: true }, [ACME])
      expect([flags.isEnabled(KEY, { orgId: ACME }), flags.standing(KEY, ACME), flags.holds(KEY, { orgId: ACME })]).toEqual([false, 'closed', false])
    }
  })
})

describe('what the organisation chose', () => {
  test('an open part is on once it was turned on, and only there', async () => {
    const flags = await service({ enabled: true, open: { everybody: true } }, { [ACME]: true, [INITECH]: false })
    expect([ACME, GLOBEX, INITECH].map((orgId) => flags.isEnabled(KEY, { orgId }))).toEqual([true, false, false])
    expect(flags.flagsFor({ orgId: ACME })[KEY]).toBe(true)
    expect(flags.disabledKeys(GLOBEX)).toContain(KEY)
  })
  test('one that Nexgile turned on goes off where they turned it off', async () => {
    const flags = await service({ enabled: true, allowOrgs: [ACME, GLOBEX], allowUsers: [KIM] }, { [ACME]: false })
    expect([ACME, GLOBEX].map((orgId) => flags.isEnabled(KEY, { orgId }))).toEqual([false, true])
    // also for somebody whom the rules name: the organisation decides for all of its people
    expect(flags.isEnabled(KEY, { orgId: ACME, userId: KIM })).toBe(false)
  })
  test('a choice opens nothing that is closed, and is there again when Nexgile opens it', async () => {
    for (const rules of [null, { enabled: true }, { enabled: false, open: { everybody: true } }, { enabled: true, denyOrgs: [ACME], open: { everybody: true } }] as Array<FlagRules | null>) {
      expect((await service(rules, { [ACME]: true })).isEnabled(KEY, { orgId: ACME })).toBe(false)
    }
    expect((await service({ enabled: true, open: { orgs: [ACME] } }, { [ACME]: true })).isEnabled(KEY, { orgId: ACME })).toBe(true)
  })
  test('a rule made with a part holds while it is on, and once they turned it off themselves; not where nobody ever had it, or where Nexgile closed it', async () => {
    const holds = async (rules: FlagRules | null, choices: Record<string, boolean> = {}) => (await service(rules, choices)).holds(KEY, { orgId: ACME })
    expect(await holds({ enabled: true, allowOrgs: [ACME] })).toBe(true)
    expect(await holds({ enabled: true, open: { everybody: true } }, { [ACME]: true })).toBe(true)
    expect(await holds({ enabled: true, open: { everybody: true } }, { [ACME]: false })).toBe(true)
    expect(await holds({ enabled: true, allowOrgs: [ACME] }, { [ACME]: false })).toBe(true)
    expect(await holds({ enabled: true, open: { everybody: true } })).toBe(false)
    expect(await holds({ enabled: true }, { [ACME]: false })).toBe(false)
    expect(await holds(null, { [ACME]: false })).toBe(false)
  })
})

describe('what operators do with the rules', () => {
  const at = (rules: FlagRules, orgId: string) => standing(rules, orgId)
  test('opened for one organisation, an environment or everybody; each time the rules still pass their schema', () => {
    const one = openedFor('cnx', null, { orgs: [ACME] })
    expect(one).toEqual({ enabled: true, open: { orgs: [ACME] } })
    const two = openedFor('cnx', one, { orgs: [ACME, GLOBEX] })
    expect(two).toEqual({ enabled: true, open: { orgs: [ACME, GLOBEX] } })
    const staging = openedFor('cnx', two, { environment: 'staging' })
    expect(staging.open).toEqual({ environments: ['staging'], orgs: [ACME, GLOBEX] })
    const all = openedFor('cnx', staging, { everybody: true })
    expect(all.open).toEqual({ everybody: true, environments: ['staging'], orgs: [ACME, GLOBEX] })
    for (const rules of [one, two, staging, all]) expect(FlagRulesSchema.parse(rules)).toEqual(rules)
    expect(closedFor('cnx', closedFor('cnx', closedFor('cnx', all, { everybody: true }, 'production'), { environment: 'staging' }, 'production'), { orgs: [ACME, GLOBEX] }, 'production')).toEqual({ enabled: true })
  })
  test('closed for one organisation while everybody else keeps it, and open for it again', () => {
    const all = openedFor('cnx', null, { everybody: true })
    const less = closedFor('cnx', all, { orgs: [ACME] }, 'production')
    expect([at(less, ACME), at(less, GLOBEX)]).toEqual(['closed', 'open'])
    expect(at(openedFor('cnx', less, { orgs: [ACME] }), ACME)).toBe('open')
  })
  test('one that Nexgile had turned on for an organisation is closed too, and is not turned back to only open by opening it', () => {
    const on: FlagRules = { enabled: true, allowOrgs: [ACME] }
    expect(openedFor('cnx', on, { orgs: [ACME] })).toEqual(on)
    expect(closedFor('cnx', on, { orgs: [ACME] }, 'production')).toEqual({ enabled: true })
    expect(at(closedFor('cnx', { enabled: true, percent: 100 }, { orgs: [ACME] }, 'production'), ACME)).toBe('closed')
    // one that it began with has no rule that could be taken back, so the organisation is named
    expect(closedFor('cnx', null, { orgs: [ACME, GLOBEX] }, 'production', new Set([ACME]))).toEqual({ enabled: true, denyOrgs: [ACME] })
  })
  test('a part that is off everywhere is not opened behind the back of whoever shut it', () => {
    expect(() => openedFor('cnx', { enabled: false }, { orgs: [ACME] })).toThrow(FlagChangeError)
    expect(closedFor('cnx', { enabled: false, open: { orgs: [ACME] } }, { orgs: [ACME] }, 'production')).toEqual({ enabled: false })
  })
})

describe('the lists', () => {
  const row = (more: Partial<PartInOrg>): PartInOrg => ({ orgId: ACME, slug: 'acme', part: 'cnx', standing: 'closed', isOn: false, fromStart: false, hasStudio: true, turned: null, asked: null, ...more })
  const at = new Date('2026-12-30T10:00:00Z')
  test('for how many organisations a part is open, how many use it, and how many ask for it', () => {
    expect(describeParts([
      row({ standing: 'open', isOn: true }), row({ slug: 'b', standing: 'on', isOn: true, hasStudio: false }), row({ slug: 'c', standing: 'open' }), row({ slug: 'd', asked: { by: null, at, for: 'x' } }),
      row({ part: 'hst', standing: 'open' }),
    ])).toEqual([
      'cnx\tConnect systems\topen for 3 of 4 organisations\tused by 1\tasked for by 1\ton for 1 more without Studio',
      'hst\tRuntimes hosted by us\topen for all 1 organisation\tused by 0\tasked for by 0',
    ])
  })
  test('who has it, who turned it and why; words of a person stay on their line', () => {
    expect(describeWho([
      row({ standing: 'open', isOn: true, turned: { isOn: true, by: 'owner@acme.test', at, reason: 'For the\nservice desk' } }),
      row({ slug: 'b' }),
      row({ slug: 'c', hasStudio: false, asked: { by: null, at, for: 'Our\ttickets' } }),
      row({ slug: 'd', standing: 'on', isOn: true, fromStart: true }),
    ])).toEqual([
      'acme\tcnx\tConnect systems\ton\tturned on 2026-12-30T10:00:00.000Z by owner@acme.test: For the service desk',
      'c\tcnx\tConnect systems\tnot open (Studio is off)\tasked for 2026-12-30T10:00:00.000Z by somebody who is gone: Our tickets',
      'd\tcnx\tConnect systems\ton\tbegan with it',
    ])
    expect(describeWho([row({ slug: 'b' })], true)).toEqual(['b\tcnx\tConnect systems\tnot open'])
  })
  test('each group of the switches has its words, and there are no others', () => {
    expect(Object.keys(STUDIO_GROUPS).sort()).toEqual([...STUDIO_GAPS_GROUPS].sort())
  })
})
