/**
 * Somebody named in a Markdown text, for a system that takes Markdown itself: `[@Mia](mention:mia)`, as it stands everywhere here, becomes what the
 * system writes. In code it stays what it is.
 */
const NAMED = /(^|\n)(`{3,}|~{3,})[\s\S]*?(?:\n\2|$)|(`+)(?!`)[\s\S]*?[^`]\3(?!`)|\[@?((?:\\.|[^\]\\])*)\]\(mention:([^)\s]+)\)/g

/** `write`: how the system names somebody. It gets their number and their name. */
export const withMentions = (markdown: string, write: (id: string, name: string) => string): string =>
  markdown.replace(NAMED, (all: string, _start, _fence, _code, name: string | undefined, id: string | undefined) => (id === undefined ? all : write(decodeURIComponent(id), (name ?? '').replaceAll(/\\(.)/g, '$1'))))
