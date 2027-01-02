/**
 * An organisation that uses no AI (docs/cloud/organisation-ai.md): `cloud.ai` is off for it, and with it every flag that says `needsAi`. A flag
 * whose description speaks of an agent or of AI either says `needsAi` or stands here, so that a new one is decided and not forgotten.
 */
import { describe, expect, test } from 'bun:test'
import type { FlagKey } from '@nexgile/platform-client'
import { createCapturingLogger } from '../../observability/logger.ts'
import { FLAG_REFRESH_MS, FlagService, staticFlagSource, type FlagRulesSource } from '../flags.ts'
import { FLAGS, type FlagDefinition } from '../registry.ts'

const NOVA = '01a2273d-97a2-7000-9e62-918f72541c90'
const ACME = '01a2273d-97a2-7000-9e62-918f72541c91'
const ALL = FLAGS as readonly FlagDefinition[]

/** People use these with their own hands, or our own servers do the work. What an agent does there needs a flag with `needsAi` besides. */
const PEOPLE_USE = `cloud.platform_code_index cloud.browser_tool cloud.containers cloud.desktop_screen cloud.phone_emulator cloud.environments cloud.findings cloud.folder_download cloud.code_graph cloud.pull_request_page cloud.public_code_check specs.code_index specs.knowledge specs.personal_data specs.knowledge_images specs.knowledge_old_files
  specs.knowledge_copies specs.knowledge_threads specs.restricted_sources specs.knowledge_left_out specs.knowledge_passages specs.knowledge_validity
  specs.knowledge_withdrawals specs.source_coverage specs.knowledge_previews specs.knowledge_documents specs.knowledge_folders specs.knowledge_sources
  specs.knowledge_sync specs.knowledge_meaning specs.config_tables specs.unused_code specs.lost_programs specs.test_case_rules
  specs.theme_cases specs.rule_states specs.hold_behavior specs.rule_evidence specs.rule_certainty specs.rule_decisions specs.oddities
  specs.suggestion_answers specs.requirement_sources specs.open_points specs.drawings specs.contracts specs.repository_templates specs.parity specs.cutover
  specs.product_merge specs.places specs.terms specs.quality_targets specs.missing_topics specs.scope specs.goals specs.question_sets specs.demands
  specs.skills_library specs.security_findings specs.feature_rechecks specs.product_forks specs.compare_systems
  specs.rule_tests specs.ai_features specs.word_changes specs.submodules specs.two_ways`.split(/\s+/)

/** Only what an agent that works is given or told: without one they do nothing. */
const TOOLS_OF_AN_AGENT = 'specs.skill_rules specs.open_repository specs.search_all_code specs.code_releases specs.knowledge_outline specs.done_work_items specs.rule_files'.split(' ')

/** Only an agent does these, and their descriptions do not say so. */
const SAYS_NOTHING_OF_IT = `cloud.signin specs.run_in_cloud specs.automations specs.agent_job_sources specs.rule_why specs.code_drift specs.code_drift_offer
  specs.skill_learning specs.second_look specs.model_words`.split(/\s+/)

function service(source: FlagRulesSource, now: () => number = () => 0) {
  const { logger } = createCapturingLogger({ env: 'test', version: 't' })
  return new FlagService({ env: 'production', source, logger, now })
}

describe('an organisation that uses no AI', () => {
  test('every flag that speaks of an agent says needsAi, or stands in a list here', () => {
    const isSaid = (flag: FlagDefinition) => /\bagents?\b|\bAI\b|\bCowork\b|language model|\bchats?\b/i.test(flag.description)
    const speaks = ALL.filter(isSaid)
    const open = speaks.filter((flag) => !flag.needsAi && flag.key !== 'cloud.ai' && !flag.key.startsWith('studio.gaps.')).map((flag) => flag.key)
    expect(open.sort()).toEqual([...PEOPLE_USE, ...TOOLS_OF_AN_AGENT].sort() as FlagKey[])
    expect(ALL.filter((flag) => flag.needsAi && !isSaid(flag)).map((flag) => flag.key as string).sort()).toEqual([...SAYS_NOTHING_OF_IT].sort())
  })

  test('is off for each of them, whatever their rules say; what people use and the other organisations stay as they are', async () => {
    const mine = { orgId: NOVA, userId: ACME }
    const rules = new Map<string, unknown>(ALL.filter((flag) => flag.needsAi).map((flag) => [flag.key, { enabled: true, allowOrgs: [NOVA, ACME], allowUsers: [ACME] }]))
    const flags = service({ ...staticFlagSource(new Map([...rules, ['cloud.ai', { enabled: true, allowOrgs: [NOVA] }]])), withoutAi: async () => new Set([NOVA]) })
    await flags.refresh()
    const here = flags.flagsFor(mine)
    const there = flags.flagsFor({ orgId: ACME, userId: ACME })
    const needing = ALL.filter((flag) => flag.needsAi).map((flag) => flag.key)
    expect(needing.length).toBeGreaterThan(40)
    expect(needing.filter((key) => here[key])).toEqual([])
    expect(needing.filter((key) => !there[key])).toEqual([])
    expect([here['cloud.ai'], there['cloud.ai']]).toEqual([false, true])
    const others = ALL.filter((flag) => !flag.needsAi && flag.key !== 'cloud.ai').map((flag) => flag.key)
    expect(others.filter((key) => here[key] !== there[key])).toEqual([])
    // its runners hear it with their heartbeat
    expect(flags.disabledKeys(NOVA)).toContain('cloud.tasks.start')
    expect(flags.disabledKeys(ACME)).not.toContain('cloud.tasks.start')
  })

  test('an operator turns AI off for one organisation, or for everyone', async () => {
    const one = service(staticFlagSource(new Map([['cloud.ai', { enabled: true, denyOrgs: [NOVA] }]])))
    await one.refresh()
    expect([one.isEnabled('specs.agent_chat', { orgId: NOVA }), one.isEnabled('specs.agent_chat', { orgId: ACME }), one.isEnabled('specs.agent_chat')]).toEqual([false, true, true])
    const all = service(staticFlagSource(new Map([['cloud.ai', { enabled: false }]])))
    await all.refresh()
    expect([all.isEnabled('specs.agent_chat', { orgId: ACME }), all.isEnabled('specs.agent_chat'), all.isEnabled('specs.enabled', { orgId: ACME })]).toEqual([false, false, true])
  })

  test('is read again with the rules; a read that fails keeps what was known', async () => {
    let now = 0
    let without = new Set<string>()
    let isDown = false
    const flags = service(
      {
        load: async () => new Map(),
        withoutAi: async () => {
          if (isDown) throw new Error('connect ECONNREFUSED')
          return without
        },
      },
      () => now,
    )
    await flags.refresh()
    const chat = () => flags.isEnabled('specs.agent_chat', { orgId: NOVA })
    expect(chat()).toBe(true)
    without = new Set([NOVA])
    now += FLAG_REFRESH_MS
    chat()
    await flags.refresh()
    expect(chat()).toBe(false)
    isDown = true
    now += FLAG_REFRESH_MS
    expect(await flags.refresh()).toBe(false)
    expect(chat()).toBe(false)
  })

  test('what is announced while a read runs is read after it: that read began too early to see it', async () => {
    let without = new Set<string>()
    let announce = () => {}
    let letGo = () => {}
    let isSlow = false
    const flags = service({
      load: async () => new Map(),
      withoutAi: async () => {
        const seen = without
        if (isSlow) await new Promise<void>((resolve) => { letGo = resolve })
        return seen
      },
      listen: async (onChange) => {
        announce = onChange
        return async () => {}
      },
    })
    await flags.start()
    isSlow = true
    const early = flags.refresh()
    await new Promise((resolve) => setTimeout(resolve, 0))
    without = new Set([NOVA])
    announce()
    isSlow = false
    letGo()
    await early
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(flags.isEnabled('specs.agent_chat', { orgId: NOVA })).toBe(false)
    await flags.stop()
  })
})
