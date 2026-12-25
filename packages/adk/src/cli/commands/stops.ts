import type { Command } from '../command.ts'
import { EXIT, wrongUse } from '../exit.ts'
import { connect, REASON, RUNTIME_EXITS, RUNTIME_OPTIONS } from '../runtime.ts'
import { stoppedThing, type OpenStop } from '../stops.ts'
import { columns, count, time } from '../text.ts'

export const stops: Command = {
  name: 'stops',
  summary: 'List the stops that hold in an area now, with who set them and why',
  options: RUNTIME_OPTIONS,
  more: 'A line has the id of the stop, its form, what is stopped, since when, how many runs wait at it, who set it, and the reason.',
  examples: [{ line: 'nexgile-agents stops', says: 'The oldest first, those of the whole Runtime too.' }],
  exits: { 0: 'The stops are printed, also when there are none.', 1: 'The Runtime has another version that does not know this.', 2: 'Wrong use, or no address or access key.', ...RUNTIME_EXITS },
  async run(call, around) {
    const runtime = await connect(call, around)
    const { stops: found } = await runtime.call<{ stops: OpenStop[] }>('/api/v1/areas/:area/stops')
    const { id: area, name } = runtime.area
    return {
      exit: EXIT.ok,
      json: { area, stops: found },
      lines: columns(found.map((one) => [one.stopId, one.form, stoppedThing(one), time(one.at), `${count(one.waitingRuns, 'run')} waiting`, one.byName ?? one.by, one.reason])),
      notes: [found.length === 0 ? `Nothing is stopped in ${name}.` : `${found.length} in ${name}.`],
    }
  },
}

export const stopsLift: Command = {
  name: 'stops lift',
  summary: 'Take a stop away, so that what waited goes on',
  words: '<stop>',
  options: { reason: REASON, ...RUNTIME_OPTIONS },
  examples: [{ line: 'nexgile-agents stops lift 0199d2c4-7a51-7c3e-9b7e-2f6d1a5b8c90 --reason "The rule is repaired"', says: 'The id is the one that "nexgile-agents stop" and "nexgile-agents stops" print.' }],
  more: 'Runs that were canceled stay canceled. A stop of the whole Runtime can be taken away only on the server.',
  exits: { 0: 'The stop is taken away.', 1: 'There is no such stop, or it is over already.', 2: 'Wrong use, no reason, or no address or access key.', ...RUNTIME_EXITS },
  async run(call, around) {
    const [id] = call.words
    const { reason } = call.options
    if (id === undefined) throw wrongUse('Say which stop: nexgile-agents stops lift <stop> --reason <text>. "nexgile-agents stops" lists them.')
    if (reason === undefined) throw wrongUse('Say why it may go on: --reason <text>. It stays in the record of the area.')
    const runtime = await connect(call, around)
    await runtime.call('/api/v1/areas/:area/stops/:stop', { method: 'DELETE', params: { stop: id }, body: { reason } })
    return { exit: EXIT.ok, json: { area: runtime.area.id, stopId: id }, notes: [`The stop is taken away in ${runtime.area.name}. What waited at it goes on, unless another stop covers it.`] }
  },
}
