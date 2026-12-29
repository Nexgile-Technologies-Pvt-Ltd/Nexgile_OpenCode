/**
 * What the demands of a list are read from (SCP-1): the text of its knowledge files, cut into sections
 * (`demandSections`). A section's text is not stored with the list: it is read from the file again and known by the hash
 * of its text, so nobody reads more of a file than they may open, and a file that changed says so instead of being
 * quoted wrongly.
 */
import type { OrgTx } from '@nexgile/db'
import { DEMAND_LIMITS, type DemandSourceProblem } from '@nexgile/platform-client'
import { demandSections, type DemandSection } from '@nexgile/spec-model/demands'
import { ApiError } from '../../http/errors.ts'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { joinLongParagraphs } from '../../knowledge/chunker.ts'
import { knowledgeFileSections, type KnowledgeFileSections } from '../../knowledge/text.ts'

/** Each problem in plain words, for the API's message and the agent's tools; the web app has its own strings. */
export const DEMAND_PROBLEM_TEXT: Readonly<Record<DemandSourceProblem, string>> = {
  not_found: 'There is no such file here, or you may not open it.',
  no_text: 'The file has no text that can be read (yet).',
  too_long: `The source holds more demands than one list takes (${DEMAND_LIMITS.perList}): make one list for each file, or split the file.`,
  changed: 'The file has another text now than when this list was made: read the new version of the source.',
  waiting: 'Found demands still wait for a decision: accept or decline them first.',
  nothing_new: 'These files have the same text as before.',
  quote_not_found: 'These words are not in this section of the source.',
  number_not_found: 'The section has these words, but not this number.',
  not_excel: 'Only an Excel file (.xlsx) without a password can be filled in.',
  none_taken: 'The list has no demand of this file yet: read its sections and accept what was found first.',
  too_large: 'This Excel file is too large to be filled in.',
  source_away: 'The file could not be read at its source.',
  file_shared: 'A file of this list is not yours to keep from others: only people who may manage it can keep it to named people.',
  file_limited: 'Another list for named people is read from the same file: ask its people to open that one.',
  organisations_list: "A list of the organisation is made from a file of this list, and every member reads that one: it cannot be kept to named people.",
}

/** 422 `demands_refused`: why a source or a demand is not taken. */
export class DemandsRefused extends ApiError {
  constructor(
    readonly problem: DemandSourceProblem,
    details: Record<string, number | string> = {},
  ) {
    super('demands_refused', DEMAND_PROBLEM_TEXT[problem], { details: { problem, ...details } })
  }
}

export interface SourceSection extends DemandSection {
  fileId: string
  fileVersion: number
  hash: string
}

export const sha256 = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

const sectionsIn = (file: KnowledgeFileSections, fileId: string): SourceSection[] =>
  demandSections(file.sections).map((s) => ({ ...s, fileId, fileVersion: file.version, hash: sha256(s.text) }))

/** The file with every long paragraph and list in one piece, where the index holds it in several: the second sentence of a demand is none of its own. */
const inOnePiece = (file: KnowledgeFileSections): KnowledgeFileSections => ({ ...file, sections: file.sections.map((s) => ({ ...s, text: joinLongParagraphs(s.text, '\n') })) })

/** The sections of one file as it is now; null when it has no text. */
export async function sectionsOfFile(tx: OrgTx, fileId: string): Promise<SourceSection[] | null> {
  const file = await knowledgeFileSections(tx, fileId)
  return file && sectionsIn(inOnePiece(file), fileId)
}

/**
 * The sections of a source, in the order of its files. Refused when a file is not one of the project's or the
 * organisation's that the person may open, when one has no text, and before anything is read when there is more than one
 * list takes.
 */
export async function sectionsOfFiles(tx: OrgTx, userId: string, projectId: string, fileIds: readonly string[]): Promise<SourceSection[]> {
  const ids = [...new Set(fileIds)]
  const readable = await readableKnowledgeFiles(tx, userId, ids, { inProject: projectId, whenUnchecked: 'refuse' })
  const sections: SourceSection[] = []
  for (const id of ids) {
    if (!readable.has(id)) throw new DemandsRefused('not_found', { fileId: id })
    const own = await sectionsOfFile(tx, id)
    if (!own || own.length === 0) throw new DemandsRefused('no_text', { fileId: id })
    sections.push(...own)
  }
  const places = sections.reduce((n, s) => n + s.places.length, 0)
  if (places > DEMAND_LIMITS.perList || sections.length > DEMAND_LIMITS.sectionsPerEdition) {
    throw new DemandsRefused('too_long', { places, max: DEMAND_LIMITS.perList })
  }
  return sections
}

/**
 * Reads stored sections from their files again, each file once. Refused when the person may not open the file, when it is
 * not shared with the project any more, or when its text is another one now.
 */
export function sectionReader(tx: OrgTx, userId: string, projectId: string): (section: { fileId: string | null; hash: string }) => Promise<SourceSection> {
  const files = new Map<string, Map<string, SourceSection>>()
  const asBefore = new Set<string>()
  return async ({ fileId, hash }) => {
    if (fileId === null) throw new DemandsRefused('not_found')
    let sections = files.get(fileId)
    if (!sections) {
      if (!(await readableKnowledgeFiles(tx, userId, [fileId], { countingIn: projectId, whenUnchecked: 'refuse' })).has(fileId)) throw new DemandsRefused('not_found')
      const file = await knowledgeFileSections(tx, fileId)
      sections = new Map(file ? sectionsIn(inOnePiece(file), fileId).map((s) => [s.hash, s]) : [])
      files.set(fileId, sections)
    }
    if (!sections.has(hash) && !asBefore.has(fileId)) {
      asBefore.add(fileId)
      // a list that was made before 2026-12-29 knows its sections as the index holds the file
      const file = await knowledgeFileSections(tx, fileId, true)
      for (const s of file ? sectionsIn(file, fileId) : []) if (!sections.has(s.hash)) sections.set(s.hash, s)
    }
    const section = sections.get(hash)
    if (!section) throw new DemandsRefused('changed')
    return section
  }
}
