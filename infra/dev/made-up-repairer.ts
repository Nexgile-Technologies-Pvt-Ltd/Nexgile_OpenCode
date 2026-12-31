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

/** The folder of the first copy. The example has one repository in each run. */
export const folderOfFirst = (told: string): string => /These repositories lie [^\n]*? in \/work\/([\w-]+)/.exec(told)?.[1] ?? 'shop'

export function repairer({ told, answers }: Talk): Says {
  const folder = folderOfFirst(told)
  const run = (command: string): Says => ({ tool: 'run', input: { command, folder } })
  const last = answers.at(-1) ?? ''
  switch (answers.length) {
    case 0: return run('git log --oneline | head -n 3 && ls && cat README.md && cat src/price.js test/price.test.js')
    case 1:
      if (!last.includes('net * 1.9')) return DONE(false, 'The place that the issue is about is not in this repository, so nothing was changed.')
      return run(`cat >> test/price.test.js <<'END'\n${TEST}\nEND\nnode --test 2>&1 | tail -n 12`)
    case 2: return run(`sed -i 's/net \\* 1\\.9)/net * 1.19)/' src/price.js && node --test 2>&1 | tail -n 8`)
    case 3: return { tool: 'commit', input: { message: 'The price of a lamp has the right tax\n\nThe tax was added as 90 percent. It is 19 percent now, and a test holds it.' } }
    case 4: return { tool: 'open_pull_request', input: { title: 'The price of a lamp has the right tax', text: 'The tax was added as 90 percent. It is 19 percent now.\n\nA new test holds the price of a lamp for 100.00 net at 119.00. It failed before the repair.' } }
    case 5: return /\/(pull|merge_requests)\//.test(last) ? { tool: 'read_checks', input: {} } : DONE(false, `The pull request was not opened: ${/person/i.test(last) ? 'a person has said no' : 'the server did not take it'}. The repair stands in the folder of the workbench.`)
  }
  const isGreen = /checks? (is|are) green/i.test(last)
  if (isGreen || !answers.some((text) => /checks? (is|are) red/i.test(text))) return DONE(isGreen, 'The tax was added as 90 percent in "src/price.js". It is 19 percent now, and a test holds the price.')
  switch (answers.length) {
    case 6: return run(`sed -i 's/190\\.00/119.00/' README.md && git diff --stat && node --test 2>&1 | tail -n 8`)
    case 7: return { tool: 'commit', input: { message: 'The price in the README is the right one, too' } }
    case 8: return { tool: 'push', input: {} }
    case 9: return { tool: 'read_checks', input: {} }
  }
  return DONE(false, 'The checks are still red, and somebody has to look at them.')
}
