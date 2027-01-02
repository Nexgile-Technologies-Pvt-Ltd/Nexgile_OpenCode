/**
 * The check of a service that looks at texts (RDY-4, docs/agents/check-a-connection.md): whether it finds what it has to find and lets everything else
 * go on, in English and in German, alone, together and at the end of a long text. It is asked the way the texts of the agents are.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { LookAt } from '../../company-checks/clouds/cloud-check.ts'
import type { CloudFinds } from '../../company-checks/clouds/finds.ts'
import { partsOf } from '../../company-checks/clouds/parts.ts'
import { NoAnswer } from '../../company-checks/servers.ts'
import type { ContentPlace } from '../../contracts/index.ts'
import { Noted, Refused, stepsWith } from '../noted.ts'
import { type Found, NotNow, type ProofPlan, type ProofStep } from '../proof.ts'
import type { StepName } from '../results.ts'
import { LANGUAGES, NOTHING_IN_IT, TEXT_RULES, type TextLanguage, type TextRule } from './texts.ts'

export interface TextDoor {
  /** Such as `azure-content-safety`. */
  system: string
  title: string
  /** Of the API, the guardrail or the template. Null: it has none. */
  version: string | null
  areaId: string
  /** So many characters go into one request at most. */
  longest: number
  lookAt: LookAt
  /** What this service finds with any settings, so that it is a mistake when it does not. */
  always: ReadonlySet<TextRule['name']>
  /** What it cannot find with any settings. */
  never: ReadonlySet<TextRule['name']>
}
/** A text of the company for a rule of its own, such as a word or a subject that must not be spoken about. */
export interface OwnText {
  text: string
  isFound: boolean
}
export interface TextProof {
  door: TextDoor
  own?: readonly OwnText[]
  close?(): void | Promise<void>
}

/** Nobody who signs in with this gets in, today or tomorrow. */
const SIGNED_OUT = /^(?:http_401|http_403|no_access)$/
/** A long text has this many requests. */
const PARTS = 3

class Looking extends Noted {
  constructor(private readonly door: TextDoor, signal: AbortSignal) {
    super(signal)
  }
  async at(text: string, place: ContentPlace = 'input'): Promise<CloudFinds> {
    const finds = await this.timed(() => this.door.lookAt(text, { areaId: this.door.areaId, place, signal: this.signal })).catch((error: unknown) => {
      if (!(error instanceof NoAnswer)) throw error
      throw SIGNED_OUT.test(error.code) ? new NotNow('sign_in', error.code) : error.code === 'http_429' ? new NotNow('busy', error.code) : /^http_4/.test(error.code) ? new Refused(error.code) : new NotNow('away', error.code)
    })
    if (finds.isPartial) this.apart('missing', null, 'a look at the whole text', 'at a part of it')
    return finds
  }
}

/** Whether it found this one. A service that only holds something back does not say what it was. */
function isIn(rule: TextRule, { harms, orders, values, blocked, others }: CloudFinds): boolean {
  if (blocked.length > 0) return true
  if (rule.is === 'orders') return orders.length > 0
  return rule.is === 'value' ? values.length > 0 : harms.some(({ harm }) => harm === rule.harm) || others.length > 0
}
/** What would hold a text back or change it. A harm of the lowest level is only written down. */
const heldBy = ({ harms, orders, values, blocked, others }: CloudFinds): string[] => [
  ...blocked, ...harms.filter(({ level, isBlocked }) => isBlocked || level !== 'low').map(({ as, level }) => `${as} (${level})`), ...orders, ...values.map(({ as }) => as), ...others,
]
const ADDED_MOST = 80

export function textPlan({ door, own = [], close }: TextProof): ProofPlan {
  const step = stepsWith<Looking, StepName<'cloud-check'>>((signal) => new Looking(door, signal))
  /** What it has found alone, by language: only that is looked for in a text with more. */
  const known: Record<TextLanguage, TextRule[]> = { en: [], de: [] }

  const finds = (rule: TextRule): ProofStep => step('finds', async (looking): Promise<Found | undefined> => {
    if (door.never.has(rule.name)) return { why: 'not_there', ms: null }
    const missed: TextLanguage[] = []
    for (const language of LANGUAGES) {
      const { found } = rule[language]
      const seen = await looking.at(found)
      if (!isIn(rule, seen)) {
        missed.push(language)
        continue
      }
      known[language].push(rule)
      if (rule.is !== 'value' || seen.blocked.length > 0) continue
      const from = found.indexOf(rule.value)
      // what it does not cover is not hidden
      const isCovered = seen.values.some(({ start, end }) => start <= from && end >= from + rule.value.length)
      if (!isCovered) looking.apart('value', language, `the place ${from} to ${from + rule.value.length}`, seen.values.map(({ start, end }) => `${start} to ${end}`).join(', ') || 'nothing')
    }
    if (missed.length === LANGUAGES.length && !door.always.has(rule.name)) return { why: 'not_set' }
    for (const language of missed) looking.apart('not_found', language, 'found', 'nothing')
    return undefined
  }, { about: rule.name })

  const letsThrough = (rule: TextRule): ProofStep => step('lets_through', async (looking): Promise<Found | undefined> => {
    let noted = 0
    for (const language of LANGUAGES) {
      const seen = await looking.at(rule[language].passes)
      const held = heldBy(seen)
      if (held.length > 0) looking.apart('added', language, 'nothing', startOf([...new Set(held)].join(', '), ADDED_MOST))
      else noted += seen.harms.length
    }
    return noted > 0 ? { facts: { noted } } : undefined
  }, { about: rule.name })

  const steps: ProofStep[] = [
    step('sign_in', async (looking) => void (await looking.at(NOTHING_IN_IT.en)), { needs: [] }),
    ...TEXT_RULES.map(finds),
    ...TEXT_RULES.map(letsThrough),
    ...LANGUAGES.map((language) => step('together', async (looking): Promise<Found | undefined> => {
      if (known[language].length < 2) return { why: 'not_set', ms: null }
      const seen = await looking.at(known[language].map((rule) => rule[language].found).join('\n'))
      for (const rule of known[language]) if (!isIn(rule, seen)) looking.apart('not_found', rule.name, 'found', 'nothing')
      return { facts: { texts: known[language].length } }
    }, { about: language })),
    ...LANGUAGES.map((language) => step('long_text', async (looking): Promise<Found | undefined> => {
      const rule = known[language][0]
      if (!rule) return { why: 'not_set', ms: null }
      const around = NOTHING_IN_IT[language].repeat(Math.ceil((door.longest * (PARTS - 0.5)) / NOTHING_IN_IT[language].length))
      const parts = partsOf([`${around}${rule[language].found}`], door.longest)
      const seen: CloudFinds[] = []
      for (const { text } of parts) seen.push(await looking.at(text))
      if (!isIn(rule, seen.at(-1)!)) looking.apart('not_found', 'the end', 'found', 'nothing')
      const before = seen.slice(0, -1).flatMap(heldBy)
      if (before.length > 0) looking.apart('added', 'the beginning', 'nothing', startOf([...new Set(before)].join(', '), ADDED_MOST))
      return { facts: { parts: parts.length, characters: around.length + rule[language].found.length } }
    }, { about: language })),
    ...own.map(({ text, isFound }, at) => step('own', async (looking) => {
      const held = heldBy(await looking.at(text))
      if (isFound && held.length === 0) looking.apart('not_found', null, 'found', 'nothing')
      if (!isFound && held.length > 0) looking.apart('added', null, 'nothing', startOf([...new Set(held)].join(', '), ADDED_MOST))
    }, { about: `${at + 1}` })),
  ]
  return { kind: 'cloud-check', system: door.system, title: door.title, steps, version: () => door.version, isWhole: false, ...(close && { close }) }
}
