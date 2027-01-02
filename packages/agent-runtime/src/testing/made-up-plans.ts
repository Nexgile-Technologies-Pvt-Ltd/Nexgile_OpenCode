/** What a model says while it plans its own work (FLW-7), read from the request as a real model reads it. For a `ScriptedModel`: null when the request is another one. */
import type { SaidPlan } from '@nexgile/agent-spec/plans'
import type { Json, ModelRequest } from '../contracts/index.ts'
import { dataIn } from './made-up-scores.ts'
import type { ScriptedAnswer } from './scripted-model.ts'

/** What came of a job, as the planner reads it. */
export interface CameOfJob { id: string; title: string; state: string; workers: Array<{ part?: string; state: string; result?: string; missing?: string[]; problem?: string }> }
/** How often the model has answered in this step, from 0, and the request itself. */
interface Place { place: number; request: ModelRequest; signal?: AbortSignal }

type Said<T> = T | ScriptedAnswer | Promise<T | ScriptedAnswer>
export interface MadeUpPlans {
  /** The first plan, or one that a person wants to be otherwise. */
  plan?(asked: Place & { told: string[] }): Said<SaidPlan>
  /** A look at what has come of the jobs. */
  look?(asked: Place & { came: CameOfJob[]; told: string[]; last: string }): Said<SaidPlan>
  /** One share of a job. `job`: its text. `before`: the results that it got. */
  job?(asked: Place & { job: string; share: string; before: Array<{ job: string; part?: string; result: string }>; missing: string }): Said<{ result: string; missing?: string[] }>
  /** All results are put together. */
  whole?(asked: Place & { results: Array<{ job: string; part?: string; result: string }>; missing: string }): Said<Json>
}

/** Of what was asked, without the time that stands below it. */
const lastLine = (text: string): string => text.replace(/\n*\[It is [^\]]*\]$/u, '').split('\n').at(-1)!

export async function planReply(request: ModelRequest, { plan, look, job, whole }: MadeUpPlans, signal?: AbortSignal): Promise<ScriptedAnswer | null> {
  const [first] = request.messages
  if (first?.role !== 'user') return null
  const data = dataIn(first.text)
  const of = (source: string): string[] => data.flatMap((one) => (one.source === source ? [one.text] : []))
  const list = <T>(source: string): T[] => of(source).flatMap((text) => (text.startsWith('[') ? (JSON.parse(text) as T[]) : []))
  const at: Place = { place: request.messages.filter(({ role }) => role === 'assistant').length, request, ...(signal && { signal }) }
  const told = of('What a person has said to you while the work went on')
  const [part] = /^# Your part: .+$/m.exec(request.instructions) ?? []
  const said = await (() => {
    switch (part) {
      case '# Your part: the plan': {
        const came = list<CameOfJob>('What has come of the plan')
        return came.length === 0 ? plan?.({ ...at, told }) : look?.({ ...at, came, told, last: lastLine(first.text) })
      }
      case '# Your part: one job': {
        const [text = ''] = of('your job')
        return job?.({ ...at, job: text, share: /\n\nYour share of it: ([\s\S]*)$/.exec(text)?.[1] ?? '', before: list('Results of the jobs before'), missing: of('What is missing in them')[0] ?? '' })
      }
      case '# Your part: the result':
        return whole?.({ ...at, results: list('The results'), missing: of('What is missing')[0] ?? '' })
      default:
        return undefined
    }
  })()
  if (said === undefined) return null
  return isScripted(said) ? said : JSON.stringify(said)
}

const KEYS = ['text', 'calls', 'pieces', 'fails']
const isScripted = (said: unknown): said is ScriptedAnswer => typeof said === 'string' || (typeof said === 'object' && said !== null && !Array.isArray(said) && KEYS.some((key) => key in said))
