/**
 * What ten mail programs do to the HTML of an email before they show it, as far as it is known (caniemail.com and developers.google.com/workspace/gmail/design/css,
 * read in December 2026). With these rules a browser draws an email about as each of them does. A test with real mailboxes shows more: its steps stand in #2113.
 */

/** What a program does to colours on a dark screen, when the email does not say it itself. */
export type Night = 'asks_the_email' | 'nothing' | 'light_grounds' | 'everything'
export interface MailProgram {
  name: string
  night: Night
  /** On a telephone, or on both. */
  width: number
  change(html: string): string
}

const withoutComments = (html: string): string => html.replace(/<!--[\s\S]*?-->/g, '')
const inStyles = (html: string, change: (css: string) => string): string => html.replace(/(<style>)([\s\S]*?)(<\/style>)/g, (_, open: string, css: string, close: string) => open + change(css) + close)
/** One block `@media … { … }` with its rules. */
const withoutMedia = (css: string, which: RegExp): string => css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, (block) => (which.test(block.slice(0, block.indexOf('{'))) ? '' : block))
const withoutProperties = (html: string, names: string): string => html.replaceAll(new RegExp(`(?<=[;"{])(?:${names}):[^;"}]*;?`, 'g'), '')

/** Gmail drops the whole block when it is long, when it fetches something, or when it has one mistake. */
const gmail = (html: string): string =>
  withoutProperties(inStyles(withoutComments(html), (css) => (css.length > 8_192 || /url\(/.test(css) ? '' : withoutMedia(css, /prefers-color-scheme/).replace(/:root\{[^}]*\}/g, ''))), 'position|box-shadow|transform|filter')

/** Word draws it: no widths of its own for a box, no round corners, no room around the words of a link, and no block of styles that asks for something. */
function word(html: string): string {
  const inside = html.replace(/<!--\[if mso\]>([\s\S]*?)<!\[endif\]-->/g, '$1')
  const styles = inStyles(withoutComments(inside), (css) => withoutMedia(css, /./))
  return withoutProperties(
    styles
      .replace(/(<a\b[^>]*style=")([^"]*)/g, (_, tag: string, style: string) => tag + style.replace(/(?:^|(?<=;))(?:padding|display|border-radius)[^;]*;?/g, ''))
      .replace(/(<div\b[^>]*style=")([^"]*)/g, (_, tag: string, style: string) => tag + style.replace(/(?:^|(?<=;))(?:padding|margin|width)[^;]*;?/g, ''))
      .replaceAll('mso-padding-alt:', 'padding:'),
    'max-width|min-width|border-radius|overflow-wrap|word-break|color-scheme',
  )
}
const browser = withoutComments

export const MAIL_PROGRAMS: readonly MailProgram[] = [
  { name: 'Gmail in a browser', night: 'nothing', width: 700, change: gmail },
  { name: 'Gmail on Android', night: 'light_grounds', width: 360, change: gmail },
  { name: 'Gmail on an iPhone', night: 'everything', width: 390, change: gmail },
  { name: 'Apple Mail on a Mac', night: 'asks_the_email', width: 700, change: browser },
  { name: 'Mail on an iPhone', night: 'asks_the_email', width: 390, change: browser },
  { name: 'Outlook on Windows, classic', night: 'everything', width: 700, change: word },
  { name: 'Outlook, new, and in a browser', night: 'light_grounds', width: 700, change: (html) => inStyles(browser(html), (css) => withoutMedia(css, /prefers-color-scheme/)) },
  { name: 'Yahoo Mail', night: 'nothing', width: 700, change: (html) => inStyles(browser(html), (css) => withoutMedia(css, /prefers-color-scheme/).replace(/ !important/g, '')).replaceAll(/(?<=[;"])height:/g, 'min-height:') },
  { name: 'Thunderbird', night: 'asks_the_email', width: 700, change: browser },
  { name: 'Samsung Email', night: 'asks_the_email', width: 360, change: browser },
]

export { turnColours } from '../dark.ts'
