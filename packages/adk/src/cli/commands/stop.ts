import type { Command } from '../command.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { connect, REASON, RUNTIME_EXITS, RUNTIME_OPTIONS } from '../runtime.ts'
import { count } from '../text.ts'
import { stoppedThing, type OpenStop, type Stop } from '../stops.ts'

/** What can be stopped, and what names it. */
const COVERS: Record<string, string | null> = { run: 'the id of the run', agent: 'its id in the package', workflow: 'its id in the package', tool: 'its id in the package', connection: 'its name in the area', model: 'the name of the model', area: null }
/** Whether something in the area has the name of the stop. */
interface About { covered: boolean | null; message: string | null; didYouMean: { covers: string; id: string } | null }
/** What `--end` cancels. */
const canceled = (covers: string): string => (covers === 'area' ? 'every open run' : covers === 'run' ? 'the run' : 'its open runs')

export const stop: Command = {
  name: 'stop',
  summary: 'Stop one run, an agent, a workflow, a tool, a connection, a model or the whole area, from this moment on',
  words: '<what> [id]',
  mostWords: 2,
  options: {
    reason: REASON,
    end: { says: 'Also cancel the open runs of a run, a workflow, an agent or the area. This cannot be undone.' },
    'allow-reserve': { says: 'For a model or a connection: let the reserve model answer in its place.' },
    ...RUNTIME_OPTIONS,
  },
  more: '<what> is run, agent, workflow, tool, connection, model or area. Without --end nothing new begins, what runs waits where it is, and it\ngoes on when somebody takes the stop away. It prints the id of the stop. What each stop covers: docs/agents/stops.md.',
  examples: [
    { line: 'nexgile-agents stop tool book-refund --reason "Odd amounts"', says: 'No refund is booked until the stop is taken away.' },
    { line: 'nexgile-agents stop workflow refund --end --reason "Wrong rule"', says: 'Cancels the open runs of the workflow, and lets no step begin.' },
    { line: 'nexgile-agents stop area --reason "We look into something"', says: 'Everything in the area waits.' },
  ],
  exits: { 0: 'The stop holds.', 1: 'There is no such run, it is over, or this cannot be stopped so: the message says why. Or you did not say yes.', 2: 'Wrong use, no reason, or no address or access key.', ...RUNTIME_EXITS },
  async run(call, around) {
    const [covers, id] = call.words
    const { reason } = call.options
    const kinds = Object.keys(COVERS)
    if (covers === undefined || !Object.hasOwn(COVERS, covers)) throw wrongUse(`Say what to stop: nexgile-agents stop <what> [id] --reason <text>, where <what> is one of ${kinds.join(', ')}.`)
    const isArea = COVERS[covers] === null
    if (isArea && id !== undefined) throw wrongUse('The area is that of the access key: write "nexgile-agents stop area" without a name.')
    if (!isArea && id === undefined) throw wrongUse(`Say which ${covers}: nexgile-agents stop ${covers} <id>, with ${COVERS[covers]}.`)
    if (reason === undefined) throw wrongUse('Say why: --reason <text>. It stays in the record of the area.')
    const runtime = await connect(call, around)
    const { id: area, name } = runtime.area
    const form = call.switches.has('end') ? 'end' : 'pause'
    if (form === 'end' && around.ask) {
      const answer = await around.ask(`Cancel ${canceled(covers)}? This cannot be undone. Type yes: `, [`${name} at ${runtime.address}: ${stoppedThing({ covers, id: id ?? null })}`])
      if (answer.trim().toLowerCase() !== 'yes') throw new CommandError(EXIT.problem, 'not_wanted', 'Nothing was stopped.')
    }
    const { stop, covered, message, didYouMean } = await runtime.call<{ stop: Stop } & Partial<About>>('/api/v1/areas/:area/stops', { method: 'POST', body: { covers, ...(isArea ? {} : { id }), form, reason, ...(call.switches.has('allow-reserve') ? { allowsReserve: true } : {}) } })
    // It holds from here on. That nobody can say how much it covers is no reason to report anything else
    const now = await runtime.call<{ stops: OpenStop[] }>('/api/v1/areas/:area/stops').then(({ stops }) => stops.find(({ stopId }) => stopId === stop.stopId), () => undefined)
    const numbers = now && now.openRuns !== null && form === 'pause' ? ` It covers ${count(now.openRuns, 'open run')}.` : ''
    // The Runtime takes any id, because the package can come later, and says when nothing has it. One of before says nothing
    const doubt = covered === undefined && !isArea && covers !== 'run' && !now?.openRuns ? `The Runtime takes every name. Look whether "${id}" is written as in the ${covers === 'connection' || covers === 'model' ? 'settings' : 'package'}: another name stops nothing.` : message
    return {
      exit: EXIT.ok,
      json: { area, stop: { ...now, ...stop }, ...(covered !== undefined && { covered, message, didYouMean }) },
      lines: [stop.stopId],
      notes: [
        `Stopped in ${name}: ${stoppedThing(stop)}. ${form === 'end' ? `The Runtime cancels ${canceled(covers)} now, and nothing new of it begins.` : 'Nothing new of it begins, and what waits goes on when the stop is taken away.'}${numbers}`,
        ...(doubt ? [doubt] : []),
        `To take it away: nexgile-agents stops lift ${stop.stopId} --reason <why>`,
      ],
    }
  },
}
