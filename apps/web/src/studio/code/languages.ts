/**
 * How the files of a package are colored and indented: YAML, a head of YAML with Markdown below it (skills), and the policies in Cedar.
 * The colors are the text colors of the app, so they can be read on its surfaces in light and dark.
 */
import { defineLanguageFacet, HighlightStyle, Language, LanguageSupport, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { yaml, yamlFrontmatter } from '@codemirror/lang-yaml'
import type { Extension } from '@codemirror/state'
import { tags } from '@lezer/highlight'
import { parser as markdownParser } from '@lezer/markdown'
import { partOfPath, PACKAGE_PARTS } from '@nexgile/agent-spec/schema'

const markdown = new Language(defineLanguageFacet(), markdownParser, [], 'markdown')

const CEDAR_WORDS = /^(?:permit|forbid|when|unless|if|then|else|in|has|like|is|true|false)\b/
const CEDAR_NAMES = /^(?:principal|action|resource|context)\b/
const cedar = StreamLanguage.define<{ inText: boolean }>({
  name: 'cedar',
  startState: () => ({ inText: false }),
  token(stream) {
    if (stream.eatSpace()) return null
    if (stream.match('//')) {
      stream.skipToEnd()
      return 'comment'
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"?/)) return 'string'
    if (stream.match(/^@\w+/)) return 'meta'
    if (stream.match(CEDAR_WORDS)) return 'keyword'
    if (stream.match(CEDAR_NAMES)) return 'variableName.special'
    if (stream.match(/^[A-Z]\w*(?=::)/)) return 'typeName'
    if (stream.match(/^\d+/)) return 'number'
    if (stream.match(/^\w+/)) return null
    stream.next()
    return null
  },
  languageData: { commentTokens: { line: '//' } },
})

const FORMATS = {
  yaml: () => yaml(),
  markdown: () => yamlFrontmatter({ content: markdown }),
  text: () => new LanguageSupport(cedar),
} as const

/** The language of a file by its path. A file that no package knows has none. */
export function languageOf(path: string): Extension {
  const part = partOfPath(path)
  return part ? FORMATS[PACKAGE_PARTS[part.part].format]() : []
}

const colors = HighlightStyle.define([
  { tag: [tags.propertyName, tags.definition(tags.propertyName), tags.typeName], color: 'var(--accent-text)' },
  { tag: [tags.keyword, tags.special(tags.variableName), tags.heading], color: 'var(--accent-text)', fontWeight: '600' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--success-text)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.meta, tags.labelName], color: 'var(--info-text)' },
  { tag: [tags.comment, tags.quote], color: 'var(--text-tertiary)', fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: [tags.link, tags.url], color: 'var(--accent-text)', textDecoration: 'underline' },
  { tag: tags.invalid, color: 'var(--destructive-text)' },
])
export const highlighting: Extension = syntaxHighlighting(colors)
