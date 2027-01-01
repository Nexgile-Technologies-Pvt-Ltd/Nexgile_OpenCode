/** Which reader takes a file, and its text. This runs only in the process of `child.ts`. */
import { unreadable, type Converted } from '@nexgile/agent-spec/documents'
import { convertDocx } from './docx.ts'
import { convertHtml } from './html.ts'
import { convertPdf } from './pdf.ts'
import { convertPlain, decoded } from '@nexgile/agent-spec/documents'

export const FORMS = ['pdf', 'docx', 'html', 'markdown', 'table', 'text'] as const
export type Form = (typeof FORMS)[number]

const BY_ENDING: Readonly<Record<string, Form>> = {
  pdf: 'pdf', docx: 'docx', docm: 'docx', dotx: 'docx', html: 'html', htm: 'html', md: 'markdown', markdown: 'markdown', csv: 'table', tsv: 'table', txt: 'text', text: 'text', log: 'text', json: 'text', jsonl: 'text', xml: 'text', yaml: 'text', yml: 'text',
}

/** The form by the name of a file, or null for a kind that is not read here. */
export const formOf = (name: string): Form | null => BY_ENDING[/\.([a-z0-9]+)$/i.exec(name.trim())?.[1]?.toLowerCase() ?? ''] ?? null

export async function convert(form: Form, bytes: Uint8Array): Promise<Converted> {
  switch (form) {
    case 'pdf': return convertPdf(bytes)
    case 'docx': return convertDocx(bytes)
    case 'html': {
      const named = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(Buffer.from(bytes.subarray(0, 4_000)).toString('latin1'))?.[1]
      const read = decoded(bytes, named)
      if (!read) return unreadable('damaged')
      const result = convertHtml(read.text)
      return result.kind === 'text' && read.isGuessed ? { ...result, notes: [...result.notes, 'The page does not say how its signs are written. Some of them may be wrong.'] } : result
    }
    default: return convertPlain(bytes, form)
  }
}
