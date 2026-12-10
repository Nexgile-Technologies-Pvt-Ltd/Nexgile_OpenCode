/**
 * SPC-18 step 4: who plays the Phase 4 journey, and which model its cloud run uses, on the local stack and on staging.
 *
 * - **Local stack** (no `E2E_STORAGE_STATE_DIR`): the seeded people of `infra/dev/seed/users.json` (Asha is
 *   `owner@acme.test`, …) and WEB-11's `scriptedModel`.
 * - **Staging** (`E2E_STORAGE_STATE_DIR` set, OPS-03): the development sign-in does not run there, so the people are
 *   the `NEXGILE_STAGING_TEST_USERS` entries `specs-asha`, `specs-ben`, `specs-chen` and `specs-vik`, signed in
 *   beforehand into storage states in that folder; `E2E_PHASE4_PEOPLE` gives their emails (never passwords). The model
 *   is OPS-08's fake model with `infra/load/fake-llm/scripts/phase4.json`: `E2E_PHASE4_MODEL_URL` is its base URL as
 *   the runner reaches it, `E2E_PHASE4_MODEL_ID` its model id (default `fake-phase4`).
 * - **Local staging** (issue #580 rule 1: `cloud:dev` with provider runners and the built web app standing in for
 *   staging) is the staging path against the local stack: `support/local-staging.ts` seeds the four people, writes
 *   their storage states and puts the fake model behind the stack's model front.
 *
 * A plain module (no Playwright runner), so `bun test` checks it.
 */
import { stagingStatePath } from '../../support/staging-state.ts'

/** The journey's parts. `outsider` is a person of no organisation of the journey (step 11's 404). */
export interface Phase4People {
  asha: string
  ben: string
  chen: string
  vik: string
  /** Optional on staging: without one, step 11 checks the outsider's 404 only on the local stack and says so. */
  outsider: string | null
}

/** The seeded people of the local stack (`infra/dev/seed/users.json`). */
export const PHASE4_LOCAL_PEOPLE: Phase4People = {
  asha: 'owner@acme.test',
  ben: 'editor@acme.test',
  chen: 'member@acme.test',
  vik: 'viewer@acme.test',
  outsider: 'admin@acme.test',
}

/** The staging people's entry names in `NEXGILE_STAGING_TEST_USERS` (each entry's name is its email's local part). */
export const PHASE4_STAGING_NAMES = { asha: 'specs-asha', ben: 'specs-ben', chen: 'specs-chen', vik: 'specs-vik' } as const

export const PHASE4_MODEL_ID = 'fake-phase4'

type Env = Record<string, string | undefined>

const ROLES = ['asha', 'ben', 'chen', 'vik'] as const
const EMAIL = /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9.-]{1,253}$/

export class Phase4ConfigError extends Error {}

export const onStaging = (env: Env = process.env): boolean => !!env.E2E_STORAGE_STATE_DIR

/**
 * The journey's people: the seeded ones locally, else `E2E_PHASE4_PEOPLE` (`{ "asha": "<email>", "ben": …, "chen": …,
 * "vik": …, "outsider"?: … }`). Each email must name a storage state file (`stagingStatePath`), and the five are
 * different people. A bad value throws naming the variable, never echoing more than the key names.
 */
export function phase4People(env: Env = process.env): Phase4People {
  if (!onStaging(env)) return { ...PHASE4_LOCAL_PEOPLE }
  const raw = env.E2E_PHASE4_PEOPLE
  if (!raw) throw new Phase4ConfigError('E2E_PHASE4_PEOPLE is not set: with E2E_STORAGE_STATE_DIR the journey needs { "asha", "ben", "chen", "vik" } emails (docs/specs/phase-4-acceptance.md)')
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Phase4ConfigError('E2E_PHASE4_PEOPLE is not JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Phase4ConfigError('E2E_PHASE4_PEOPLE is not a JSON object')
  const given = parsed as Record<string, unknown>
  const unknownKeys = Object.keys(given).filter(k => !(ROLES as readonly string[]).includes(k) && k !== 'outsider')
  if (unknownKeys.length > 0) throw new Phase4ConfigError(`E2E_PHASE4_PEOPLE has keys the journey does not know: ${unknownKeys.slice(0, 5).map(k => JSON.stringify(k.slice(0, 20))).join(', ')}`)
  const email = (key: string, value: unknown): string => {
    if (typeof value !== 'string' || !EMAIL.test(value)) throw new Phase4ConfigError(`E2E_PHASE4_PEOPLE.${key} is not an email address`)
    // the storage state's file name comes from it: refuse what could not be one
    try {
      stagingStatePath('/', value)
    } catch {
      throw new Phase4ConfigError(`E2E_PHASE4_PEOPLE.${key} cannot name a storage state file`)
    }
    return value
  }
  const people: Phase4People = {
    asha: email('asha', given.asha),
    ben: email('ben', given.ben),
    chen: email('chen', given.chen),
    vik: email('vik', given.vik),
    outsider: given.outsider === undefined || given.outsider === null ? null : email('outsider', given.outsider),
  }
  const all = [people.asha, people.ben, people.chen, people.vik, ...(people.outsider ? [people.outsider] : [])].map(e => e.toLowerCase())
  if (new Set(all).size !== all.length) throw new Phase4ConfigError('E2E_PHASE4_PEOPLE names one person twice: the journey needs different people')
  // the storage state files are named by the local part: two people with the same one would share a file
  const locals = all.map(e => e.slice(0, e.indexOf('@')))
  if (new Set(locals).size !== locals.length) throw new Phase4ConfigError('E2E_PHASE4_PEOPLE has two emails with the same part before @: their storage states would be one file')
  return people
}

/** The cloud run's model on staging: OPS-08's fake model as an "OpenAI Compatible" connection. */
export function phase4StagingModel(env: Env = process.env): { baseUrl: string; model: string } {
  const raw = env.E2E_PHASE4_MODEL_URL
  if (!raw) throw new Phase4ConfigError('E2E_PHASE4_MODEL_URL is not set: with E2E_STORAGE_STATE_DIR the cloud run uses OPS-08\'s fake model at that base URL (as the runner reaches it)')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Phase4ConfigError('E2E_PHASE4_MODEL_URL is not a URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Phase4ConfigError('E2E_PHASE4_MODEL_URL must be http or https')
  if (url.username || url.password) throw new Phase4ConfigError('E2E_PHASE4_MODEL_URL must not hold credentials (the fake model needs no key)')
  const model = env.E2E_PHASE4_MODEL_ID || PHASE4_MODEL_ID
  if (!/^[A-Za-z0-9._:-]{1,100}$/.test(model)) throw new Phase4ConfigError('E2E_PHASE4_MODEL_ID is not a model id')
  return { baseUrl: url.href.replace(/\/$/, ''), model }
}

/**
 * Step 7: the pull request's body links the item. The local scripted model writes `Work item: [NEX-1](<url>)`; the
 * staging fake model's script cannot read the task, so its body names the key only (`support/phase4-model.ts`).
 */
export function prBodyLinksItem(body: string, key: string, staging: boolean): boolean {
  return staging ? new RegExp(`\\b${key}\\b`).test(body) : body.includes(`Work item: [${key}](`)
}

/**
 * Step 3: what Chen types after `@` so the mention list offers Ben first. The list offers a person whose name starts
 * with the words typed, or has a word that does, case ignored (`mentionCandidates`); seeded names differ in their first
 * three letters, staging's (`specs-ben`, `specs-chen` …) do not. The shortest start of `name`, at least `min`
 * characters, that no other name matches; the whole name when none is shorter.
 */
export function uniqueMentionPrefix(name: string, others: readonly string[], min = 3): string {
  const matches = (other: string, q: string) => {
    const lower = other.toLowerCase()
    return lower.startsWith(q) || lower.split(/\s+/).some(word => word.startsWith(q))
  }
  for (let length = Math.min(min, name.length); length <= name.length; length++) {
    const prefix = name.slice(0, length)
    // the mention ends at a double space or a line break; a trailing space would be trimmed
    if (/\s$/.test(prefix) || /\s\s/.test(prefix)) continue
    const q = prefix.toLowerCase()
    if (!others.some(other => matches(other, q))) return prefix
  }
  return name
}
