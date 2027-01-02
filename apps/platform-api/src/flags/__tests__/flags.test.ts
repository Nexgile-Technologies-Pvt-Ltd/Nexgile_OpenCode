/**
 * OPS-16 step 2: evaluation order, the stable percentage, the environment filter, the 10 s cache with a fake clock,
 * a failing store (the last values stay; before any read the defaults apply), `isEnabled` at p99 of 1 ms or less.
 */
import { describe, expect, test } from 'bun:test'
import { FLAG_KEYS, STUDIO_GAPS_GROUPS, type FlagKey } from '@nexgile/platform-client'
import { createCapturingLogger } from '../../observability/logger.ts'
import { createHttpMetrics } from '../../observability/metrics.ts'
import { evaluate, FLAG_REFRESH_MS, FlagRulesSchema, FlagService, percentBucket, staticFlagSource, type FlagRules, type FlagRulesSource } from '../flags.ts'
import { FLAGS, flagDefinition, type FlagDefinition } from '../registry.ts'

const ACME = '0193a5b0-0000-7000-8000-000000000a01'
const GLOBEX = '0193a5b0-0000-7000-8000-000000000b02'
const ANA = '0193a5b0-0000-7000-8000-00000000a0a1'
const KILL = { key: 'cloud.terminal', defaultOn: true } as const
const ROLLOUT = { key: 'cloud.beta_allowlist', defaultOn: false } as const

/** A distinct organisation id per number. */
function orgId(i: number): string {
  return `0193a5b0-0000-7000-8000-${i.toString(16).padStart(12, '0')}`
}

describe('evaluate: the order of step 2', () => {
  test('1. no stored rules: the definition’s defaultOn', () => {
    expect(evaluate(KILL, undefined, 'production', { orgId: ACME })).toBe(true)
    expect(evaluate(ROLLOUT, undefined, 'production', { orgId: ACME })).toBe(false)
  })

  test('2. enabled false wins over every other rule', () => {
    const rules: FlagRules = { enabled: false, environments: ['production'], allowOrgs: [ACME], allowUsers: [ANA], percent: 100 }
    expect(evaluate(KILL, rules, 'production', { orgId: ACME, userId: ANA })).toBe(false)
    expect(evaluate(ROLLOUT, rules, 'production', {})).toBe(false)
  })

  test('3. an environment not listed is off, even for an allowed organisation and person', () => {
    const rules: FlagRules = { enabled: true, environments: ['staging'], allowOrgs: [ACME], allowUsers: [ANA], percent: 100 }
    expect(evaluate(KILL, rules, 'production', { orgId: ACME, userId: ANA })).toBe(false)
    expect(evaluate(KILL, rules, 'staging', { orgId: ACME })).toBe(true)
    // listed: the other rules decide
    expect(evaluate(ROLLOUT, { enabled: true, environments: ['staging', 'production'] }, 'production', {})).toBe(false)
  })

  test('4. denyOrgs is off, before allowUsers, allowOrgs and percent', () => {
    const rules: FlagRules = { enabled: true, denyOrgs: [ACME], allowOrgs: [ACME], allowUsers: [ANA], percent: 100 }
    expect(evaluate(KILL, rules, 'production', { orgId: ACME, userId: ANA })).toBe(false)
    expect(evaluate(KILL, rules, 'production', { orgId: GLOBEX })).toBe(true)
    // the person allowed in another organisation, or without one
    expect(evaluate(ROLLOUT, rules, 'production', { userId: ANA })).toBe(true)
  })

  test('5. allowUsers or allowOrgs is on, before percent and the default', () => {
    expect(evaluate(ROLLOUT, { enabled: true, allowUsers: [ANA], percent: 0 }, 'production', { orgId: GLOBEX, userId: ANA })).toBe(true)
    expect(evaluate(ROLLOUT, { enabled: true, allowOrgs: [ACME], percent: 0 }, 'production', { orgId: ACME })).toBe(true)
    expect(evaluate(ROLLOUT, { enabled: true, allowOrgs: [ACME] }, 'production', { orgId: GLOBEX })).toBe(false)
  })

  test('6. percent: on below the organisation’s bucket; 100 is everyone, with or without an organisation; 0 is nobody', () => {
    const bucket = percentBucket(ROLLOUT.key, ACME)
    expect(evaluate(ROLLOUT, { enabled: true, percent: bucket + 1 }, 'production', { orgId: ACME })).toBe(true)
    expect(evaluate(ROLLOUT, { enabled: true, percent: bucket }, 'production', { orgId: ACME })).toBe(false)
    expect(evaluate(ROLLOUT, { enabled: true, percent: 100 }, 'production', {})).toBe(true)
    expect(evaluate(ROLLOUT, { enabled: true, percent: 99 }, 'production', {})).toBe(false)
    for (let i = 0; i < 200; i++) expect(evaluate(ROLLOUT, { enabled: true, percent: 0 }, 'production', { orgId: orgId(i) })).toBe(false)
  })

  test('7. otherwise defaultOn: a kill switch with enabled true is on; a rollout flag with enabled true alone is off', () => {
    expect(evaluate(KILL, { enabled: true }, 'production', { orgId: ACME })).toBe(true)
    expect(evaluate(ROLLOUT, { enabled: true }, 'production', { orgId: ACME })).toBe(false)
    expect(evaluate(KILL, { enabled: true, percent: 0 }, 'production', { orgId: ACME })).toBe(true)
  })
})

describe('the stable percentage', () => {
  test('the same organisation gets the same answer 1,000 times', () => {
    const rules: FlagRules = { enabled: true, percent: 50 }
    for (const org of [ACME, GLOBEX, orgId(7)]) {
      const first = evaluate(ROLLOUT, rules, 'production', { orgId: org })
      for (let i = 0; i < 1000; i++) expect(evaluate(ROLLOUT, rules, 'production', { orgId: org })).toBe(first)
    }
  })

  // with 10,000 of them, chance alone left these bounds once in about 1,200 runs
  test('100,000 random organisations at 10 percent: between 9 and 11 percent are on', () => {
    const rules: FlagRules = { enabled: true, percent: 10 }
    let on = 0
    for (let i = 0; i < 100_000; i++) if (evaluate(ROLLOUT, rules, 'production', { orgId: crypto.randomUUID() })) on++
    expect(on).toBeGreaterThanOrEqual(9_000)
    expect(on).toBeLessThanOrEqual(11_000)
  })

  test('the bucket is sha256(key:orgId) mod 100, so another key shuffles the organisations', () => {
    const hash = new Bun.CryptoHasher('sha256').update(`${ROLLOUT.key}:${ACME}`).digest('hex')
    expect(percentBucket(ROLLOUT.key, ACME)).toBe(Number(BigInt(`0x${hash}`) % 100n))
    let same = 0
    for (let i = 0; i < 1000; i++) if (percentBucket('cloud.signup', orgId(i)) === percentBucket('cloud.terminal', orgId(i))) same++
    expect(same).toBeLessThan(50)
  })
})

describe('the rules schema', () => {
  test('unknown fields, a percent outside 0 to 100, a fraction, an id that is not a uuid and an unknown environment are refused', () => {
    expect(FlagRulesSchema.safeParse({ enabled: true, percent: 101 }).success).toBe(false)
    expect(FlagRulesSchema.safeParse({ enabled: true, percent: -1 }).success).toBe(false)
    expect(FlagRulesSchema.safeParse({ enabled: true, percent: 1.5 }).success).toBe(false)
    expect(FlagRulesSchema.safeParse({ enabled: true, denyOrgs: ['acme'] }).success).toBe(false)
    expect(FlagRulesSchema.safeParse({ enabled: true, environments: ['prod'] }).success).toBe(false)
    expect(FlagRulesSchema.safeParse({ enabled: true, extra: 1 }).success).toBe(false)
    expect(FlagRulesSchema.safeParse({ percent: 5 }).success).toBe(false)
    expect(FlagRulesSchema.safeParse({ enabled: true, environments: ['production'], denyOrgs: [ACME], percent: 0 }).success).toBe(true)
  })
})

function service(source: FlagRulesSource, o: { now?: () => number; env?: 'production' | 'test'; definitions?: readonly FlagDefinition[] } = {}) {
  const { logger, entries } = createCapturingLogger({ env: 'test', version: 't' })
  const metrics = createHttpMetrics()
  const flags = new FlagService({
    env: o.env ?? 'production',
    source,
    logger,
    evaluations: metrics.flagEvaluations,
    refreshFailures: metrics.flagRefreshFailures,
    killSwitchChanges: metrics.flagKillSwitchChanges,
    ...(o.now ? { now: o.now } : {}),
    ...(o.definitions ? { definitions: o.definitions } : {}),
  })
  return { flags, logs: entries, metrics }
}

/** A source whose answers the test sets; counts its reads; fails while `failing`. */
function controlledSource(initial: Record<string, unknown> = {}) {
  let rows = new Map<string, unknown>(Object.entries(initial))
  let failing = false
  let reads = 0
  const source: FlagRulesSource = {
    async load() {
      reads++
      if (failing) throw new Error('connect ECONNREFUSED 127.0.0.1:5432')
      return new Map(rows)
    },
  }
  return {
    source,
    set(next: Record<string, unknown>) {
      rows = new Map(Object.entries(next))
    },
    fail(on: boolean) {
      failing = on
    },
    get reads() {
      return reads
    },
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

describe('FlagService', () => {
  test('before any read the defaults apply: kill switches on, rollout flags off', () => {
    const { flags } = service(controlledSource().source)
    expect(flags.isEnabled('cloud.tasks.start', { orgId: ACME })).toBe(true)
    expect(flags.isEnabled('cloud.beta_allowlist', { orgId: ACME })).toBe(false)
    expect(flags.state).toEqual({ loadedAt: null, failing: false })
  })

  test('the rules are read again after 10 s, not before (fake clock); an announced change is read at once', async () => {
    let now = 1_000_000
    const store = controlledSource({ 'cloud.terminal': { enabled: true } })
    let announce: () => void = () => {}
    store.source.listen = async (onChange) => {
      announce = onChange
      return async () => {}
    }
    const { flags } = service(store.source, { now: () => now })
    await flags.start()
    expect(store.reads).toBe(1)
    store.set({ 'cloud.terminal': { enabled: false } })
    now += FLAG_REFRESH_MS - 1
    expect(flags.isEnabled('cloud.terminal')).toBe(true)
    await tick()
    expect(store.reads).toBe(1)
    now += 1
    // Stale: this call answers from memory and starts a read in the background
    expect(flags.isEnabled('cloud.terminal')).toBe(true)
    await tick()
    expect(store.reads).toBe(2)
    expect(flags.isEnabled('cloud.terminal')).toBe(false)
    // An announced change is read at once, before the 10 s are over
    store.set({ 'cloud.terminal': { enabled: true } })
    announce()
    await tick()
    expect(store.reads).toBe(3)
    expect(flags.isEnabled('cloud.terminal')).toBe(true)
    await flags.stop()
  })

  test('whoever wrote a change reads it, also while a read that began before it is still on its way; questions beside it start no second one', async () => {
    let now = 0
    const loads: Array<(rows: Map<string, unknown>) => void> = []
    const { flags } = service({ load: () => new Promise((done) => void loads.push(done)) }, { now: () => now })
    const rows = (enabled: boolean) => new Map([['cloud.terminal', { enabled }]])
    flags.isEnabled('cloud.terminal') // nothing is read yet, so this begins a read
    flags.isEnabled('cloud.terminal')
    expect(loads).toHaveLength(1)
    const written = Promise.all([flags.refresh(), flags.refresh()])
    loads[0]!(rows(true))
    await tick()
    expect(loads, 'two who wrote at the same moment share the read that begins after both').toHaveLength(2)
    loads[1]!(rows(false))
    expect(await written).toEqual([true, true])
    expect(flags.isEnabled('cloud.terminal')).toBe(false)
    now += FLAG_REFRESH_MS
    flags.isEnabled('cloud.terminal')
    flags.isEnabled('cloud.terminal')
    expect(loads).toHaveLength(3)
  })

  test('a change applies within 30 s with one read missed', async () => {
    let now = 0
    const store = controlledSource({ 'cloud.tasks.start': { enabled: true } })
    const { flags } = service(store.source, { now: () => now })
    await flags.refresh()
    store.set({ 'cloud.tasks.start': { enabled: false } })
    const changedAt = now
    store.fail(true)
    now += FLAG_REFRESH_MS
    flags.isEnabled('cloud.tasks.start')
    await tick()
    expect(flags.isEnabled('cloud.tasks.start')).toBe(true) // that read failed
    store.fail(false)
    now += FLAG_REFRESH_MS
    flags.isEnabled('cloud.tasks.start')
    await tick()
    expect(flags.isEnabled('cloud.tasks.start')).toBe(false)
    expect(now - changedAt).toBeLessThanOrEqual(30_000)
  })

  test('the store down: the last values stay (a kill switch that was off stays off), one warning, a read tried once per 10 s', async () => {
    let now = 0
    const store = controlledSource({ 'cloud.terminal': { enabled: true, denyOrgs: [ACME] }, 'cloud.beta_allowlist': { enabled: true, percent: 100 } })
    const { flags, logs, metrics } = service(store.source, { now: () => now })
    await flags.refresh()
    store.fail(true)
    for (let s = 0; s < 60; s++) {
      now += 1000
      for (let i = 0; i < 50; i++) {
        expect(flags.isEnabled('cloud.terminal', { orgId: ACME })).toBe(false)
        expect(flags.isEnabled('cloud.terminal', { orgId: GLOBEX })).toBe(true)
        expect(flags.isEnabled('cloud.beta_allowlist', {})).toBe(true)
      }
      await tick()
    }
    // 60 s of failures: about 6 reads, not one per evaluation
    expect(store.reads).toBeGreaterThanOrEqual(6)
    expect(store.reads).toBeLessThanOrEqual(8)
    expect(metrics.flagRefreshFailures.get()).toBe(store.reads - 1)
    expect(logs().filter((l) => l.event === 'flags_refresh_failed')).toHaveLength(1)
    expect(flags.state.failing).toBe(true)
    store.fail(false)
    now += FLAG_REFRESH_MS
    flags.isEnabled('cloud.terminal')
    await tick()
    expect(flags.state.failing).toBe(false)
    expect(logs().some((l) => l.event === 'flags_refresh_recovered')).toBe(true)
  })

  test('a start with no reachable store: the defaults apply and the start does not throw', async () => {
    const store = controlledSource()
    store.fail(true)
    const { flags, logs } = service(store.source)
    await flags.start()
    await flags.stop()
    expect(flags.isEnabled('cloud.terminal', { orgId: ACME })).toBe(true)
    expect(flags.isEnabled('cloud.signup')).toBe(true)
    expect(flags.isEnabled('cloud.beta_allowlist')).toBe(false)
    expect(logs().find((l) => l.event === 'flags_refresh_failed')).toMatchObject({ level: 'warn', had_values: false })
  })

  test('a stored row that does not parse is left out (its default applies) and logged; an unknown stored key is ignored', async () => {
    const store = controlledSource({ 'cloud.terminal': { enabled: 'no' }, 'cloud.unknown': { enabled: false } })
    const { flags, logs } = service(store.source)
    await flags.refresh()
    expect(flags.isEnabled('cloud.terminal')).toBe(true)
    expect(logs().filter((l) => l.event === 'flags_rules_invalid').map((l) => l.flag)).toEqual(['cloud.terminal'])
  })

  test('a field of a later version is left out and logged, and what this one knows of the rules holds', async () => {
    const store = controlledSource({
      'cloud.terminal': { enabled: false, regions: ['mars'] },
      'specs.mcp': { enabled: true, denyOrgs: [ACME], regions: ['mars'] },
      'cloud.signup': { enabled: false, environments: 'mars' },
    })
    const { flags, logs } = service(store.source)
    await flags.refresh()
    expect(flags.isEnabled('cloud.terminal')).toBe(false)
    expect(flags.isEnabled('specs.mcp', { orgId: ACME })).toBe(false)
    expect(flags.isEnabled('cloud.signup')).toBe(false)
    expect(logs().filter((l) => l.event === 'flags_rules_invalid').map((l) => [l.flag, l.fields])).toEqual([['cloud.terminal', ['regions']], ['specs.mcp', ['regions']], ['cloud.signup', ['(rules)']]])
  })

  test('an unknown key throws instead of reading as on', () => {
    const { flags } = service(controlledSource().source)
    expect(() => flags.isEnabled('cloud.nope' as never)).toThrow('Unknown feature flag: cloud.nope')
  })

  test('flagsFor answers every key, in FLAG_KEYS order, with booleans only; disabledKeys lists what is off for an organisation', async () => {
    const store = controlledSource({ 'cloud.terminal': { enabled: true, denyOrgs: [ACME] }, 'specs.mcp': { enabled: false } })
    const { flags } = service(store.source)
    await flags.refresh()
    const forAcme = flags.flagsFor({ orgId: ACME, userId: ANA })
    expect(Object.keys(forAcme)).toEqual([...FLAG_KEYS])
    expect(Object.values(forAcme).every((v) => typeof v === 'boolean')).toBe(true)
    expect(forAcme['cloud.terminal']).toBe(false)
    expect(flags.flagsFor({ orgId: GLOBEX })['cloud.terminal']).toBe(true)
    // each group of "Studio without gaps" is off too
    const andGaps = (keys: FlagKey[]) => [...keys, ...STUDIO_GAPS_GROUPS.map((group) => `studio.gaps.${group}` as const)].sort()
    expect(flags.disabledKeys(ACME)).toEqual(andGaps(['cloud.attack_tests', 'cloud.adoption_numbers', 'cloud.local_folder', 'cloud.tunnels', 'cloud.auto_approve', 'cloud.auto_review', 'cloud.beta_allowlist', 'cloud.chat_programs', 'cloud.code_completion', 'cloud.comment_commands', 'cloud.company_map', 'cloud.containers', 'cloud.customer_keys', 'cloud.data_agent', 'cloud.desktop_screen', 'cloud.dictation_languages', 'cloud.environments', 'cloud.findings', 'cloud.folder_download', 'cloud.git_relay', 'cloud.gpu_size', 'cloud.handoff', 'cloud.identity_tokens', 'cloud.incident_agent', 'cloud.ip_list', 'cloud.look_back', 'cloud.memory_tidy', 'cloud.languages', 'cloud.message_rules', 'cloud.org_sign_ins', 'cloud.own_machines', 'cloud.own_roles', 'cloud.page_edits', 'cloud.person_budgets', 'cloud.person_commits', 'cloud.personal_secrets', 'cloud.personal_sign_ins', 'cloud.phone_emulator', 'cloud.platform_code_index', 'cloud.plugin_rules', 'cloud.previews', 'cloud.private_network', 'cloud.prompt_hints', 'cloud.public_code_check', 'cloud.published_creations', 'cloud.pull_request_page', 'cloud.push', 'cloud.repository_rights', 'cloud.repository_wiki', 'cloud.rule_sets', 'cloud.settings_api', 'cloud.shared_chats', 'cloud.side_services', 'cloud.signed_commits', 'cloud.stacked_prs', 'cloud.start_outside', 'cloud.task_starts', 'cloud.terminal', 'cloud.terminal_program', 'cloud.thread_machines', 'cloud.ticket_agents', 'cloud.voice_talk', 'cloud.weakness_search', 'cloud.web_editor', 'cloud.workstream_goal', 'specs.arriving_meetings', 'specs.hosted_model', 'specs.knowledge_connected_sources', 'specs.knowledge_mail', 'specs.knowledge_recordings', 'specs.knowledge_relay', 'specs.knowledge_threads', 'specs.mcp', 'specs.outside_actions', 'studio.enabled', 'studio.given_projects']))
    expect(flags.disabledKeys(GLOBEX)).toEqual(andGaps(['cloud.attack_tests', 'cloud.adoption_numbers', 'cloud.local_folder', 'cloud.tunnels', 'cloud.auto_approve', 'cloud.auto_review', 'cloud.beta_allowlist', 'cloud.chat_programs', 'cloud.code_completion', 'cloud.comment_commands', 'cloud.company_map', 'cloud.containers', 'cloud.customer_keys', 'cloud.data_agent', 'cloud.desktop_screen', 'cloud.dictation_languages', 'cloud.environments', 'cloud.findings', 'cloud.folder_download', 'cloud.git_relay', 'cloud.gpu_size', 'cloud.handoff', 'cloud.identity_tokens', 'cloud.incident_agent', 'cloud.ip_list', 'cloud.look_back', 'cloud.memory_tidy', 'cloud.languages', 'cloud.message_rules', 'cloud.org_sign_ins', 'cloud.own_machines', 'cloud.own_roles', 'cloud.page_edits', 'cloud.person_budgets', 'cloud.person_commits', 'cloud.personal_secrets', 'cloud.personal_sign_ins', 'cloud.phone_emulator', 'cloud.platform_code_index', 'cloud.plugin_rules', 'cloud.previews', 'cloud.private_network', 'cloud.prompt_hints', 'cloud.public_code_check', 'cloud.published_creations', 'cloud.pull_request_page', 'cloud.push', 'cloud.repository_rights', 'cloud.repository_wiki', 'cloud.rule_sets', 'cloud.settings_api', 'cloud.shared_chats', 'cloud.side_services', 'cloud.signed_commits', 'cloud.stacked_prs', 'cloud.start_outside', 'cloud.task_starts', 'cloud.terminal_program', 'cloud.thread_machines', 'cloud.ticket_agents', 'cloud.voice_talk', 'cloud.weakness_search', 'cloud.web_editor', 'cloud.workstream_goal', 'specs.arriving_meetings', 'specs.hosted_model', 'specs.knowledge_connected_sources', 'specs.knowledge_mail', 'specs.knowledge_recordings', 'specs.knowledge_relay', 'specs.knowledge_threads', 'specs.mcp', 'specs.outside_actions', 'studio.enabled', 'studio.given_projects']))
    expect(flags.firstDisabled(['cloud.signup', 'specs.mcp', 'cloud.terminal'], { orgId: ACME })).toBe('specs.mcp')
    expect(flags.firstDisabled(['cloud.signup'], { orgId: ACME })).toBeNull()
  })

  test('metrics: evaluations by key and result (no organisation label); a kill switch change counted once per read that finds it', async () => {
    const store = controlledSource({ 'cloud.terminal': { enabled: true } })
    const { flags, metrics, logs } = service(store.source)
    // every kill switch's series exists at 0 from the start
    expect(metrics.flagKillSwitchChanges.get({ flag: 'cloud.terminal' })).toBe(0)
    await flags.refresh()
    expect(metrics.flagKillSwitchChanges.get({ flag: 'cloud.terminal' })).toBe(0) // the first read is not a change
    flags.isEnabled('cloud.terminal', { orgId: ACME })
    expect(metrics.flagEvaluations.get({ key: 'cloud.terminal', result: 'on' })).toBe(1)
    store.set({ 'cloud.terminal': { enabled: false }, 'cloud.beta_allowlist': { enabled: true, percent: 100 } })
    await flags.refresh()
    await flags.refresh()
    expect(metrics.flagKillSwitchChanges.get({ flag: 'cloud.terminal' })).toBe(1)
    expect(metrics.flagKillSwitchChanges.get({ flag: 'cloud.beta_allowlist' })).toBe(0)
    flags.isEnabled('cloud.terminal', { orgId: ACME })
    expect(metrics.flagEvaluations.get({ key: 'cloud.terminal', result: 'off' })).toBe(1)
    expect(logs().filter((l) => l.event === 'flags_kill_switch_seen').map((l) => l.flag)).toEqual(['cloud.terminal'])
    const text = metrics.registry.render()
    expect(text).toContain('flags_evaluations_total{key="cloud.terminal",result="off"} 1')
    expect(text).not.toContain(ACME)
  })

  test('isEnabled with a warm cache: p99 of 1 ms or less (100,000 calls)', async () => {
    const rules: Record<string, unknown> = {}
    for (const f of FLAGS) rules[f.key] = { enabled: true, denyOrgs: Array.from({ length: 50 }, (_, i) => orgId(i + 1000)), percent: 50 }
    const { flags } = service(staticFlagSource(new Map(Object.entries(rules))))
    await flags.refresh()
    const samples: number[] = []
    for (let i = 0; i < 100_000; i++) {
      const key = FLAGS[i % FLAGS.length]!.key
      const t = performance.now()
      flags.isEnabled(key, { orgId: orgId(i % 5000), userId: ANA })
      samples.push(performance.now() - t)
    }
    samples.sort((a, b) => a - b)
    const p99 = samples[Math.floor(samples.length * 0.99)]!
    console.log(`[ops-16] isEnabled p99 ${(p99 * 1000).toFixed(1)} µs, p50 ${(samples[samples.length >> 1]! * 1000).toFixed(1)} µs`)
    expect(p99).toBeLessThanOrEqual(1)
  })

  test('the registry’s definitions are the default; flagDefinition finds each', () => {
    for (const f of FLAGS) expect(flagDefinition(f.key)).toBe(f as FlagDefinition)
  })
})

describe('the places of a connection (SWI-2)', () => {
  const MEETINGS = { key: 'specs.arriving_meetings', defaultOn: false } as const
  const SINCE = '2026-12-30T12:00:00.000Z'
  const started = async (rules: FlagRules | null) => {
    const flags = new FlagService({ env: 'production', source: staticFlagSource(new Map(rules ? [[MEETINGS.key as FlagKey, rules]] : [])), logger: createCapturingLogger().logger })
    await flags.start()
    flags.stop()
    return (org: string | null) => ['teams_meetings', 'zoom_meetings', 'google_meet'].filter((place) => flags.isPlaceOn(MEETINGS.key as FlagKey, place, { orgId: org })).map((place) => place.split('_')[0]).join(' ')
  }

  test('one place is open for one organisation, another for everybody, the third for nobody', async () => {
    const on = await started({ enabled: true, places: { zoom_meetings: { orgs: { [ACME]: { since: SINCE } } }, teams_meetings: { everybody: SINCE } } })
    expect([on(ACME), on(GLOBEX), on(null)]).toEqual(['teams zoom', 'teams', 'teams'])
  })
  test('a try opens it as well, for the one that tries it', async () => {
    const on = await started({ enabled: true, places: { google_meet: { orgs: { [ACME]: { since: SINCE, isTry: true } } } } })
    expect([on(ACME), on(GLOBEX)]).toEqual(['google', ''])
  })
  test('rules without places, or that let somebody in themselves, open all of them', async () => {
    expect((await started({ enabled: true, percent: 100 }))(GLOBEX)).toBe('teams zoom google')
    const on = await started({ enabled: true, allowOrgs: [GLOBEX], places: { zoom_meetings: { orgs: { [ACME]: { since: SINCE } } } } })
    expect([on(ACME), on(GLOBEX)]).toEqual(['zoom', 'teams zoom google'])
  })
  test('off by hand, another environment and an organisation that is left out win over every place', async () => {
    const places = { zoom_meetings: { everybody: SINCE, orgs: { [ACME]: { since: SINCE } } } }
    for (const rules of [{ enabled: false, places }, { enabled: true, environments: ['staging'], places }, { enabled: true, denyOrgs: [ACME], places }] satisfies FlagRules[]) expect((await started(rules))(ACME)).toBe('')
    expect((await started(null))(ACME)).toBe('')
    expect((await started({ enabled: true, places: {} }))(ACME)).toBe('')
  })
  test('what is no place, no organisation or no time is not stored', () => {
    for (const places of [{ 'Zoom!': {} }, { zoom_meetings: { orgs: { acme: { since: SINCE } } } }, { zoom_meetings: { everybody: 'yes' } }, { zoom_meetings: { orgs: { [ACME]: { since: SINCE, isTry: false } } } }]) {
      expect(FlagRulesSchema.safeParse({ enabled: true, places }).success).toBe(false)
    }
  })
})

describe('isOpenForAnybody: what the service names to everybody before it knows who asks (DOR-3)', () => {
  const KEY = 'cloud.start_outside' as FlagKey
  const open = async (rules: FlagRules | null, o: Parameters<typeof service>[1] = {}, more: Partial<FlagRulesSource> = {}) => {
    const { flags } = service({ ...staticFlagSource(new Map(rules ? [[KEY, rules]] : [])), ...more }, o)
    await flags.refresh()
    return flags.isOpenForAnybody(KEY)
  }

  test('yes as soon as one organisation, one person, a share or everybody has it, whoever that is', async () => {
    for (const rules of [{ enabled: true, allowOrgs: [ACME] }, { enabled: true, allowUsers: [ANA] }, { enabled: true, percent: 1 }, { enabled: true, percent: 100 }] satisfies FlagRules[]) expect([rules, await open(rules)]).toEqual([rules, true])
  })

  test('no without rules, switched off, in another environment, and when nobody was let in', async () => {
    for (const rules of [null, { enabled: true }, { enabled: true, percent: 0, allowOrgs: [] }, { enabled: false, percent: 100, allowOrgs: [ACME] }, { enabled: true, environments: ['staging'], percent: 100 }] satisfies Array<FlagRules | null>) expect([rules, await open(rules)]).toEqual([rules, false])
  })

  test('a switch that is on by default is there until somebody turns it off, and an unknown one is a mistake', async () => {
    const definitions: FlagDefinition[] = [{ ...flagDefinition(KEY)!, defaultOn: true }]
    expect([await open(null, { definitions }), await open({ enabled: false }, { definitions })]).toEqual([true, false])
    const { flags } = service(staticFlagSource())
    expect(() => flags.isOpenForAnybody('no.such_switch' as FlagKey)).toThrow('Unknown feature flag')
  })
})
