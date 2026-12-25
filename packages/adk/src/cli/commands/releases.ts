import type { Command } from '../command.ts'
import { EXIT } from '../exit.ts'
import { nameOf, stateOf, type ListedRelease } from '../releases.ts'
import { connect, limitFrom, MOST_LISTED, RUNTIME_EXITS, RUNTIME_OPTIONS } from '../runtime.ts'
import { columns, count, time } from '../text.ts'

export const releases: Command = {
  name: 'releases',
  summary: 'List the installed releases of an area, and which of them new runs take',
  words: '[package]',
  options: { ...RUNTIME_OPTIONS, limit: { value: '<number>', says: `At most so many, the newest first: 20, up to ${MOST_LISTED}.` } },
  more: 'A line has the id of the release, its package and version, whether it is active, its open runs, when it was installed and whose keys\nhave signed it.',
  examples: [{ line: 'nexgile-agents releases refund', says: 'The versions of one package, to find the one to step back to.' }],
  exits: { 0: 'The releases are printed, also when there are none.', 1: 'The Runtime has another version that does not know this.', 2: 'Wrong use, or no address or access key.', ...RUNTIME_EXITS },
  async run(call, around) {
    const limit = limitFrom(call)
    const runtime = await connect(call, around)
    const { releases: found, next } = await runtime.call<{ releases: ListedRelease[]; next: string | null }>('/api/v1/areas/:area/releases', { query: { package: call.words[0], limit } })
    const { id: area, name } = runtime.area
    return {
      exit: EXIT.ok,
      json: { area, releases: found, more: next !== null },
      lines: columns(found.map((one) => [one.id, nameOf(one), stateOf(one), count(one.openRuns, 'open run'), time(one.installedAt), one.signer])),
      notes: [found.length === 0 ? `No releases${call.words[0] === undefined ? '' : ' of this package'} in ${name}.` : next === null ? `${found.length} in ${name}.` : `The newest ${found.length} in ${name}. There are more: --limit shows up to ${MOST_LISTED}.`],
    }
  },
}
