/** Code between fences, and code in a line. */
const CODE = '(?:^|\\n)(`{3,}|~{3,})[\\s\\S]*?(?:\\n\\1|$)|(`+)(?!`)[\\s\\S]*?[^`]\\2(?!`)'

/** Puts something else in the place of each part of a Markdown text that `pattern` finds, but not in code. `pattern` names what it finds: `(?<id>…)`. */
export function outsideOfCode(markdown: string, pattern: string, write: (found: Readonly<Record<string, string | undefined>>) => string): string {
  return markdown.replace(new RegExp(`${CODE}|(?<found>${pattern})`, 'g'), (all: string, ...rest: unknown[]) => {
    const groups = rest.at(-1) as Record<string, string | undefined>
    return groups.found === undefined ? all : write(groups)
  })
}

/** `J%C3%BCrgen` is `Jürgen`, and `100%` stays what it is. */
export function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

const NAMED = String.raw`\[@?(?<name>(?:\\.|[^\]\\])*)\]\(mention:(?<id>[^)\s]+)\)`

/**
 * Somebody named in a Markdown text, for a system that takes Markdown itself: `[@Mia](mention:mia)`, as it stands everywhere here, becomes what the
 * system writes. In code it stays what it is. `write`: how the system names somebody. It gets their number and their name.
 */
export const withMentions = (markdown: string, write: (id: string, name: string) => string): string =>
  outsideOfCode(markdown, NAMED, ({ id, name }) => write(decoded(id!), (name ?? '').replaceAll(/\\(.)/g, '$1')))
