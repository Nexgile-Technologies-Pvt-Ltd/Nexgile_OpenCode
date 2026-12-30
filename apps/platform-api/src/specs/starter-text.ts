/**
 * Whether a document still holds what its spec was created with. A phase whose document nobody wrote can be skipped: it
 * is approved then, but what it holds are the template's headings, hints and placeholders.
 */
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { findTemplatePlaceholders } from '@nexgile/spec-model/placeholders'
import { buildStarterDocument, SPEC_STARTERS } from '@nexgile/spec-model/starter-documents'
import { hasOwnText } from '@nexgile/spec-model/starter-text'
import type { SpecDocKind, SpecType } from '@nexgile/spec-model/types'
import type { OrgTx } from '@nexgile/db'
import { projectWritingStandard } from './templates.ts'

export interface FirstText {
  projectId: string
  /** The title of the document. */
  title: string
  /** The type of its spec. */
  type: SpecType
  /** Its first text: a document that was edited since is a written one. */
  markdown: string
}

export async function isStarterText(tx: OrgTx, kind: SpecDocKind, doc: FirstText): Promise<boolean> {
  return starterTexts(tx)(kind, doc)
}

/** `isStarterText` for many documents: how a project writes its criteria is read once, and only when a document needs it. */
export function starterTexts(tx: OrgTx): (kind: SpecDocKind, doc: FirstText) => Promise<boolean> {
  const standards = new Map<string, ReturnType<typeof projectWritingStandard>>()
  return (kind, doc) =>
    isStarter(kind, doc, () => {
      const known = standards.get(doc.projectId) ?? projectWritingStandard(tx, doc.projectId)
      standards.set(doc.projectId, known)
      return known
    })
}

async function isStarter(kind: SpecDocKind, doc: FirstText, standardOf: () => ReturnType<typeof projectWritingStandard>): Promise<boolean> {
  if (findTemplatePlaceholders(doc.markdown).length > 0) return true
  // LNG-3: in every language, since the project's may have been another one when the spec was made
  const starters = SPEC_LANGUAGES.map((language) => buildStarterDocument(kind, doc.title, undefined, doc.type, undefined, undefined, { language }))
  // RPL-2, DSI-7: a spec that moves data or uses AI starts with criteria of its own, numbered as the project writes them
  if (doc.type === 'feature') {
    const standard = await standardOf()
    for (const starter of SPEC_STARTERS) for (const language of SPEC_LANGUAGES) starters.push(buildStarterDocument(kind, doc.title, undefined, doc.type, undefined, undefined, { standard, language, starter }))
  }
  return !hasOwnText(doc.markdown, starters)
}
