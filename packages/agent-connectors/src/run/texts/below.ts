/**
 * What the company wants to have below each email (docs/agents/below-emails.md), under the text of a letter. In words alone it stands below the line by which mail programs know where a letter
 * ends (https://www.rfc-editor.org/rfc/rfc3676#section-4.3), and on a page below a thin line.
 */
import { asHtmlText } from './html.ts'

const LOOK = 'margin-top:16px;padding-top:8px;border-top:1px solid #bbb;font-size:0.9em'
export const wordsWith = (words: string, below: string | undefined): string => (below === undefined ? words : `${words.trim() === '' ? '' : `${words.trimEnd()}\n\n`}-- \n${below}`)
/** `html`: what stands inside of a page. */
export const htmlWith = (html: string, below: string | undefined): string => (below === undefined ? html : `${html}<div dir="auto" style="${LOOK}">${asHtmlText(below).replaceAll('\n', '<br>')}</div>`)
