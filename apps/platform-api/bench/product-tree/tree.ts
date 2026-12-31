/**
 * WHL-1: how good the tree is that a real model makes of a product (README.md). The prompts, the parts, the checks and the
 * count are those of the product (`src/specs/recovery`); only the queue, the Git host and the database are left out.
 *
 *   DEEPSEEK_API_KEY=... bun bench/product-tree/tree.ts --code <folder> [--code <folder>] [--documents <folder or file>] [--out tree.json]
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { parseArgs } from 'node:util'
import { fileOutline } from '@nexgile/shared/codebase-index/file-outline'
import { buildComparePrompt, buildReadPartPrompt, buildTreePrompt, buildTreeRepairPrompt, nameFault, parseCompareReply, parsePartReply, parseTreeReply, repairTree, type PartItem, type TreeAnswer } from '@nexgile/spec-model/product-reading'
import { atOnce, askModel, type Answered, type ModelOptions } from '../old-systems/model.ts'
import { codeParts, documentParts, READ_LIMITS, sortFiles, type DocumentToRead } from '../../src/specs/recovery/read-parts.ts'
import { documentItems } from '../../src/specs/recovery/reading-kind.ts'
import type { ReadingAnswer, ReadingKind, ReadingPart, ReadingRow } from '../../src/specs/recovery/reading-store.ts'
import { comparedOf, lastTree, nextStep, readProduct, toRepair, writtenTree } from '../../src/specs/recovery/reading-tree.ts'
import { guidesOf } from '../../src/specs/recovery/reading-documents.ts'
import { keptAnswer, sourceKey, type KeyMeaning } from '../../src/specs/recovery/tree-findings.ts'
import { unreadRows } from '../../src/specs/recovery/tree-places.ts'

const { values } = parseArgs({
  options: {
    code: { type: 'string', multiple: true },
    documents: { type: 'string', multiple: true, default: [] },
    language: { type: 'string', default: 'English' },
    quick: { type: 'string', default: 'deepseek-flash' },
    model: { type: 'string', default: 'deepseek-v4-pro' },
    address: { type: 'string', default: 'https://api.deepseek.com/v1' },
    key: { type: 'string', default: 'DEEPSEEK_API_KEY' },
    /** How much the model of each step thinks: `off`, `low` or `high`. */
    thinking: { type: 'string', default: 'code=off,documents=off,tree=off,compare=off' },
    /** Keeps the answers: the same question is not paid for twice. */
    keep: { type: 'string', default: '' },
    out: { type: 'string', default: '' },
    /** Shows what would be asked and what it is likely to cost, and asks nothing. */
    dry: { type: 'boolean', default: false },
  },
})
const key = process.env[values.key]
if (!values.code?.length || (!key && !values.dry)) {
  console.error('Say --code <folder>, and set the key of the model.')
  process.exit(2)
}

/** US dollars for a million tokens at the dearest hour of the day: in, out. */
const PRICES: Record<string, [number, number]> = { 'deepseek-flash': [0.3, 1.2], 'deepseek-v4-pro': [1.32, 3.96] }
type Step = 'code' | 'documents' | 'tree' | 'compare'
const thinking = Object.fromEntries(values.thinking.split(',').map((x) => x.split('='))) as Record<Step, string>
/** A model of the catalogue answers as long as it can (384,000 tokens here). Its words for the levels are those that the runner's engine sends: the large one knows no `low`. */
const optionsOf = (step: Step): ModelOptions => {
  const model = step === 'code' || step === 'compare' ? values.quick : values.model
  const level = thinking[step] === 'low' && model === 'deepseek-v4-pro' ? 'high' : thinking[step]
  return { model, kind: 'openai-compatible', address: values.address, key: key ?? '', prices: PRICES[model] ?? [0, 0], keep: values.keep || null, maxTokens: 128_000, extra: level === 'off' ? { thinking: { type: 'disabled' } } : { thinking: { type: 'enabled' }, reasoning_effort: level } }
}
const spent = { asked: 0, input: 0, output: 0, usd: 0 }
async function ask(step: Step, prompt: string): Promise<string> {
  const at = performance.now()
  const a: Answered = await askModel(optionsOf(step), prompt)
  console.log(`  ${step}: ${a.inputTokens} tokens in, ${a.outputTokens} out, an answer of ${a.text.length} characters, ${Math.round((performance.now() - at) / 1000)} s`)
  spent.asked++
  spent.input += a.inputTokens
  spent.output += a.outputTokens
  spent.usd += a.costUsd
  return a.text
}

const IGNORED = /(?:^|\/)(?:node_modules|\.git|dist|\.turbo)\//
const filesBelow = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => relative(dir, join(f.parentPath, f.name)).replaceAll('\\', '/')).filter((f) => !IGNORED.test(`/${f}`)).sort()

const began = performance.now()
const repositories = values.code.map((dir) => {
  const files = new Map(filesBelow(dir).map((path) => [path, { type: 'blob' as const, size: statSync(join(dir, path)).size, link: false, sha: '' }]))
  const sorted = sortFiles(files as never, { folders: [], files: new Set() }, new Set())
  return { ...sorted, id: basename(dir), dir, files }
})
const names = new Map(repositories.map((r) => [r.id, `acme/${r.id}`]))
const textOf = new Map(values.documents.flatMap((at) => (statSync(at).isDirectory() ? filesBelow(at).map((f) => [f, join(at, f)] as const) : [[basename(at), at] as const])).map(([title, file]) => [title, readFileSync(file, 'utf8')]))
const documents: DocumentToRead[] = [...textOf].map(([title, text]) => ({ kind: 'knowledge', id: title, title, chars: text.length }))
const guides = repositories.flatMap((r) => guidesOf(r.id, r.files as never, () => false))

const code = codeParts(repositories.map((r) => ({ id: r.id, code: r.code })))
const papers = documentParts([...documents, ...guides])
let position = 0
const row = (kind: ReadingKind, repositoryId: string | null, part: ReadingPart): ReadingRow => ({ id: `r${++position}`, runId: 'run', projectId: 'project', position, kind, repositoryId, commitSha: null, part, state: 'waiting', tries: 0, agentJobId: null, maxCostUsd: null, costUsd: 0, model: null, answer: null, error: null, startedAt: null, endedAt: null })
const rows: ReadingRow[] = [
  ...code.parts.map((p) => row('code', p.repositoryId, { files: p.files, ...(p.rest.length > 0 ? { rest: p.rest } : {}), isWhole: code.isWhole })),
  ...papers.parts.map((pieces) => row('documents', null, { pieces })),
]
const parts = rows.length
console.log(`${repositories.length} repositories, ${repositories.reduce((n, r) => n + r.files.size, 0)} files, ${repositories.reduce((n, r) => n + r.code.length, 0)} of them code, ${code.opened} opened${code.isWhole ? ' whole' : ' as outlines'}; ${papers.read} documents; ${parts} parts`)

function promptOf(r: ReadingRow): { prompt: string; meaning: Map<string, KeyMeaning> } {
  const meaning = new Map<string, KeyMeaning>()
  const place = { part: r.position, of: parts, language: values.language, repositories: repositories.length }
  if (r.kind === 'documents') {
    const text = (p: { kind: string; id: string; title: string }): string => (p.kind === 'knowledge' ? textOf.get(p.id)! : readFileSync(join(repositories.find((x) => x.id === p.id)!.dir, p.title), 'utf8'))
    const texts = new Map(r.part.pieces!.map((p) => [sourceKey(p), { text: text(p), counts: '', date: null }]))
    return { prompt: buildReadPartPrompt({ ...place, kind: 'documents', items: documentItems(r.part.pieces!, texts, meaning) }), meaning }
  }
  const { dir } = repositories.find((x) => x.id === r.repositoryId)!
  const items = r.part.files!.map((path, i): PartItem => {
    const text = readFileSync(join(dir, path), 'utf8')
    const isWhole = r.part.isWhole === true && text.length <= READ_LIMITS.wholeFileChars
    meaning.set(`F${i + 1}`, path)
    return { key: `F${i + 1}`, name: path, text: isWhole ? text : fileOutline(path, text, READ_LIMITS.outlineChars), ...(isWhole ? {} : { isCut: true }) }
  })
  return { prompt: buildReadPartPrompt({ ...place, kind: 'code', items }), meaning }
}
const done = (r: ReadingRow, answer: ReadingAnswer | null): void => void Object.assign(r, answer ? { state: 'done', answer } : { state: 'failed', error: 'no_verdict' })

if (values.dry) {
  const chars = rows.map((r) => ({ kind: r.kind, chars: promptOf(r).prompt.length }))
  console.log(chars.map((c) => `${c.kind} ${c.chars}`).join('\n'))
  process.exit(0)
}

await atOnce(6, rows, async (r) => {
  const { prompt, meaning } = promptOf(r)
  for (let tries = 1; tries <= 2 && r.state === 'waiting'; tries++) {
    const said = parsePartReply(await ask(r.kind as 'code' | 'documents', tries === 1 ? prompt : `${prompt}\n`), r.kind as 'code' | 'documents', [...meaning.keys()])
    if (said || tries === 2) done(r, said && { findings: keptAnswer(said, meaning) })
  }
  console.log(`part ${r.position} of ${parts}: ${r.state}, ${r.answer?.findings?.length ?? 0} findings, ${Math.round((performance.now() - began) / 1000)} s`)
})
const read = Math.round((performance.now() - began) / 1000)

const product = readProduct(rows, names)
let made: TreeAnswer
for (;;) {
  const step = nextStep(rows, () => product)
  if (step.do === 'write') {
    made = step.tree
    break
  }
  if (step.do === 'compare') {
    await atOnce(6, step.features.map((features) => row('compare', null, { features })), async (r) => {
      rows.push(r)
      const features = comparedOf(lastTree(rows)!, product, r.part.features!)
      const differs = parseCompareReply(await ask('compare', buildComparePrompt({ features, language: values.language })), features)
      done(r, differs && { differs })
      if (!differs) console.log(`nothing in the answer about ${r.part.features!.join(', ')}`)
    })
    continue
  }
  if (step.do !== 'add') throw new Error(step.do)
  const r = row(step.kind, null, {})
  rows.push(r)
  const before = lastTree(rows)
  const repair = step.kind === 'repair' ? toRepair(rows, product, rows.filter((x) => x.kind === 'repair').length)! : null
  if (repair) console.log(`asked once more: ${repair.names.map((n) => JSON.stringify(n)).join(', ')}${repair.without.length > 0 ? `; ${repair.without.length} findings without a place` : ''}${repair.apart.length > 0 ? `; held apart: ${repair.apart.map((x) => x.code).join(', ')}` : ''}${repair.oneSided ? `; only documents: ${repair.oneSided.onPaper.map((x) => x.code).join(', ')}; only code: ${repair.oneSided.inCode.map((x) => x.code).join(', ')}` : ''}`)
  const reply = await ask('tree', repair ? buildTreeRepairPrompt({ tree: before!, ...repair, language: values.language }) : buildTreePrompt({ findings: product.findings, pages: [], folders: product.folders, repositories: product.repositories.map((x) => names.get(x.repositoryId)!), language: values.language }))
  const tree = repair ? repairTree(reply, before!, repair) : parseTreeReply(reply, { findings: product.findings, pages: [] })
  if (!tree) throw new Error(`no tree in the answer: ${reply.slice(0, 500)}`)
  done(r, { tree })
}
const leftOut = unreadRows(repositories.map((r) => ({ repositoryId: r.id, code: r.code.map((f) => f.path), unread: r.unread })))
const tree = writtenTree(made, product, { read: [], leftOut }, [])
const all = repositories.reduce((n, r) => n + r.files.size, 0)

const show = (under: string | null, level: number): void => {
  for (const f of tree.features.filter((x) => x.under === under)) {
    console.log(`${'  '.repeat(level)}${f.code}  ${f.name}  (${f.files} files, ${f.sources.length} sources)${f.differs.map((d) => `\n${'  '.repeat(level)}    ! ${d.kind}: ${d.text}`).join('')}`)
    show(f.code, level + 1)
  }
}
show(null, 0)
for (const s of tree.shared) console.log(`shared: ${s.name} (${s.files})`)
for (const l of tree.leftOut) console.log(`left out: ${l.text || l.kind} (${l.files}): ${l.why}`)
const { count } = tree
const folders = tree.features.filter((f) => nameFault(f.name, product.plainFolders))
console.log(JSON.stringify({ files: all, count, missing: all - count.files, features: tree.features.length, top: tree.features.filter((f) => f.under === null).length, namedLikeFolders: folders.map((f) => f.name), secondsToRead: read, seconds: Math.round((performance.now() - began) / 1000), spent }))
if (values.out) writeFileSync(values.out, JSON.stringify(tree, null, 1))
