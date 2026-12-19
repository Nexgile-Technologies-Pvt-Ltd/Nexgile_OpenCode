/**
 * The skills Nexgile ships in every new organisation's Skills Library (CAG-2): `nexgile-work-item`
 * (`@nexgile/spec-model/skills/coding-agent/work-item-skill`), which takes a coding agent through one work item.
 *
 * - `registerBuiltinSeedHook()` (main.ts, both roles): PLT-04's `onOrgCreated` hook, in the transaction that creates
 *   an organisation or a personal space, enqueues `skills.seed_builtin` for it (dedupe key
 *   `skills.seed_builtin:<orgId>`), so the job exists only if the organisation does.
 * - `skills.seed_builtin` (worker): for each built-in skill, `seedSkill` (service.ts) publishes version 1 from Nexgile,
 *   approved and For everyone, unless the library holds a skill of that name already. While `specs.skills_library` is
 *   off for the organisation, it publishes nothing and logs `skills.builtin_seed` with `result: disabled`; the
 *   organisation can still add the skill later from Connect a coding agent's download.
 *
 * An Admin removes a seeded skill as any other: Deprecate takes it out of what desktop apps and runners load, and For
 * everyone off leaves it to the people and workspaces that install it.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { packLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { WORK_ITEM_SKILL_NAME, workItemSkillFiles, type SkillFile } from '@nexgile/spec-model/skills/coding-agent/work-item-skill'
import type { JobRegistry } from '../jobs/registry.ts'
import { registerOnOrgCreated } from '../modules/orgs/hooks.ts'
import { seedSkill, type LibraryEnv } from './service.ts'

export const SEED_BUILTIN_JOB = 'skills.seed_builtin'
/** The audit actor of a seeded version (`system`). */
export const SEED_ACTOR_ID = SEED_BUILTIN_JOB

export interface BuiltinLibrarySkill {
  name: string
  files: readonly SkillFile[]
}

/** What every new organisation's library starts with. */
export const BUILTIN_LIBRARY_SKILLS: readonly BuiltinLibrarySkill[] = Object.freeze([{ name: WORK_ITEM_SKILL_NAME, files: workItemSkillFiles() }])

const enc = new TextEncoder()

/** The skill folder as the tar a publish sends (`packLibraryBundle`). */
export function builtinSkillTar(skill: BuiltinLibrarySkill): Uint8Array {
  return packLibraryBundle(
    skill.name,
    skill.files.map((f) => ({ path: f.path, bytes: enc.encode(f.text) })),
  )
}

/** Enqueues only inside the creation's transaction, so it never opens a connection of its own. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error(`${SEED_BUILTIN_JOB} is enqueued in the transaction that creates the organisation only`)
    },
  }),
)

/** Enqueues the seed in the organisation's creation transaction. */
export async function enqueueBuiltinSeed(tx: OrgTx): Promise<void> {
  await IN_TX.enqueue({ kind: SEED_BUILTIN_JOB, orgId: tx.orgId, payload: { org_id: tx.orgId }, dedupeKey: `${SEED_BUILTIN_JOB}:${tx.orgId}`, maxAttempts: 8 }, tx)
}

/** PLT-04's `onOrgCreated` hook that enqueues the seed. Returns a function that removes it (tests, shutdown). */
export function registerBuiltinSeedHook(): () => void {
  return registerOnOrgCreated('skills_library.seed_builtin', (tx) => enqueueBuiltinSeed(tx))
}

export interface SeedDeps {
  library: (log: LibraryEnv['log']) => LibraryEnv
  /** `specs.skills_library` for the organisation. */
  enabled(orgId: string): boolean
}

export interface SeedResult {
  result: 'disabled' | 'done'
  seeded: string[]
  /** Built-in skills the library held already (a publish of that name, or an earlier run). */
  kept: string[]
}

/** The job's work for one organisation. */
export async function seedBuiltinSkills(deps: SeedDeps, log: LibraryEnv['log'], orgId: string, skills: readonly BuiltinLibrarySkill[] = BUILTIN_LIBRARY_SKILLS): Promise<SeedResult> {
  if (!deps.enabled(orgId)) {
    log.info('Built-in skills not seeded: the Skills Library is off', { event: 'skills.builtin_seed', result: 'disabled', org_id: orgId })
    return { result: 'disabled', seeded: [], kept: [] }
  }
  const env = deps.library(log)
  const seeded: string[] = []
  const kept: string[] = []
  for (const skill of skills) {
    const done = await seedSkill(env, { orgId, tar: builtinSkillTar(skill), actorId: SEED_ACTOR_ID })
    if (done) seeded.push(skill.name)
    else kept.push(skill.name)
  }
  log.info('Built-in skills seeded', { event: 'skills.builtin_seed', result: 'done', org_id: orgId, seeded, kept })
  return { result: 'done', seeded, kept }
}

export function registerSeedBuiltinJob(registry: JobRegistry, deps: () => SeedDeps): void {
  if (registry.has(SEED_BUILTIN_JOB)) return
  registry.register(SEED_BUILTIN_JOB, {
    samplePayload: { org_id: '01934f5e-7a1b-7c3d-8e9f-00000000000a' },
    maxAttempts: 8,
    async handler(payload, ctx) {
      const orgId = typeof payload.org_id === 'string' ? payload.org_id : ctx.orgId
      if (!orgId) throw new Error(`${SEED_BUILTIN_JOB} needs payload.org_id`)
      await seedBuiltinSkills(deps(), ctx.log, orgId)
    },
  })
}
