/** Facts out of documents (docs/agents/knowledge.md): whether they fit the business map, whether agents hear of them, and which cannot both be true. */
import { finderIn, graphOf, type PlacedFact } from '../graph/index.ts'
import { filePath, type DocumentFacts, TestBaseDocumentsSchema } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

export function checkFacts(known: Known, add: Add): void {
  const { pkg } = known
  checkTests(known, add)
  const files = Object.entries(pkg.facts)
  const reads = Object.values(pkg.reads).filter(({ call }) => 'facts' in call)
  if (files.length === 0 && reads.length === 0) return

  /** The kind of each thing, and the first file that says so. */
  const kinds = new Map<string, { kind: string; file: string }>()
  for (const [id, facts] of files) checkFile(known, id, facts, kinds, add)

  const graph = graphOf(pkg)
  const placeOf = ({ document, id }: { document: string; id: string }) => ({ file: filePath('facts', document), path: ['facts', pkg.facts[document]!.facts.findIndex((fact) => fact.id === id)] })
  for (const [id] of files) {
    const left = graph.left.filter(({ document }) => document === id)
    const gone = left.filter(({ why }) => why === 'gone')
    if (gone.length > 0) {
      add({
        code: 'FACT_GONE', ...placeOf({ document: id, id: gone[0]!.fact.id }),
        message: `${gone.length === 1 ? `The words of the fact "${gone[0]!.fact.id}" do` : `The words of ${gone.length} facts (${listed(gone.map(({ fact }) => fact.id), 5)}) do`} not stand in ${filePath('documents', id)}. No agent hears of ${gone.length === 1 ? 'it' : 'them'}.`,
        fix: `Read the document again. Take the fact out ${HERE}, or write the words that say it now.`,
      })
    }
    const drafts = left.filter(({ why }) => why === 'draft')
    if (drafts.length > 0) {
      add({
        code: 'FACT_NOT_APPROVED', ...placeOf({ document: id, id: drafts[0]!.fact.id }),
        message: `${drafts.length === 1 ? `The fact "${drafts[0]!.fact.id}" is a draft` : `${drafts.length} facts are drafts`} that nobody has approved. No agent hears of ${drafts.length === 1 ? 'it' : 'them'}.`,
        fix: 'Compare it with the document, and approve it on the page Documents of Studio. Or take it out.',
      })
    }
  }
  for (const group of graph.contradictions.slice(0, MOST)) {
    const [first, ...others] = group as [PlacedFact, ...PlacedFact[]]
    add({
      code: 'FACTS_CONTRADICT', ...placeOf(first),
      message: `The fact "${first.id}" and ${others.length === 1 ? `"${others[0]!.id}" in ${filePath('facts', others[0]!.document)}` : `${others.length} others`} cannot all be true: the link "${first.link}" joins a thing to only one other.`,
      fix: `Find out which one is right, and take the others out. When all are right, change "many" in ${filePath('links', first.link)}.`,
    })
  }

  for (const read of reads) {
    if (graph.facts.length > 0 || pkg.connections?.connections[read.connection]?.kind !== 'documents') continue
    add({
      code: 'NO_FACTS', file: filePath('reads', read.id), path: ['call', 'facts'],
      message: `The read "${read.id}" asks for the facts of the documents, and there is none that is approved and stands in its document.`,
      fix: 'Approve facts on the page Documents of Studio. Or take the read out, when nobody uses it.',
    })
  }
}
/** One wrong link can make thousands of them. */
const MOST = 50

function checkFile(known: Known, id: string, { things, facts }: DocumentFacts, kinds: Map<string, { kind: string; file: string }>, add: Add): void {
  const { pkg } = known
  const file = filePath('facts', id)
  if (known.is('documents', id) === 'absent') {
    add({ code: 'FACTS_WITHOUT_DOCUMENT', file, path: ['id'], message: `There is no document "${id}" in this package, so nobody can look these facts up.`, fix: `Add ${filePath('documents', id)}, or take ${file} out.` })
  }
  /** The same missing name is said once in a file. */
  const said = new Set<string>()
  for (const [name, { kind }] of Object.entries(things)) {
    const first = kinds.get(name)
    if (first === undefined) kinds.set(name, { kind, file })
    else if (first.kind !== kind) {
      add({ code: 'THING_OF_TWO_KINDS', file, path: ['things', name, 'kind'], message: `"${name}" is of the kind "${kind}" here, and of the kind "${first.kind}" in ${first.file}. The same name is the same thing.`, fix: `Give one of the two another name, or write the right kind ${HERE}.` })
    }
    if (known.is('objects', kind) !== 'absent' || said.has(`object ${kind}`)) continue
    said.add(`object ${kind}`)
    add({ code: 'UNKNOWN_NAME', file, path: ['things', name, 'kind'], message: `There is no object "${kind}" in this package.${known.ids('objects').length > 0 ? ` There are ${listed(known.ids('objects'))}.` : ''}`, fix: `Write the name of an object that is there ${HERE}, or add the file ${filePath('objects', kind)}.` })
  }
  for (const [index, fact] of facts.entries()) {
    const link = Object.hasOwn(pkg.links, fact.link) ? pkg.links[fact.link]! : undefined
    if (!link) {
      if (known.is('links', fact.link) !== 'absent' || said.has(`link ${fact.link}`)) continue
      said.add(`link ${fact.link}`)
      add({ code: 'UNKNOWN_NAME', file, path: ['facts', index, 'link'], message: `There is no link "${fact.link}" in this package.${known.ids('links').length > 0 ? ` There are ${listed(known.ids('links'))}.` : ''}`, fix: `Write the name of a link that is there ${HERE}, or add the file ${filePath('links', fact.link)}.` })
      continue
    }
    const [from, to] = [things[fact.from]!.kind, things[fact.to]!.kind]
    if (from === link.from.object && to === link.to.object) continue
    const isTurned = to === link.from.object && from === link.to.object
    add({
      code: 'FACT_DOES_NOT_FIT', file, path: ['facts', index, from === link.from.object ? 'to' : 'from'],
      message: `The link "${fact.link}" goes from "${link.from.object}" to "${link.to.object}", and this fact goes from "${from}" to "${to}".`,
      fix: isTurned ? `Change "from" and "to" with each other ${HERE}.` : `Use a link that joins these two kinds ${HERE}, or correct the kind of the thing.`,
    })
  }
}

/** The facts of a knowledge base that a test fills itself (docs/agents/knowledge-facts.md): each is said by the text beside it. */
function checkTests({ pkg }: Known, add: Add): void {
  for (const { id, start = {} } of Object.values(pkg.tests)) {
    for (const [name, value] of Object.entries(start)) {
      const connection = Object.hasOwn(pkg.connections?.connections ?? {}, name) ? pkg.connections!.connections[name]! : null
      const documents = connection?.kind === 'knowledge' ? TestBaseDocumentsSchema.safeParse(value) : null
      for (const [at, { title, text, facts = [] }] of (documents?.data ?? []).entries()) {
        const find = finderIn([text])
        const wrong = facts.findIndex(({ words }) => find(words) < 0)
        if (wrong < 0) continue
        add({
          code: 'TEST_FACT_NOT_SAID', file: filePath('tests', id), path: ['start', name, at, 'facts', wrong, 'words'],
          message: `The words of this fact do not stand in the text of "${title}", which the test gives to "${name}".`,
          fix: 'Copy the words from the text, exactly as they stand there, or add them to the text.',
        })
      }
    }
  }
}
