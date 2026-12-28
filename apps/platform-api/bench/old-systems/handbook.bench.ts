/** What `handbook.ts` runs: the comparison of the product, with a real model as its agent. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { OldSpecDifferences, type OldSpecDifference, type OldSpecDifferenceKind } from '@nexgile/platform-client'
import { aDocument, add, app, evidence, P, scene, scripted, useOldSpecsWorld, whole } from '../../src/specs/old-specs/__tests__/world.ts'
import { askModel, type ModelOptions } from './model.ts'

interface Rule {
  text: string
  /** What the handbook says of it: the same, otherwise (of this kind), or nothing. */
  is: 'same' | Exclude<OldSpecDifferenceKind, 'only_handbook'>
  says?: string
  silent?: string
}

const options = JSON.parse(process.env.OLD_SPECS_BENCH!) as ModelOptions & { show: boolean }
const model: ModelOptions = { ...options, key: process.env[options.key]! }
const PLAN = JSON.parse(readFileSync(join(import.meta.dir, 'handbook.json'), 'utf8')) as { rules: Record<string, Rule[]>; onlyHandbook: string[] }
const HANDBOOK = readFileSync(join(import.meta.dir, '../../../../infra/dev/fixtures/policy-demo-handbook.md'), 'utf8').replace(/<!-- page \d+ -->\n\n/g, '')

useOldSpecsWorld()

test('the handbook of the made-up life insurer', async () => {
  const usage = { questions: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }
  // this agent has no tools: whoever goes from the handbook to the documents gets what the tools would have shown
  const documents: string[] = []
  const withDocuments = (prompt: string) => {
    const parts = prompt.split('\n## The old specs\n')
    return parts.length === 2 ? parts.join(`\n## What read_spec_document answered\n\nYou read every document already, so call no tool:\n\n${documents.join('\n')}\n## The old specs\n`) : prompt
  }
  scripted.answer = async (request) => {
    const answer = await askModel(model, withDocuments(request.prompt))
    usage.questions++
    for (const k of ['inputTokens', 'outputTokens', 'costUsd'] as const) usage[k] += answer[k]
    console.error(`answered (${answer.inputTokens} tokens in, ${answer.outputTokens} out)`)
    return { reply: answer.text, usage: { model: model.model, inputTokens: answer.inputTokens, outputTokens: answer.outputTokens, costUsd: answer.costUsd } }
  }

  // one feature document for each program
  const s = await scene({ feature: '# Notes\n\nNothing yet.\n', product: '# Harbour Life\n\nA life insurance company.\n' })
  for (const [n, [file, rules]] of Object.entries(PLAN.rules).entries()) {
    const program = file.slice(file.lastIndexOf('/') + 1).replace(/\.\w+$/, '')
    const ref = (i: number) => `REQ-${program.slice(0, 3).toUpperCase()}${n}-${String(i + 1).padStart(3, '0')}`
    const text = `# ${program}\n\n## Requirements\n\n${rules.map((r, i) => `- ${ref(i)}: ${r.text}`).join('\n')}\n`
    const feature = await aDocument(s.projectId, 'feature', program.toLowerCase(), program, text)
    documents.push(`<untrusted_document id="${feature}">\n${text}</untrusted_document>\n`)
    for (const [i, r] of rules.entries()) await evidence({ ...s, feature }, ref(i), r.text)
  }
  await add(s, 'handbook-2009.md', HANDBOOK)
  const plan = await whole(s)
  expect([plan.state, plan.pause, plan.error]).toEqual(['done', null, null])

  const all: OldSpecDifference[] = []
  for (let cursor: string | null = ''; cursor !== null; ) {
    const page: OldSpecDifferences = OldSpecDifferences.parse((await app.call(P.viewer, 'GET', `${s.url}/${plan.id}/differences?state=open${cursor ? `&cursor=${cursor}` : ''}`)).body)
    all.push(...page.differences)
    cursor = page.nextCursor
  }

  const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
  const rules = Object.values(PLAN.rules).flat()
  const about = new Map(rules.map((r) => [r, all.filter((d) => d.today.text !== null && flat(d.today.text) === flat(r.text))]))
  const differing = rules.filter((r) => r.is !== 'same')
  const alone = PLAN.onlyHandbook.map((text) => all.filter((d) => d.kind === 'only_handbook' && (flat(text).includes(flat(d.handbook!.quote!)) || flat(d.handbook!.quote!).includes(flat(text)))))
  const found = differing.filter((r) => about.get(r)!.length > 0).length + alone.filter((d) => d.length > 0).length
  const rightKind = differing.filter((r) => about.get(r)!.some((d) => d.kind === r.is)).length + alone.filter((d) => d.length > 0).length
  const alarms = rules.filter((r) => r.is === 'same' && about.get(r)!.length > 0)
  const known = new Set([...[...about.values()].flat(), ...alone.flat()].map((d) => d.id))
  const others = all.filter((d) => !known.has(d.id))
  const invented = all.filter((d) => d.handbook?.quote && !flat(HANDBOOK).includes(flat(d.handbook.quote)))
  const silent = rules.filter((r) => r.silent)

  if (options.show) {
    const said = (d: OldSpecDifference) => `${d.kind}: "${d.handbook?.quote ?? 'nothing'}"${d.handbook?.silent ? ` Says nothing about ${d.handbook.silent}.` : ''}`
    for (const r of rules) {
      const is = about.get(r)!
      if (is.length === (r.is === 'same' ? 0 : 1) && (r.is === 'same' || is[0]!.kind === r.is) && !r.silent) continue
      console.log(`\n${r.text}\n   planned: ${r.is}${r.says ? `: "${r.says}"` : ''}${r.silent ? ` (silent: ${r.silent})` : ''}\n   ${is.map(said).join('\n   ') || 'no difference'}`)
    }
    for (const [i, d] of alone.entries()) if (d.length === 0) console.log(`\nonly in the handbook, not found: ${PLAN.onlyHandbook[i]}`)
    for (const d of others) console.log(`\nnot planned: ${said(d)}${d.today.text ? `\n   today: ${d.today.text}` : ''}`)
  }
  const planned = differing.length + PLAN.onlyHandbook.length
  const share = (n: number, of: number) => `${n} of ${of} (${((100 * n) / Math.max(1, of)).toFixed(1)} %)`
  console.log(`
| Measured | Result |
|---|---|
| Model | ${model.model} |
| Differences planned | ${planned} |
| Found | ${share(found, planned)} |
| With the right kind | ${share(rightKind, planned)} |
| Rules that say the same, called different | ${share(alarms.length, rules.length - differing.length)} |
| Other differences shown | ${others.length} |
| Conditions that the handbook does not mention, named | ${share(silent.filter((r) => about.get(r)!.some((d) => d.handbook?.silent)).length, silent.length)} |
| Quotes that do not stand in the handbook | ${invented.length} |
| Questions, tokens in, out | ${usage.questions}, ${usage.inputTokens}, ${usage.outputTokens} |
| Cost | US$${usage.costUsd.toFixed(4)} |`)
  expect(invented).toEqual([])
  expect(found).toBeGreaterThanOrEqual((35 / 40) * planned)
  expect(rightKind).toBeGreaterThanOrEqual((32 / 40) * planned)
}, 3_600_000)
