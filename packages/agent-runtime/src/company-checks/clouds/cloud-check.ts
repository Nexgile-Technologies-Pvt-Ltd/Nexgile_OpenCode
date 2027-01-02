/**
 * The service of a cloud as a check of the content (SAF-6): it gets the texts of the places that the area has chosen, after our own checks, so what the
 * area hides never leaves the network.
 *
 * What the service holds back by itself is held back. What it only reports goes on by the rules of the area: a harm by its level, personal data by its
 * kind, and everything else by `found` of the area.
 */
import { createHash } from 'node:crypto'
import type { CheckFinding, ContentPlace, HarmRule } from '../../contracts/index.ts'
import { CONTENT_PLACES } from '../../contracts/index.ts'
import type { OutsideCheck, OutsideCheckAnswer } from '../../content-checks/index.ts'
import { type AreaChecks, type AwayRule, type FoundRule, USUAL_FOUND } from '../area-checks.ts'
import { THEN } from '../http-check.ts'
import { askServer, type AskParts, NoAnswer } from '../servers.ts'
import { type AccessParts, accessTo } from './access.ts'
import { withRules } from './by-rules.ts'
import { azureContentSafety } from './azure.ts'
import { azureLanguage } from './azure-language.ts'
import { bedrockGuardrail } from './bedrock.ts'
import { type CloudFinds, objectOf, together } from './finds.ts'
import { modelArmor } from './model-armor.ts'
import { nemoGuardrails } from './nemo.ts'
import { inTexts, type Part, partsOf } from './parts.ts'
import type { CloudServer } from './servers.ts'
import { type AskCloud, type CloudService, CloudUnclear } from './service.ts'
import type { Times } from './times.ts'

/** Requests for one value at the same time. */
const SIDE_BY_SIDE = 4
/** What is longer is not sent. It is a hundred requests to one of the services. */
const MOST_CHARACTERS = 1_000_000
/** A model gets the whole conversation at each call, and only its end is new. The same text is not sent, and paid for, again within this time. */
const KNOWN_MS = 5 * 60_000
const KNOWN_MOST = 2_000
const WORDS_MOST = 500

export interface CloudCheckParts extends AskParts, AccessParts {
  checksOf(areaId: string): AreaChecks
  onAway(areaId: string, server: CloudServer, why: NoAnswer): void
  onAnswer?(areaId: string, server: CloudServer): void
  times: Times
}

export function serviceOf(server: CloudServer): CloudService {
  switch (server.kind) {
    case 'azure-content-safety': return azureContentSafety(server)
    case 'azure-ai-language': return azureLanguage(server)
    case 'bedrock-guardrail': return bedrockGuardrail(server)
    case 'model-armor': return modelArmor(server)
    case 'nemo-guardrails': return nemoGuardrails(server)
  }
}

export interface Look {
  areaId: string
  place: ContentPlace
  signal: AbortSignal
}
/** What the service finds in one text. Throws `NoAnswer`, or the reason of `signal`. */
export type LookAt = (text: string, look: Look) => Promise<CloudFinds>

export function lookWith(server: CloudServer, parts: AskParts & AccessParts): CloudService & { lookAt: LookAt } {
  const service = serviceOf(server)
  const access = accessTo(server, parts)
  const askFor = ({ areaId, signal }: Look): AskCloud => async ({ url, body }) => {
    const whyNot = parts.whyNot?.(server.id) ?? null
    if (whyNot !== null) throw new NoAnswer('not_allowed', whyNot)
    const text = JSON.stringify(body)
    const ask = async (isRefused: boolean) => askServer(parts, server, { url, body: text, headersNow: await access({ areaId, url, body: text, signal, isRefused }), problemOf, signal })
    let answer: string
    try {
      answer = await ask(false)
    } catch (err) {
      // a token can be taken back before its end
      if (!(err instanceof NoAnswer) || err.code !== 'http_401') throw err
      answer = await ask(true)
    }
    try {
      return JSON.parse(answer) as unknown
    } catch {
      throw new CloudUnclear('The answer is no JSON.')
    }
  }
  return {
    ...service,
    async lookAt(text, look) {
      try {
        // half a character is no text to them, and they answer with a mistake of their own again and again. Every place stays where it is
        return await service.look(text.toWellFormed(), look.place, askFor(look))
      } catch (err) {
        throw err instanceof CloudUnclear ? new NoAnswer('wrong_answer', err.message) : err
      }
    },
  }
}

/** The word that the service has for its mistake, such as `InvalidRequestBody`. Its sentence can hold the text, so nobody reads that. */
export function problemOf({ headers, text }: { headers: Headers; text: string }): string | null {
  let body: Record<string, unknown> = {}
  try {
    body = objectOf(JSON.parse(text))
  } catch {}
  const error = objectOf(body.error)
  // Amazon puts an address behind the word
  const said = [headers.get('x-amzn-errortype'), body.__type, error.status, error.code, error.type].flatMap((one) => (typeof one === 'string' ? [one.split(':')[0]!.split('#').at(-1)!] : []))
  const word = said.find((one) => /^[A-Za-z][A-Za-z_]{2,60}$/.test(one))
  return word === undefined ? null : `The service calls it "${word}".`
}

export function cloudCheck(server: CloudServer, parts: CloudCheckParts): OutsideCheck {
  const { checksOf, onAway, onAnswer, clock, times } = parts
  const { longest, byRules, lookAt } = lookWith(server, parts)
  /** How often it has answered. What is known of a text from before says nothing about today. */
  let answers = 0
  const known = new Map<string, { until: number; finds: CloudFinds }>()
  const of = (areaId: string) => {
    const checks = checksOf(areaId)
    return Object.hasOwn(checks, server.id) ? checks[server.id]! : null
  }

  /** Never the text itself: only its digest is kept, and what was found where. */
  async function lookOnce(text: string, look: Look): Promise<CloudFinds> {
    const key = `${look.place} ${createHash('sha256').update(text).digest('base64')}`
    const at = clock.now().getTime()
    const before = known.get(key)
    if (before && at < before.until) return before.finds
    const begun = performance.now()
    const finds = await lookAt(text, look)
    answers++
    times.add(server.id, performance.now() - begun)
    known.delete(key)
    if (!finds.isPartial) known.set(key, { until: at + KNOWN_MS, finds })
    if (known.size > KNOWN_MOST) known.delete(known.keys().next().value!)
    return finds
  }

  async function lookAtAll(all: readonly Part[], look: Look): Promise<CloudFinds[]> {
    const finds: CloudFinds[] = []
    for (let i = 0; i < all.length; i += SIDE_BY_SIDE) finds.push(...(await Promise.all(all.slice(i, i + SIDE_BY_SIDE).map(({ text }) => lookOnce(text, look)))))
    return finds
  }

  return {
    name: server.name,
    places: new Set(CONTENT_PLACES),
    isOwn: true,
    isServer: true,
    isFor: (areaId, place) => of(areaId)?.places.includes(place) ?? false,
    whenAway: (areaId) => THEN[of(areaId)?.away ?? 'stop'],
    // the limit in `check` can say what happened
    timeoutMs: server.timeoutMs + 1_000,
    async check(request): Promise<OutsideCheckAnswer> {
      const { areaId, place, texts, signal } = request
      const limit = AbortSignal.timeout(server.timeoutMs)
      const over = AbortSignal.any([signal, limit])
      const { found = USUAL_FOUND, away = 'stop' } = of(areaId) ?? {}
      try {
        if (texts.reduce((sum, { length }) => sum + length, 0) > MOST_CHARACTERS) throw new NoAnswer('too_large')
        const all = partsOf(texts, longest)
        if (all.length === 0) return {}
        const before = answers
        const said = await lookAtAll(all, { areaId, place, signal: over })
        if (answers > before) onAnswer?.(areaId, server)
        const finds = byRules ? withRules(all, said, request) : said
        const answer = answerOf(all, finds, place, found)
        if (!answer.isPartial) return answer
        onAway(areaId, server, new NoAnswer('partial'))
        return away === 'go_on' ? answer : held(away, 'it did not look at everything.', answer)
      } catch (err) {
        signal.throwIfAborted()
        const why = limit.aborted ? new NoAnswer('timeout') : err
        if (!(why instanceof NoAnswer)) throw why
        onAway(areaId, server, why)
        if (why.code !== 'too_large' || away === 'go_on') throw why
        return held(away, 'this has more than a million characters, and so much is not sent to it.')
      }
    },
  }
}

/** The same text gets the same answer the next time too, so nothing waits for a better one: it does not go on, or a person decides. */
function held(away: Exclude<AwayRule, 'go_on'>, reason: string, { refuse, said, ...answer }: OutsideCheckAnswer = {}): OutsideCheckAnswer {
  const isRefused = away === 'stop' || refuse !== undefined
  return { ...answer, ...(isRefused && { refuse: refuse ?? { reason } }), said: { says: isRefused ? 'refuse' : 'ask', reason: said ? `${said.reason}; ${reason}` : reason }, isPartial: false }
}

/** What we have in our own words, in the words of the service: which of its filters it was. Never a word of the text. */
function sayAll({ harms, orders, blocked, others }: ReturnType<typeof together>, finds: readonly CloudFinds[]): string {
  const all = [...blocked, ...harms.map(({ as, level }) => `${as} (${level})`), ...orders, ...finds.flatMap(({ values }) => values.map(({ as }) => as)), ...others]
  const words = [...new Set(all)].join(', ')
  return words.length > WORDS_MOST ? `${[...words].slice(0, WORDS_MOST - 1).join('')}…` : words
}

/** A low one is written down, whatever the area says about what is found: a service reports a rough word as one. */
const least = (level: 'low' | 'medium' | 'high', found: FoundRule): HarmRule => (level === 'low' ? 'note' : found)

export function answerOf(parts: readonly Part[], finds: readonly CloudFinds[], place: ContentPlace, found: FoundRule): OutsideCheckAnswer {
  const all = together(finds)
  const { blocked, others, isPartial } = all
  const reason = sayAll(all, finds)
  // the record says of the service what the area has chosen for it. A stricter rule of ours stands beside that with its own words
  const isHeldBack = blocked.length > 0 || all.harms.some(({ isBlocked }) => isBlocked)
  const says: CheckFinding['says'] = isHeldBack ? 'refuse' : others.length > 0 || all.harms.some(({ level }) => level !== 'low') ? found : 'note'
  /** Of a part with one text it is known where something stands. */
  const textOf = (part: Part): number => (new Set(part.pieces.map(({ text }) => text)).size === 1 ? part.pieces[0]!.text : -1)
  return {
    ...(blocked.length > 0 && { refuse: { reason: `${[...new Set(blocked)].join(', ')}.`, forPeople: true as const } }),
    ...(reason !== '' && { said: { says, reason } }),
    harms: finds.flatMap(({ harms }, i) => harms.map(({ harm, level, isBlocked }) => ({ harm, level, text: textOf(parts[i]!), least: isBlocked ? 'refuse' : least(level, found) }))),
    // our own words to a model, and those of a model to somebody else, are no orders from outside
    marks: place === 'input' || place === 'from_outside' ? finds.flatMap(({ orders }, i) => (orders.length > 0 ? [{ kind: 'speaks_to_model' as const, text: textOf(parts[i]!) }] : [])) : [],
    values: finds.flatMap(({ values }, i) => values.flatMap(({ kind, start, end }) => inTexts(parts[i]!, start, end).map((at) => ({ kind: kind ?? ('own' as const), ...at })))),
    ...(isPartial && { isPartial }),
  }
}
