/** A server of the company as a check of the content: it gets each value of the places that the area has chosen, and says what happens with it (SAF-7). */
import { type CheckAnswer, type CheckRequest, partsIn, readCheckAnswer, type TextPlace, textsIn } from '@nexgile/agent-spec/company-checks'
import { inTurns, machineNow, Turns } from '../clock/index.ts'
import type { OutsideCheck, OutsideCheckAnswer, OutsideCheckRequest } from '../content-checks/index.ts'
import { CONTENT_PLACES, type Json } from '../contracts/index.ts'
import { signatureOf } from '../triggers/signature.ts'
import type { AreaChecks, AwayRule } from './area-checks.ts'
import { askServer, type AskParts, type HttpCheckServer, NoAnswer } from './servers.ts'

/** For the check of the content. */
export const THEN: Readonly<Record<AwayRule, 'go_on' | 'ask' | 'wait'>> = { go_on: 'go_on', ask: 'ask', stop: 'wait' }
/** It never passes, so nothing waits for it. */
const TOO_LARGE = 'this has more than 4 MB, and so much is not sent to it.'

export interface HttpCheckParts extends AskParts {
  checksOf(areaId: string): AreaChecks
  /** Hears of every time that there was no answer that can be used. */
  onAway(areaId: string, server: HttpCheckServer, why: NoAnswer): void
  onAnswer?(areaId: string, server: HttpCheckServer): void
}

export function httpCheck(server: HttpCheckServer, { checksOf, onAway, onAnswer, ...ask }: HttpCheckParts): OutsideCheck {
  const of = (areaId: string) => {
    const checks = checksOf(areaId)
    return Object.hasOwn(checks, server.id) ? checks[server.id]! : null
  }
  return {
    name: server.name,
    places: new Set(CONTENT_PLACES),
    isOwn: true,
    isServer: true,
    takesValues: true,
    isFor: (areaId, place) => of(areaId)?.places.includes(place) ?? false,
    whenAway: (areaId) => THEN[of(areaId)?.away ?? 'stop'],
    // the request has its own limit, which can say what happened
    timeoutMs: server.timeoutMs + 1_000,
    async check(request): Promise<OutsideCheckAnswer> {
      try {
        const turns = new Turns(request.signal)
        const value = await request.value()
        const answer = read(await askServer(ask, server, signed(server, ask, requestOf(server, request, value), request.signal)))
        // one that wants to hide what is not there has not answered either, so this comes before
        const said = await answerOf(answer, value, turns)
        onAnswer?.(request.areaId, server)
        return said
      } catch (err) {
        if (!(err instanceof NoAnswer)) throw err
        onAway(request.areaId, server, err)
        const away = of(request.areaId)?.away ?? 'stop'
        if (err.code !== 'too_large' || away === 'go_on') throw err
        return { ...(away === 'stop' && { refuse: { reason: TOO_LARGE } }), said: { says: away === 'stop' ? 'refuse' : 'ask', reason: TOO_LARGE } }
      }
    },
  }
}

export const requestOf = ({ id }: Pick<HttpCheckServer, 'id'>, { areaId, caseId, place, about }: Pick<OutsideCheckRequest, 'areaId' | 'caseId' | 'place' | 'about'>, value: Json): CheckRequest => ({
  version: 1, check: id, area: areaId, place, case: caseId, run: about.run ?? null, workflow: about.workflow ?? null, agent: about.agent ?? null, tool: about.tool ? { kind: about.tool.kind, id: about.tool.id } : null, value,
})

/** With the three headers of Standard Webhooks. A second try has the same id, and the time of its own. */
export function signed({ key, target }: Pick<HttpCheckServer, 'key' | 'target'>, { clock }: Pick<AskParts, 'clock'>, request: CheckRequest, signal: AbortSignal) {
  const body = JSON.stringify(request)
  const bytes = Buffer.from(body)
  const id = `check_${Bun.randomUUIDv7()}`
  const headersNow = () => {
    const timestamp = String(Math.floor(machineNow(clock).getTime() / 1000))
    return { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signatureOf(key, { id, timestamp, body: bytes }) }
  }
  return { url: target.url, body, headersNow, signal }
}

function read(text: string): CheckAnswer {
  const given = readCheckAnswer(text)
  if (!given.ok) throw new NoAnswer('wrong_answer', given.problem)
  return given.answer
}

async function answerOf({ decision, reason, hide }: CheckAnswer, value: Json, turns: Turns): Promise<OutsideCheckAnswer> {
  // people read it as it is, and the check stops this without a reason as well
  if (decision === 'stop') return { refuse: { reason: reason ?? 'it gives no reason.', forPeople: true }, said: { says: 'refuse', reason } }
  const values = hide.length === 0 ? [] : partsIn(await inTurns(allOf(value), turns), hide)
  // nobody knows what it wanted to hide, so this is no answer
  if (typeof values === 'string') throw new NoAnswer('wrong_answer', values)
  return { ...(decision !== 'go_on' && { said: { says: decision, reason } }), values: values.map((part) => ({ kind: 'own', ...part })) }
}

function* allOf(value: Json): Generator<void, TextPlace[]> {
  const texts: TextPlace[] = []
  for (const text of textsIn(value)) {
    texts.push(text)
    yield
  }
  return texts
}
