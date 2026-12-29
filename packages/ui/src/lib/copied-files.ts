/**
 * The files that somebody pastes into a field that takes files too: a screenshot, a picture of a web page, files copied in the file manager.
 * A word processor and a spreadsheet put a picture of the copied text beside the text. Then the text is what was copied: it is pasted, and the
 * picture is not attached. Files of the file manager come with their names or paths as text, and a copied picture with its address. One rule for
 * every box that takes files: the chats with an agent, a new change, the result of a test.
 */

/** Whether HTML holds text, and not only a picture (as "Copy image" puts on the clipboard) or nothing. */
export function htmlHasText(html: string): boolean {
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(head|style|script|title)\b[\s\S]*?<\/\1>/gi, '')
  return body.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;|&#xa0;/gi, ' ').trim() !== ''
}

const PATH = /^(?:[a-z]:)?[\\/]|^file:/i

export function copiedFiles(data: Pick<DataTransfer, 'files' | 'getData'> | null): File[] {
  const files = Array.from(data?.files ?? [])
  if (!data || files.length === 0) return []
  const lines = data.getData('text/plain').split(/[\r\n]+/).map((line) => line.trim()).filter(Boolean)
  const html = data.getData('text/html')
  if (lines.length === 0) return html && htmlHasText(html) ? [] : files
  const names = new Set(files.map(({ name }) => name.normalize()))
  const isName = (line: string) => {
    if (names.has(line.normalize())) return true
    if (!PATH.test(line)) return false
    const last = line.split(/[\\/]/).at(-1)!
    try {
      return names.has(last.normalize()) || names.has(decodeURIComponent(last).normalize())
    } catch {
      return false
    }
  }
  const isAddressOfPicture = lines.length === 1 && /^https?:\/\/\S+$/i.test(lines[0]!) && html !== '' && !htmlHasText(html)
  return lines.every(isName) || isAddressOfPicture ? files : []
}
