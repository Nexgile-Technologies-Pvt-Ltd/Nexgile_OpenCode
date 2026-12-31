/**
 * Has a real model explain the 60 made-up pull requests of PRQ-1 (scripts/review-eval/cases.ts), and looks for each line that its sentences name in the
 * difference itself, without the code that checks it in the service. By hand, and it costs money (some cents): it stops at `--most` dollars.
 *
 *     DEEPSEEK_API_KEY=… bun apps/platform-api/src/pull-requests/explain/__tests__/real-model.ts [--model deepseek-flash] [--cases 60] [--most 1] [--out folder]
 *
 * It exits with 1 when a sentence that the page would show names a line that is not there, or fewer than 200 sentences came.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { CASES, type Case } from '../../../../../../scripts/review-eval/cases.ts'
import { filesOf, REPOSITORY } from '../../../../../../scripts/review-eval/judge.ts'
import { chatModelsOf } from '../../../modules/ai-settings/cowork-models.ts'
import type { FileToRead } from '../../../specs/repo-sync/request-to-read.ts'
import { modelOf } from '../../../wiki/model.ts'
import { objectIn } from '../../../wiki/plan.ts'
import { changesOf } from '../../read.ts'
import { explainedIn } from '../answer.ts'
import { QUESTION_LIMITS, questionOf } from '../question.ts'

const { values: args } = parseArgs({ options: { model: { type: 'string', default: 'deepseek-flash' }, cases: { type: 'string', default: '60' }, most: { type: 'string', default: '1' }, out: { type: 'string' } } })
const apiKey = process.env.DEEPSEEK_API_KEY
if (!apiKey) {
  console.error('DEEPSEEK_API_KEY is not set')
  process.exit(2)
}
const asked = chatModelsOf({ presetId: 'deepseek', providerType: 'pi', baseUrl: null }).find((one) => one.id === args.model)
if (!asked) throw new Error(`There is no model ${args.model}`)
const model = modelOf({ asked, priced: true }, args.model, { apiKey, hold: async () => null, counted: async () => {} })

/** The difference as `git diff` writes it, with three lines around. */
function differenceOf(change: Case): FileToRead[] {
  const dir = mkdtempSync(join(tmpdir(), 'explain-'))
  try {
    return Object.entries(filesOf(change)).map(([path, text]) => {
      const now = join(dir, path)
      mkdirSync(dirname(now), { recursive: true })
      writeFileSync(now, text)
      const { stdout } = Bun.spawnSync(['git', 'diff', '--no-index', '--no-color', '--', join(REPOSITORY, path), now])
      const all = stdout.toString()
      const patch = all.slice(all.indexOf('\n@@ ') + 1).trimEnd()
      const count = (sign: string) => patch.split('\n').filter((l) => l.startsWith(sign)).length
      return { path, previousPath: null, status: 'modified', additions: count('+'), deletions: count('-'), patch, without: null }
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The numbers of the lines on one side, counted here once more. */
function numbersOf(patch: string, side: 'old' | 'new'): Set<number> {
  const numbers = new Set<number>()
  let [before, after] = [0, 0]
  for (const row of patch.split('\n')) {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(row)
    if (head) [before, after] = [Number(head[1]), Number(head[2])]
    else {
      if (row[0] !== '+') (side === 'old' && numbers.add(before), before++)
      if (row[0] !== '-') (side === 'new' && numbers.add(after), after++)
    }
  }
  return numbers
}

const sum = { calls: 0, usd: 0, in: 0, out: 0, wrote: 0, shown: 0, places: 0, wrong: 0, unusable: [] as string[], untold: 0, seconds: [] as number[] }
const left = CASES.slice(0, Number(args.cases))
if (args.out) mkdirSync(args.out, { recursive: true })
await Promise.all(Array.from({ length: 10 }, async () => {
  for (let change = left.shift(); change; change = left.shift()) {
    if (sum.usd >= Number(args.most)) return
    const difference = differenceOf(change)
    const { files, groups } = changesOf(difference, 'a'.repeat(40))
    const question = questionOf({ title: change.title, body: change.body, headRef: change.id, baseRef: 'main', commits: [{ title: change.title }] }, files, groups)!
    const began = performance.now()
    const answer = await model.ask(question, { signal: AbortSignal.timeout(180_000), maxTokens: QUESTION_LIMITS.answerTokens })
    sum.seconds.push((performance.now() - began) / 1_000)
    sum.calls++
    sum.usd += answer.usd
    sum.in += answer.tokensIn
    sum.out += answer.tokensOut
    const raw = objectIn(answer.text)
    for (const list of ['what', 'risks', 'untested']) sum.wrote += Array.isArray(raw?.[list]) ? (raw[list] as unknown[]).length : 0
    const said = explainedIn(answer.text, files, question)
    if (args.out) writeFileSync(join(args.out, `${change.id}.json`), JSON.stringify({ case: change, raw: answer.text, said }, null, 2))
    if (!said) {
      sum.unusable.push(change.id)
      continue
    }
    const read = new Set(said.order.flatMap((g) => g.paths))
    sum.untold += files.filter((f) => !read.has(f.path)).length
    for (const { places } of [...said.what, ...said.risks, ...said.untested]) {
      sum.shown++
      for (const place of places) {
        sum.places++
        const patch = difference.find((f) => f.path === place.path)?.patch
        const lines = patch ? numbersOf(patch, place.side) : new Set<number>()
        for (let n = place.from; n <= place.to; n++) {
          if (!lines.has(n)) {
            sum.wrong++
            console.error(`${change.id}: ${place.path}:${place.side} ${n} is not in the difference`)
            break
          }
        }
      }
    }
  }
}))
sum.seconds.sort((a, b) => a - b)
console.log(`${args.model}: ${sum.calls} questions, ${sum.in} tokens in, ${sum.out} out, ${sum.usd.toFixed(4)} US dollars; half took ${sum.seconds[Math.floor(sum.calls / 2)]?.toFixed(1)} s, the longest ${sum.seconds.at(-1)?.toFixed(1)} s`)
console.log(`${sum.wrote} sentences written, ${sum.shown} shown with ${sum.places} places; places whose lines are not there: ${sum.wrong}; answers that could not be used: ${sum.unusable.length} ${sum.unusable.join(', ')}; files in no group: ${sum.untold}`)
process.exit(sum.wrong > 0 || (args.cases === '60' && sum.shown < 200) ? 1 : 0)
