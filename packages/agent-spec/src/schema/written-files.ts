/**
 * Files that a program writes (FIL-4): which kinds there are, and the templates of a package, `templates/claim.docx`. A template is a file of Word,
 * Excel or PowerPoint, so a model of a package holds it as `wordsOf` of ../files makes it. What is in it, ../file-templates reads.
 */
import { z } from 'zod'
import { PACKAGE_LIMITS } from './limits.ts'
import { idProblem } from './text.ts'

export const TEMPLATE_KINDS = ['docx', 'xlsx', 'pptx'] as const
export type TemplateKind = (typeof TEMPLATE_KINDS)[number]

export const WRITTEN_KINDS = ['docx', 'xlsx', 'pptx', 'pdf', 'md', 'txt', 'csv'] as const
export type WrittenKind = (typeof WRITTEN_KINDS)[number]

/** A picture is the one file that no program writes: a model makes it, and the model of the agent says what is on it (docs/agents/pictures.md). */
export const PICTURE_KIND = 'picture'
/** What an agent can be allowed to make in its own words. */
export const KINDS_OF_AGENT = [...WRITTEN_KINDS, PICTURE_KIND] as const
export type KindOfAgent = (typeof KINDS_OF_AGENT)[number]

/** What each way of writing a file can make, the usual one first. */
export const KINDS_OF_WAY = {
  /** A template of Word can be a file of Word, or a PDF of it, and never one of Excel. */
  template: { docx: ['docx', 'pdf'], xlsx: ['xlsx', 'pdf'], pptx: ['pptx', 'pdf'] },
  content: ['docx', 'pdf', 'pptx', 'md', 'txt'],
  rows: ['xlsx', 'csv'],
} as const satisfies { template: Record<TemplateKind, readonly WrittenKind[]>; content: readonly WrittenKind[]; rows: readonly WrittenKind[] }

export const TemplateFileSchema = z.string().max(PACKAGE_LIMITS.skillFileText).meta({ id: 'TemplateFile', title: 'Template of a file' })

/** The kind of a template, by the ending of its name: "claim.docx" is one of Word. Null for any other name. */
export function kindOfTemplate(id: string): TemplateKind | null {
  const ending = id.slice(id.lastIndexOf('.') + 1)
  return id.includes('.') && (TEMPLATE_KINDS as readonly string[]).includes(ending) ? (ending as TemplateKind) : null
}

export function templateIdProblem(id: string): string | null {
  if (id.startsWith('~$')) return 'Word, Excel and PowerPoint put such a file beside one that they have open. Close it there, and this file is gone.'
  const kind = kindOfTemplate(id)
  if (kind !== null) return idProblem(id.slice(0, -kind.length - 1))
  if (/\.(?:docm|dotm|dotx|xlsm|xltm|xltx|pptm|potm|potx|doc|xls|ppt)$/i.test(id)) return 'A template is a file .docx, .xlsx or .pptx. Open this one in Word, Excel or PowerPoint, and save it as one of them.'
  return /\.(?:docx|xlsx|pptx)$/i.test(id) ? 'The ending of a template has small letters: ".docx", ".xlsx" or ".pptx".' : 'A template is a file of Word, Excel or PowerPoint, and its name ends with ".docx", ".xlsx" or ".pptx".'
}

/** The name of a template with its ending, where a step or an agent says which one. */
export const TemplateNameSchema = z
  .string()
  .superRefine((value, ctx) => {
    const problem = templateIdProblem(value)
    if (problem !== null) ctx.addIssue({ code: 'custom', message: problem })
  })
  .meta({ maxLength: PACKAGE_LIMITS.id + 5 })
