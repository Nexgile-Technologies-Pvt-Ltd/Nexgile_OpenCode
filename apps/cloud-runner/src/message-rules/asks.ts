/**
 * Asks, for the thread that looks at texts, whoever says what no program can (CTL-13): the platform asks a model of the organisation about a subject, and the
 * checking service of the organisation. The workspace knows neither the address of that service nor its secret.
 *
 * The same words are often looked at twice within seconds: when they are written into the chat of a workstream, and when the chat of the thread gets them. An
 * answer is therefore kept for some minutes, in memory, under a digest of the words. No answer is not kept.
 */
import { createHash } from 'node:crypto'
import type { ServiceAnswer } from '@nexgile/agent-runtime/content-checks/messages'
import {
  MESSAGE_CHECKS_ROUTE, RUNNER_MESSAGE_CHECK_LIMITS as L, RunnerMessageServiceAnswer, type RunnerMessageServiceRequest, RunnerMessageSubjectsAnswer, type RunnerMessageSubjectsRequest,
} from '@nexgile/platform-client/internal'
import type { PlatformApi } from '../platform-api.ts'
import type { AsksOthers } from './checker.ts'
import type { AskedFrom } from './protocol.ts'

const KEPT_MS = 10 * 60_000
const MOST_KEPT = 500
/** What a service wrote in the place of a text stands in memory as long as its answer is kept. */
const MOST_KEPT_TEXT = 100_000

export interface AsksOptions {
  /** With the time that a service or a model may take, and without a second try. */
  api: (timeoutMs: number) => PlatformApi
  token: () => string
  now?: () => number
}

export function createAsks({ api, token, now = Date.now }: AsksOptions): AsksOthers {
  const [services, subjects] = [api((L.serviceSeconds + 5) * 1000), api((L.subjectSeconds + 5) * 1000)]
  const kept = new Map<string, { until: number; answer: unknown }>()
  const once = async <T>(of: readonly unknown[], ask: () => Promise<T>, isAnswer: (answer: T) => boolean): Promise<T> => {
    const key = createHash('sha256').update(JSON.stringify(of)).digest('base64url')
    const known = kept.get(key)
    if (known && known.until > now()) return known.answer as T
    const answer = await ask()
    if (isAnswer(answer)) {
      kept.delete(key)
      kept.set(key, { until: now() + KEPT_MS, answer })
      for (const old of kept.keys()) {
        if (kept.size <= MOST_KEPT) break
        kept.delete(old)
      }
    }
    return answer
  }
  // another place than the ones that the platform knows is no reason to let nobody look
  const of = (from: AskedFrom | undefined) => ({ place: from?.place ?? ('other' as const), ...(from?.person && { userId: from.person }) })

  return {
    async service(ruleId, text, { list, from }, signal): Promise<ServiceAnswer> {
      if (text.length > L.serviceChars) return { said: 'away', problem: 'the text is too long to be sent' }
      const body: RunnerMessageServiceRequest = { ruleId, text, ...of(from) }
      return once([list, body], () => services.call({ method: 'POST', route: `${MESSAGE_CHECKS_ROUTE}/service`, token: token(), body, schema: RunnerMessageServiceAnswer, signal }),
        (answer) => answer.said !== 'away' && (answer.said !== 'changed' || answer.text.length <= MOST_KEPT_TEXT))
    },
    async subjects(rules, text, { list, from }, signal): Promise<string[] | null> {
      if (text.length > L.subjectChars) return null
      const body: RunnerMessageSubjectsRequest = { ruleIds: [...rules], text, ...of(from) }
      return once([list, body.ruleIds, text], async () => (await subjects.call({ method: 'POST', route: `${MESSAGE_CHECKS_ROUTE}/subjects`, token: token(), body, schema: RunnerMessageSubjectsAnswer, signal })).about, (answer) => answer !== null)
    },
  }
}
