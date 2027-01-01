/**
 * SCN-7: what a pull request says about new lines that are like public code (docs/cloud/public-code-check.md): a section of its own between two marks in the
 * description, which the app writes again when the pull request changes, and takes out when there is nothing to say any more.
 *
 * Pure and browser-safe.
 */
const START = '<!-- nexgile-public-code -->'
const END = '<!-- /nexgile-public-code -->'

/** What came of a look at the new lines of a pull request. */
export interface CodeCheck {
  /** Markdown for the description; empty: there is nothing to say. */
  section: string
  /** Why it is not opened or merged now, in words for whoever wrote the lines. */
  refusal?: string
  /** Nobody could say anything just now: ask again. */
  isOpen?: true
}

/** For a text without room for more: Azure DevOps takes 4,000 characters. */
const SHORT = '**New lines are like public code, or were not compared with it.** The page Searches of Nexgile names them.'

/** `body` with the section in place of the one that was there. Words of people are never cut for it: where it does not fit, one sentence says where to look, or it is left out. */
export function withCodeCheck(body: string, section: string, room = Number.POSITIVE_INFINITY): string {
  const start = body.indexOf(START)
  const end = body.indexOf(END)
  // a section whose end a Git server cut off goes as well
  const after = end > start ? body.slice(end + END.length).trimStart() : ''
  const without = start >= 0 ? `${body.slice(0, start).trimEnd()}\n\n${after}`.trim() : body.trimEnd()
  if (!section) return without
  for (const said of [section, SHORT]) {
    const block = `${START}\n${said}\n${END}`
    const text = without ? `${without}\n\n${block}` : block
    if (text.length <= room) return text
  }
  return without
}
