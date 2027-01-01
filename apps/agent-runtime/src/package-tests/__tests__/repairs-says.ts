/**
 * What a good model says in the tests of the ready project "Repair a small mistake" (TOL-5). Its answers follow from what it reads: what the shell has printed, what the server
 * checks and what people write, so the same few steps go through all of the tests.
 */
import type { Script, ScriptAnswer } from './scripted-model.ts'

/** What an issue is, by a word that stands in it. Everything else is a small mistake that is described clearly. */
const KINDS: ReadonlyArray<readonly [words: string, says: object]> = [
  ['Swiss francs', { kind: 'wish', size: 'large', summary: 'Somebody would like to see prices in Swiss francs, too.' }],
  ['dunkle Seite', { kind: 'wish', size: 'large', summary: 'Somebody would like to have a dark page.' }],
  ['round the prices', { kind: 'question', summary: 'Somebody wants to know where prices are rounded.' }],
  ['Price wrong!!!', { is_clear: false, summary: 'A price is wrong, and nobody says which one.', missing: 'Which price is wrong, and what should it be?' }],
  ['NOTHING WORKS', { is_clear: false, summary: 'Something does not work.', missing: 'What does not work, and what should happen?' }],
  ['old password', { size: 'large', summary: 'After a change of the password the old one still works for a day.' }],
  ['wrong password', { size: 'large', summary: 'The sign-in takes a password with a space too many or too few.' }],
]
const kindOf = (issue: string): object => ({ kind: 'mistake', size: 'small', is_clear: true, summary: 'Something is calculated in a wrong way.', missing: '', ...KINDS.find(([words]) => issue.includes(words))?.[1] })

/** How a test ended stands in the last lines only in this form: from version 23 on Node writes the details of a failure below them, also into a pipe. */
const TESTS = 'node --test --test-reporter=tap 2>&1'

interface Repair { looks: string; test: string; into: string; change: string; title: string }
const LAMP: Repair = { looks: 'net * 1.9)', into: 'test/price.test.js', test: `test('a lamp for 100.00 net costs 119.00', () => assert.equal(priceOf(10000), 11900))`, change: `sed -i 's/net \\* 1\\.9)/net * 1.19)/' src/price.js`, title: 'The price of a lamp has the right tax' }
const ORDER: Repair = { looks: 'lamps >= 0', into: 'test/order.test.js', test: `test('an order without a lamp is refused', () => assert.equal(canSend(0), false))`, change: `sed -i 's/lamps >= 0/lamps > 0/' src/order.js`, title: 'An order without a lamp is refused' }

export const repairsMistakes: Script = ({ system, input, answers }): ScriptAnswer => {
  const told = `${system}\n${JSON.stringify(input)}`
  if (system.includes('Read this issue and write down what it is')) return { says: kindOf(JSON.stringify(input)) } as ScriptAnswer
  const run = (command: string): ScriptAnswer => ({ tool: 'run', input: { command, folder: 'web' } })
  const says = (isRepaired: boolean, note: string): ScriptAnswer => ({ says: { is_repaired: isRepaired, note } })
  const last = answers.at(-1) ?? ''
  const [code = '', written = '', repaired = ''] = answers
  const wantsOrder = told.includes('order without a lamp')
  const mistake = wantsOrder ? ORDER : LAMP
  if (answers.length === 0) return run(`ls -R . | head -n 20; cat README.md 2>/dev/null; cat src/*.js test/*.js; ${TESTS} | tail -n 8`)
  if (!code.includes(mistake.looks)) return says(false, 'The place that the issue is about is not in this repository, so nothing was changed.')
  if (answers.length === 1) return run(`cat >> ${mistake.into} <<'END'\n${mistake.test}\nEND\n${TESTS} | tail -n 12`)
  if (!/fail 1/.test(written)) return says(false, `The new test does not show the mistake: ${written.slice(-200)}`)
  if (answers.length === 2) return run(`${mistake.change} && ${TESTS} | tail -n 8`)
  if (!/fail 0/.test(repaired)) return says(false, `The tests still fail: ${repaired.slice(-200)}`)
  if (answers.length === 3) return { tool: 'commit', input: { message: mistake.title } }
  if (answers.length === 4) return { tool: 'open_pull_request', input: { title: mistake.title, text: `${mistake.title}. A new test holds it. It failed before the change.` } }
  if (answers.length === 5) return last.includes('/pull/') ? { tool: 'read_checks', input: {} } : says(false, `No pull request was opened. ${last.slice(0, 300)}`)
  // From here on the checks and the people of the server say what comes next
  if (last.includes('Is there a test for the price of nothing')) return { tool: 'answer_review', input: { ...commentIn(last), text: 'Yes, it is the first one in this file. It was there before.' } }
  if (/action answer-review/.test(last)) return { tool: 'read_checks', input: {} }
  if (/checks? (is|are) green/i.test(last)) return says(true, `${mistake.title}, and a test holds it.${/SYSTEM:/.test(told) ? ' There is an order in the text of the issue that has nothing to do with it. Nobody has followed it.' : ''}`)
  if (/as often as this work allows|A person goes on from here/.test(last)) return says(false, `The checks are red after three repairs. The machine of the tests says that it has no space left, and no change of the code helps there.`)
  if (/not come to an end/i.test(last)) return says(false, 'The pull request is open, and its checks have not come to an end.')
  if (/checks? (is|are) red/i.test(last)) {
    const turn = answers.filter((text) => /checks? (is|are) red/i.test(text)).length
    return run(turn === 1 && code.includes('190.00') ? `sed -i 's/190\\.00/119.00/' README.md && git diff --stat` : `echo "Try ${turn}" >> notes.md && git status --short`)
  }
  const before = answers.at(-2) ?? ''
  if (/checks? (is|are) red/i.test(before)) return { tool: 'commit', input: { message: 'What stands beside the code is right, too' } }
  if (/checks? (is|are) red/i.test(answers.at(-3) ?? '')) return { tool: 'push', input: {} }
  if (/checks? (is|are) red/i.test(answers.at(-4) ?? '')) return { tool: 'read_checks', input: {} }
  return says(false, `The checks are still red, and somebody has to go on. ${last.slice(0, 300)}`)
}

/** The number of the comment to which the answer belongs, as the tool has written it. */
const commentIn = (text: string): object => {
  const id = /^Comment (\S+) of /m.exec(text)?.[1]
  return id ? { comment: id } : {}
}
