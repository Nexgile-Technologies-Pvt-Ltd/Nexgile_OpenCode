/**
 * WHL-7: what is read for an answer that writes a branch of a product without code, or the pages of the product before it (new-branch-prompt.ts has the
 * words): the approved tree with its answers, what people wrote for the product, and the pages that are there.
 *
 * A page of the product says who the people are and what the words mean, whoever wrote it. Only a text that a person wrote or took over is a source
 * (`isSource`): what this run wrote itself, and what an agent suggested and nobody accepted, asks for nothing.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { readMessage } from '../agent-chat/store.ts'
import { promptPages, writtenPages } from './branch-pages.ts'
import { keptFeatures } from './cut.ts'
import { decidedLines, decidedSince } from './decided.ts'
import { newBranchFeatures, newBranchLines, productPagesLines, type PageToWrite, type ProductPage } from './new-branch-prompt.ts'
import { writtenForProduct, type Written } from './new-product.ts'
import { PRODUCT_PAGES, productPageBody, productPagesThere, productPageTemplates, productPageTitle } from './product-pages.ts'
import type { SourceList } from './source-lines.ts'
import { answerOf, rowsAsDecided } from './tree-decisions.ts'
import { readBeside, readFeatures, type TreeQuestionRow } from './tree-store.ts'
import type { RecoveryTurn } from './work-store.ts'

/** The questions of the tree that somebody answered, and what is still open: what nobody wrote, and the questions without an answer. */
export function settledQuestions(questions: readonly TreeQuestionRow[], needs: readonly string[]): { answers: Array<{ question: string; answer: string }>; needs: string[] } {
  const answers: Array<{ question: string; answer: string }> = []
  const open: string[] = []
  for (const q of questions) {
    const said = answerOf(q)
    if (said) answers.push({ question: q.text, answer: said })
    else open.push(q.text)
  }
  return { answers, needs: [...open, ...needs] }
}

/** What the run wrote of the pages of the product, by their names, while nobody took them over. */
async function drafts(tx: OrgTx, runId: string): Promise<Map<string, { title: string; text: string }>> {
  const out = new Map<string, { title: string; text: string }>()
  for (const page of await writtenPages(tx, runId, { product: [...PRODUCT_PAGES] })) {
    if (page.documentId !== null) continue
    const card = (await readMessage(tx, page.messageId))?.proposals.find((p) => p.id === page.proposalId)
    if (card?.kind === 'document' && card.markdown.trim()) out.set(page.name, { title: page.title, text: card.markdown })
  }
  return out
}

/** The pages of the product in their order, each as far as somebody wrote something on it. */
async function productPages(tx: OrgTx, work: Pick<RecoveryTurn, 'runId' | 'projectId'>, written: readonly Written[]): Promise<ProductPage[]> {
  const there = await productPagesThere(tx, { id: work.runId, projectId: work.projectId })
  const mine = await drafts(tx, work.runId)
  const persons = written.flatMap((w): ProductPage[] => (w.key.startsWith('page:') ? [{ name: w.key.slice('page:'.length), title: w.source.title, text: w.text, isSource: true }] : []))
  const names = new Set(persons.map((p) => p.name))
  const agents = PRODUCT_PAGES.filter((name) => !names.has(name)).flatMap((name): ProductPage[] => {
    const page = there.find((p) => p.name === name)
    const text = page?.suggested ?? mine.get(name)?.text
    return text ? [{ name, title: page?.title ?? mine.get(name)!.title, text, isSource: false }] : []
  })
  return [...persons, ...agents].sort((a, b) => placeOf(a.name) - placeOf(b.name))
}
/** Another page of the product (`steering/product`, or one of a person's own) stands behind those of the starter set. */
const placeOf = (name: string): number => (PRODUCT_PAGES.indexOf(name) + PRODUCT_PAGES.length + 1) % (PRODUCT_PAGES.length + 1)

export interface NewProductAsked {
  work: RecoveryTurn
  userId: string
  language: SpecLanguage
  sources: SourceList | undefined
  questions: boolean
}

/** All that the answer is told; `isProduct`: it writes the pages of the product, not those of features. Null: its branch is gone. */
export async function newProductLines(tx: OrgTx, { work, userId, language, sources, questions }: NewProductAsked): Promise<{ lines: string[]; isProduct: boolean } | null> {
  const branch = work.area?.branch
  if (!branch) return null
  const run = { id: work.runId, projectId: work.projectId, isNew: true }
  // what a person left out of the tree is in no word of the prompt
  const rows = keptFeatures(await readFeatures(tx, run.id))
  const beside = await readBeside(tx, run.id)
  const all = await writtenForProduct(tx, { userId, projectId: work.projectId })
  const settled = settledQuestions(beside.questions ?? [], beside.needs ?? [])
  const decided = decidedLines(await decidedSince(tx, work, userId, null), false)
  const more = { ...settled, written: all.filter((w) => !w.key.startsWith('page:')), questions, ...(sources ? { sources } : {}), ...(decided.length > 0 ? { decided } : {}) }
  if (branch.product) {
    const names = branch.product
    const there = new Map((await productPagesThere(tx, run, names)).map((p) => [p.name, p]))
    const begun = new Map((await writtenPages(tx, run.id, { product: names })).map((p) => [p.name, p]))
    const templates = await productPageTemplates(tx, work.projectId, names)
    const pages = names.flatMap((name): PageToWrite[] => {
      const [page, mine] = [there.get(name), begun.get(name)]
      // written by an earlier answer, by a person, or suggested already
      if (mine?.isWhole || page?.isWritten || page?.suggested) return []
      return [{ name, title: page?.title ?? productPageTitle(name, language), template: page ? productPageBody(page.markdown) : (templates.get(name) ?? ''), documentId: page?.documentId ?? null, left: mine ? { missing: mine.missing } : 'all' }]
    })
    return { lines: productPagesLines({ ...more, pages, language, features: rows.map((r) => ({ name: r.name, sentence: r.sentence, later: r.later === true })), others: await productPages(tx, work, all) }), isProduct: true }
  }
  return { lines: newBranchLines({ ...more, ...newBranchFeatures(branch, rowsAsDecided(rows, beside.questions ?? []), await promptPages(tx, run)), pages: await productPages(tx, work, all) }), isProduct: false }
}
