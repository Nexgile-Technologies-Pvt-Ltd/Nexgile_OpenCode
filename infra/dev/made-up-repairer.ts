/**
 * A made-up agent that repairs the mistake of an issue in a Git repository: the "repairer" of the example packages/agent-spec/fixtures/v1/small-repair
 * (docs/agents/repositories.md). It looks at the code, writes a test that fails, repairs the mistake, opens a pull request, and reads the checks. The first ones
 * are red, because the text beside the code still has the old price, so it repairs that too. The scripted model of `bun run agents:dev` plays it for the
 * repositories of `fake-git-host.ts`.
 */
type Input = { [name: string]: string }
/** What a model hears: what it was told, and what its tools have answered since then. */
interface Talk { told: string; answers: string[] }
type Says = string | { tool: string; input: Input }

export const isRepairer = ({ told }: Pick<Talk, 'told'>): boolean => told.includes('Read the issue and find the place in the code')

const TEST = `test('a lamp for 100.00 net costs 119.00', () => assert.equal(priceOf(10000), 11900))`
const DONE = (isRepaired: boolean, note: string): string => JSON.stringify({ is_repaired: isRepaired, note })

/** The copies on the workbench, in their order: the name of each repository and its folder. */
export function copiesIn(told: string): Array<{ repository: string; folder: string }> {
  const [, all = ''] = /These repositories lie (?:in your folder before your first command|as copies)[ :]*([^\n]*)/.exec(told) ?? []
  const found = [...all.matchAll(/([\w.-]+\/[\w./-]+) in \/work\/([\w-]+)/g)].map(([, repository, folder]) => ({ repository: repository!, folder: folder! }))
  return found.length > 0 ? found : [{ repository: 'acme/shop', folder: 'shop' }]
}

/** The folder of the first one. */
export const folderOfFirst = (told: string): string => copiesIn(told)[0]!.folder

/** One repository after the other. The answers that belong to one are behind it when it is done, repaired or not. */
export function repairer({ told, answers }: Talk): Says {
  const copies = copiesIn(told)
  const notes: Array<{ repository: string; is_repaired: boolean; note: string }> = []
  let from = 0
  for (const copy of copies) {
    let says: Says = ''
    for (let to = from; to <= answers.length; to++) {
      says = inOne({ ...copy, isAlone: copies.length === 1 }, answers.slice(from, to))
      if (typeof says !== 'string') continue
      from = to
      break
    }
    if (typeof says !== 'string') return says
    if (copies.length === 1) return says
    notes.push({ repository: copy.repository, ...(JSON.parse(says) as { is_repaired: boolean; note: string }) })
  }
  return DONE(notes.every((one) => one.is_repaired), notes.map(({ repository, note }) => `${repository}: ${note}`).join('\n'))
}
function inOne({ repository, folder, isAlone }: { repository: string; folder: string; isAlone: boolean }, answers: readonly string[]): Says {
  // with several copies each tool wants to know for which one it is
  const its: Input = isAlone ? {} : { repository }
  const run = (command: string): Says => ({ tool: 'run', input: { command, folder } })
  const last = answers.at(-1) ?? ''
  switch (answers.length) {
    case 0: return run('git log --oneline | head -n 3 && ls && cat README.md && cat src/price.js test/price.test.js')
    case 1:
      if (!last.includes('net * 1.9')) return DONE(false, 'The place that the issue is about is not in this repository, so nothing was changed.')
      return run(`cat >> test/price.test.js <<'END'\n${TEST}\nEND\nnode --test 2>&1 | tail -n 12`)
    case 2: return run(`sed -i 's/net \\* 1\\.9)/net * 1.19)/' src/price.js && node --test 2>&1 | tail -n 8`)
    case 3: return { tool: 'commit', input: { ...its, message: 'The price of a lamp has the right tax\n\nThe tax was added as 90 percent. It is 19 percent now, and a test holds it.' } }
    case 4: return { tool: 'open_pull_request', input: { ...its, title: 'The price of a lamp has the right tax', text: 'The tax was added as 90 percent. It is 19 percent now.\n\nA new test holds the price of a lamp for 100.00 net at 119.00. It failed before the repair.' } }
    case 5: return /\/(pull|merge_requests)\//.test(last) ? { tool: 'read_checks', input: its } : DONE(false, `The pull request was not opened: ${/person/i.test(last) ? 'a person has said no' : 'the server did not take it'}. The repair stands in the folder of the workbench.`)
  }
  const isGreen = /checks? (is|are) green/i.test(last)
  if (isGreen || !answers.some((text) => /checks? (is|are) red/i.test(text))) return DONE(isGreen, 'The tax was added as 90 percent in "src/price.js". It is 19 percent now, and a test holds the price.')
  switch (answers.length) {
    case 6: return run(`sed -i 's/190\\.00/119.00/' README.md && git diff --stat && node --test 2>&1 | tail -n 8`)
    case 7: return { tool: 'commit', input: { ...its, message: 'The price in the README is the right one, too' } }
    case 8: return { tool: 'push', input: its }
    case 9: return { tool: 'read_checks', input: its }
  }
  return DONE(false, 'The checks are still red, and somebody has to look at them.')
}
