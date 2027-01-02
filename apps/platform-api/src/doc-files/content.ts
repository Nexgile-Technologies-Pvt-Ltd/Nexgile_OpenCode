/**
 * What a file is made of (SGN-3): the job (`build.ts`) writes it with the reader's rights into a folder, and the maker's
 * own process (`maker.ts`), which knows no database, no storage and no network, makes the file from it. The same content
 * makes the Word file and the PDF.
 */
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import type { DocumentFileFormat as DocFileFormat } from '@nexgile/platform-client'
import type { PartKind } from '@nexgile/spec-model/design-blocks'
import type { JSONContent } from '@tiptap/core'

/** The words the file adds to the documents' own, in the reader's language. */
export interface DocFileWords {
  contents: string
  /** `{{type}}`: a prototype or a video that a file cannot show, by its name. */
  prototype: string
  video: string
  diagram: string
  /** A picture that could not be put in: `{{name}}`. */
  pictureMissing: string
  picture: string
  taskOptional: string
  taskDoing: string
  taskQueued: string
  component: string
  model: string
  responsibility: string
  interfaces: string
  dependsOn: string
  owner: string
  /** MAP-1: what a component is on the map of the system. */
  title: string
  partOf: string
  /** DGN-1: the lines of code from which an agent concluded that there is such a part. */
  concludedFrom: string
  code: string
  part: string
  parts: Record<PartKind, string>
  integrationName: string
  integration: Record<
    'purpose' | 'owner' | 'contact' | 'contract' | 'signIn' | 'testSystem' | 'testData' | 'limits' | 'personalData' | 'whenSlow' | 'whenWrong' | 'whenDown' | 'costs' | 'contractEnd' | 'found',
    string
  >
  /** `{{page}}` and `{{pages}}` in the footer. */
  page: string
  /** The heading of the comments at the end of a PDF. */
  comments: string
  /** How a PDF shows suggestions: "Suggestions:", and the two looks by their names. */
  suggestions: string
  suggestionAdded: string
  suggestionGone: string
}

/** A person's comment on some words of a document, with its answers. */
export interface DocFileComment {
  /** The text block it is on (`document-tree.ts`), or null for one on the whole document. */
  place: number | null
  /** Where its words are inside the block, as the editor counts; null: the whole block. */
  from: number | null
  to: number | null
  /** The block its words end in, when that is a later one. */
  endPlace?: number
  /** `when`: the day, in the reader's time zone and words. */
  entries: { author: string; at: string; when: string; text: string }[]
}

/** The author and time of an open suggestion, by its id. */
export type DocFileChanges = Record<string, { author: string; at: string }>

/** What a file says below a text block, beside the document's own words (QAL-2): that the code does something else today. */
export interface DocFileRemark {
  /** The text block it is about (`document-tree.ts`). */
  place: number
  /** The number of the requirement it is about, for a place that holds more than one, as a table does; null for a heading. */
  id: string | null
  label: string
  lines: string[]
}

/** One document as the job writes it to a file of the maker's folder. Pictures are files beside it, by their name. */
export interface DocFileDocument {
  /** Its text: the stored Markdown, or the shared document with its suggestions. */
  text: { markdown: string } | { json: JSONContent }
  /** Whether open suggestions are in the file, as tracked changes; null leaves them out. */
  changes: DocFileChanges | null
  comments: DocFileComment[]
  /** The pictures the reader may see, by the address the document gives them: a file's name. Any other is named only. */
  pictures: Record<string, string>
  /** Where its links to other documents lead, by the address as written: `document:<id>` for one of the file's own, or an address. */
  links: Record<string, string>
  /** The addresses of its embeds that are videos (the others are prototypes). */
  videos: string[]
  remarks?: DocFileRemark[]
}

/** A table the file adds at its end: the approvals, or the sources of the requirements. */
export interface DocFileAppendix {
  title: string
  groups: { title: string | null; columns: string[]; rows: string[][]; empty: string }[]
}

export interface DocFileHead {
  title: string
  /** The lines under the title: the project, the version and state, the date. */
  subtitles: string[]
  /** Under them in a PDF that is published (SRC-17): what the file is, and the way back. */
  banner?: PageBanner
  version: string
  state: string
  project: string
  date: string
  /** The file's label (TRC-9), when the organisation has them. */
  label: string | null
  /** BCP 47. */
  language: string
  words: DocFileWords
  appendices: DocFileAppendix[]
  /** The paper of a PDF without a template, and of a file of one page; A4 when nothing is said. */
  paper?: 'a4' | 'letter'
  /** Everything on one page of `paper`, a Word file too: the contents are left out, and type and margins are as small as it takes (`one-page.ts`). */
  isOnePage?: true
  /** An agent wrote words of a document in it. The file says so, where programs read it and people find it (docs/agents/written-by-ai.md). */
  hasAiWords?: true
  /** False for a short PDF: no list of what is in it, and the text begins under the title. */
  hasContents?: false
  /** ISO. A file about something frozen says that it was made then, and is the same file each time (Word only); else it is made now. */
  madeAt?: string
}

/** A document of the file: what the contents and the properties need, and the name of the file its `DocFileDocument` is in. */
export interface DocFileItem {
  id: string
  /** The heading it is the first document of (a spec), or null. */
  group: string | null
  /** DOC-7: the folders of the specification that begin before it, from the top, each with what belongs in it. */
  chapters?: Array<{ level: number; text: string; about: string | null }>
  /** DOC-7: how many levels its headings move down, below its folders and its spec; without it, as the whole file (`levelShift`). */
  shift?: number
  title: string
  kind: SpecDocumentKind
  revision: number
  /** What stands under its title in a set: its version and state. */
  line: string | null
  file: string
}

/** `job.json` of the maker's folder (`maker.ts`). */
export interface DocFileJob {
  format: DocFileFormat
  head: DocFileHead
  items: DocFileItem[]
  /** The name of the organisation's template in the folder (`word-template.ts` cleaned it when it was uploaded). */
  template: string | null
  /** For a PDF of one document that has to be one page: the files of the same document with less and less in it, tried in turn until one is. */
  shorter?: string[]
}

/** The words above a page that is published (SRC-17): sentences, and the link back. */
export interface PageBanner {
  text: string
  /** A sentence that must not be overlooked, such as that a newer version is being worked on. */
  notice: string | null
  link: { href: string; text: string }
}

/** `job.json` of the operation `pages`: documents as pages of Confluence, in storage format. */
export interface PagesJob {
  words: DocFileWords
  /** The titles of the pages that `document:<id>` links lead to, by id. */
  titles: Record<string, string>
  pages: { kind: SpecDocumentKind; file: string; banner: PageBanner }[]
}

/** What it answers: of each page the file with its body, and the pictures to attach, each in a file. */
export interface PagesMade {
  pages: { storage: string; files: { name: string; type: string; file: string }[] }[]
}

/** What the maker answers. */
export interface DocFileMade {
  headings: number
  comments: number
}
