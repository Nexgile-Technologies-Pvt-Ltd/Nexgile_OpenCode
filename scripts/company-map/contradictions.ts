/**
 * `bun run map:contradictions` (USE-5, #2469): holds a document of requirements with 15 planted sentences that say something else than the company map, and 15 that only look like it, against what the
 * checks of a document find, and what the agent's "Analyze requirements" finds (docs/specs/terms.md#when-a-requirement-says-something-else). A program counts, and no model judges.
 *
 *   bun run map:contradictions                                                   what the program finds alone, for free
 *   bun run map:contradictions --model deepseek-flash --key DEEPSEEK_API_KEY     with the agent too, three times. `--key` is the name of the variable, never the key
 *
 *   --runs 3        how often. Every run is told, never the best one alone
 *   --thinking      lets the model think first, which takes minutes. Without it the model answers at once
 *   --show          says which sentence was missed, and every finding that is none
 *
 * The prompt and the reader of the answer are those of the product. Everything is made up, and nothing of a customer can come into it.
 */
import { parseArgs } from 'node:util'
import { otherMeaning } from '@nexgile/agent-ontology/sayings'
import { buildAnalyzeRequirementsJobPrompt, parseAnalyzeRequirementsJobReply } from '../../packages/spec-model/src/agent-jobs-checks.ts'
import { analyzeRequirements } from '../../packages/spec-model/src/analyze.ts'
import { HARMLESS, PLANTED, PLANTED_WORD, SHOP_MAP, shopRequirements } from '../../packages/spec-model/src/__tests__/map-contradictions.ts'
import { parseRequirementsMd } from '../../packages/spec-model/src/ears.ts'
import { mapMeaningDifferences } from '../../packages/spec-model/src/map-meaning.ts'
import { entryOfTerm, termsOfMap } from '../../packages/spec-model/src/map-words.ts'

/** Something that was found: the entry, and the criterion, or null for the list of words of the document. */
export interface Finding { entry: string; criterion: string | null; message: string }
export interface Counted { found: number; of: number; missed: string[]; wrong: Finding[] }

const ALL = [...PLANTED.map((one, at) => ({ ...one, criterion: `1.${at + 1}` })), { ...PLANTED_WORD, criterion: null }]
/** One that stands at a planted sentence about its entry is right. Everything else is a wrong one. */
export function count(findings: readonly Finding[]): Counted {
  const isRight = (one: (typeof ALL)[number], { entry, criterion }: Finding) => one.entry === entry && one.criterion === criterion
  const missed = ALL.filter((one) => !findings.some((finding) => isRight(one, finding)))
  return { found: ALL.length - missed.length, of: ALL.length, missed: missed.map(({ text }) => text), wrong: findings.filter((finding) => !ALL.some((one) => isRight(one, finding))) }
}

const markdown = shopRequirements()
const terms = termsOfMap(SHOP_MAP, [], 'en')
/** The criterion of each line of the document. */
function criterionAt(line: number): string | null {
  const at = markdown.split('\n').slice(0, line)
  const requirement = at.findLastIndex((text) => text.startsWith('### Requirement'))
  return requirement < 0 ? null : `${/\d+/.exec(at[requirement]!)![0]}.${/^\d+/.exec(at[line - 1]!)?.[0]}`
}
export const byProgram = (): Finding[] => mapMeaningDifferences(markdown, terms, otherMeaning).map(({ entry, line, by }) => ({ entry, criterion: criterionAt(line), message: by }))

interface Answer { findings: Finding[]; input: number; output: number; seconds: number }
async function byAgent(model: string, apiKey: string, thinking: boolean): Promise<Answer> {
  const parsed = parseRequirementsMd(markdown)
  const criterionIds = parsed.requirements.flatMap(({ criteria }) => criteria.map(({ id }) => id))
  const prompt = buildAnalyzeRequirementsJobPrompt({ specName: 'Returns', requirementsMarkdown: markdown, analysis: analyzeRequirements(parsed), repositoryAvailable: false, criterionIds, mapWords: terms })
  const from = performance.now()
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST', headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(900_000),
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }], max_tokens: 64_000, thinking: { type: thinking ? 'enabled' : 'disabled' } }),
  })
  // the answer of a refusal can name the key
  if (!response.ok) throw new Error(`The model answered ${response.status}.`)
  const body = (await response.json()) as { choices: Array<{ finish_reason: string; message: { content: string } }>; usage: { prompt_tokens: number; completion_tokens: number } }
  const says = Object.fromEntries(SHOP_MAP.map(({ entry, title, meaning }) => [entry, `${title}: ${meaning}`]))
  const read = parseAnalyzeRequirementsJobReply(body.choices[0]!.message.content, { criterionIds: new Set(criterionIds), requirementIds: new Set(parsed.requirements.map(({ id }) => id)), map: { says, document: markdown } })
  if (!read) throw new Error(`The answer has no list of findings: ${body.choices[0]!.finish_reason}, ${body.usage.completion_tokens} tokens, ${body.choices[0]!.message.content.slice(0, 300)}`)
  const findings = read.flatMap(({ category, entry, criterionId, message }) => (category === 'company-map' ? [{ entry: entry!, criterion: criterionId ?? null, message }] : []))
  return { findings, input: body.usage.prompt_tokens, output: body.usage.completion_tokens, seconds: (performance.now() - from) / 1_000 }
}

/** What both found, each place once. */
const both = (one: readonly Finding[], two: readonly Finding[]): Finding[] => [...new Map([...one, ...two].map((finding) => [`${finding.entry} ${finding.criterion}`, finding])).values()]

if (import.meta.main) {
  const { values } = parseArgs({ options: { model: { type: 'string' }, key: { type: 'string' }, runs: { type: 'string', default: '3' }, show: { type: 'boolean', default: false }, thinking: { type: 'boolean', default: false } } })
  const say = (who: string, counted: Counted, more = '') => {
    console.log(`${who}: ${counted.found} of ${counted.of} found, ${counted.wrong.length} wrong${more}`)
    if (!values.show) return
    for (const text of counted.missed) console.log(`  missed: ${text}`)
    for (const { entry, criterion, message } of counted.wrong) console.log(`  wrong: ${criterion ?? 'words'} ${entry}: ${message}`)
  }
  const program = byProgram()
  console.log(`${ALL.length} planted, ${HARMLESS.length} that only look like it, ${entryOfTerm(terms[0]!.id) ? SHOP_MAP.length : 0} entries`)
  say('the program', count(program))
  if (values.model) {
    const apiKey = process.env[values.key ?? '']
    if (!apiKey) throw new Error('--key is the name of a variable that holds the key')
    const runs = await Promise.all(Array.from({ length: Number(values.runs) }, () => byAgent(values.model!, apiKey, values.thinking)))
    for (const [at, { findings, input, output, seconds }] of runs.entries()) {
      say(`run ${at + 1}, the agent`, count(findings), `, ${input} + ${output} tokens, ${seconds.toFixed(1)} s`)
      say(`run ${at + 1}, both together`, count(both(program, findings)))
    }
  }
}
