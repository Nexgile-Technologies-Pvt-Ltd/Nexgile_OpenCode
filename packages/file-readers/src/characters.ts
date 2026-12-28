/** How much text of its own a file has, for whoever has to say that nothing, or very little, was read. */
import { UNREAD_PICTURES } from './pictures.ts'

const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const VSDX = 'application/vnd.ms-visio.drawing.main+xml'
const DRAWIO = 'application/vnd.jgraph.mxfile'

/** What the readers write themselves: a deck of pictures and a workbook of empty sheets have no text, whatever their sheets are called. */
const OWN_HEADINGS: Readonly<Record<string, RegExp>> = {
  [PPTX]: /^Document status: .*$|^## Slide \d+(?=:| \(|$)| \(hidden slide\)$/gm,
  [XLSX]: /^(Document status: .*|## .*|### Drawn on this sheet|This sheet is (empty|hidden in Excel and may be out of date)\.)$/gm,
  [VSDX]: /^## .*$/gm,
  [DRAWIO]: /^## .*$/gm,
  // the lines above an email's text; its subject is the writer's own
  'message/rfc822': /^- (?:From|To|Cc|Date|Attached): .*$/gm,
  'application/vnd.ms-outlook': /^- (?:From|To|Cc|Date|Attached): .*$/gm,
}

/** Letters and digits of the file's own text, of any script. */
export function contentCharacters(markdown: string, contentType: string): number {
  const own = OWN_HEADINGS[contentType]
  return (own ? markdown.replace(own, '') : markdown).replace(UNREAD_PICTURES, '').match(/[\p{L}\p{N}]/gu)?.length ?? 0
}
