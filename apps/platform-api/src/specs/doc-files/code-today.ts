/**
 * QAL-2: what a Word file or a PDF of documents says of the places where the code does something else today (code-today/read.ts): a remark below
 * each of them, a line under the title, and a list at the end. Who gets the file cannot open the project, and would take a requirement for
 * what the product does. The remarks are read for the people of the project only, with what they may see of the code.
 */
import type { OrgTx } from '@nexgile/db'
import { codeTodayWords, forFile, type CodeToday } from '@nexgile/platform-client'
import { acceptedTree, documentTree, parseSpecMarkdown, type SpecDocumentKind } from '@nexgile/spec-editor'
import { kindOfAnchorId, sourceAnchorsOf, writtenAnchorId, type SourceAnchor } from '@nexgile/spec-model/source-anchors'
import type { DocFileAppendix, DocFileDocument, DocFileRemark } from '../../doc-files/content.ts'
import { placesOf } from '../../doc-files/items.ts'
import { actionsOf } from '../../drift/differences/rights.ts'
import { codeToday, placeKey } from '../code-today/read.ts'
import { syncProjectRules } from '../feature-rules.ts'
import { NAMED_CHARS, namedPlace, type Translate } from './words.ts'

/** A place that says something else than the code does, in the words of the file. */
export interface OtherToday {
  anchor: SourceAnchor
  lines: string[]
}

/**
 * What is known of these documents, by `placeKey`. `readable`: the repositories whose code the person may open, null for every one. Nobody with a
 * role on a part of the project only, and no guest, hears what the code comes to: a repository belongs to no part.
 */
export async function todayOf(tx: OrgTx, userId: string, projectId: string, documentIds: readonly string[], who: { readable: ReadonlySet<string> | null; decisions: boolean }, at: Date): Promise<Map<string, CodeToday[]>> {
  const { isForParts, isGuest } = await actionsOf(tx, { userId, source: 'person' }, projectId)
  await syncProjectRules(tx, projectId, at)
  const today = await codeToday(tx, projectId, documentIds, { readable: isForParts || isGuest ? new Set() : who.readable, decisions: who.decisions })
  return new Map([...today].map(([place, known]) => [place, known.map(forFile)]))
}

/** Those of one document that are in its text, in the order of the text; without the rules that are not for the variant. */
export function othersOf(document: { id: string; kind: string; markdown: string }, today: ReadonlyMap<string, readonly CodeToday[]>, t: Translate, day: (iso: string) => string): OtherToday[] {
  if (today.size === 0) return []
  return sourceAnchorsOf(document.markdown, document.kind).flatMap((anchor) => {
    const known = today.get(placeKey(document.id, anchor.id))
    return known ? [{ anchor, lines: known.map((c) => codeTodayWords(c, t, day)) }] : []
  })
}

const blocksUpTo = (markdown: string, kind: SpecDocumentKind) => placesOf(documentTree(parseSpecMarkdown(markdown, kind).doc))

/**
 * Below which text block each stands: the last one of its words, and of a requirement with a heading of its own that heading, in a spec and in a feature. In the shared
 * document of comments and suggestions the blocks have other numbers; where it has not the same blocks as the text, the list at the end says it alone.
 */
export function remarksOf(others: readonly OtherToday[], markdown: string, kind: SpecDocumentKind, text: DocFileDocument['text'], t: Translate): DocFileRemark[] {
  if (others.length === 0) return []
  const places = 'json' in text ? placesOf(acceptedTree(documentTree(text.json))) : blocksUpTo(markdown, kind)
  if ('json' in text && places.length !== blocksUpTo(markdown, kind).length) return []
  const lines = markdown.split('\n')
  return others.flatMap(({ anchor, lines: said }) => {
    const end = anchor.kind === 'requirement' && !anchor.isLine ? anchor.line : anchor.endLine
    const place = places[blocksUpTo(lines.slice(0, end).join('\n'), kind).length - 1]
    return place === undefined ? [] : [{ place, id: kindOfAnchorId(anchor.id) === 'heading' ? null : writtenAnchorId(anchor.id).id, label: t('specs.codeToday.label'), lines: said }]
  })
}

/** The list at the end: a group for each document that has some. */
export function todayAppendix(groups: ReadonlyArray<{ title: string | null; others: readonly OtherToday[] }>, t: Translate): DocFileAppendix {
  const columns = [t('specs.codeToday.place'), t('specs.codeToday.known')]
  return {
    title: t('specs.codeToday.title'),
    groups: groups.map(({ title, others }) => ({ title, columns, rows: others.map((o) => [namedPlace(o.anchor.id, o.anchor.text, NAMED_CHARS), o.lines.join('\n')]), empty: '' })),
  }
}
