/** An editor reads what it gets as Markdown. What is no Markdown, such as a command or the output of a step, must not become some by accident. */

/** Plain words that stay as they are. */
export function escaped(text: string): string {
  return text
    .replace(/[\\`*_[\]<>|~]/g, '\\$&')
    .replace(/^(\s*)([#+-]|\d+[.)])(?=\s)/gm, (_whole, space: string, sign: string) => `${space}${sign.length > 1 ? `${sign.slice(0, -1)}\\${sign.slice(-1)}` : `\\${sign}`}`)
}

/** As it is, sign by sign, in a block that it cannot close. */
export function fenced(text: string, language = ''): string {
  const fence = '`'.repeat(Math.max(3, ...[...text.matchAll(/`{3,}/g)].map((one) => one[0].length + 1)))
  return `${fence}${language}\n${text.replace(/\n$/, '')}\n${fence}`
}
