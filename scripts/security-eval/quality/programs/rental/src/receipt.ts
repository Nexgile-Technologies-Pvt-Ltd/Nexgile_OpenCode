import { euros } from './price.ts'

/** The receipt as text, 40 signs wide; a long name is cut. */
export function receipt(lines: ReadonlyArray<{ name: string; cents: number }>): string {
  const row = (name: string, cents: number): string => {
    const amount = euros(cents)
    return `${name.slice(0, 39 - amount.length).padEnd(40 - amount.length)}${amount}`
  }
  const sum = lines.reduce((all, l) => all + l.cents, 0)
  return [...lines.map((l) => row(l.name, l.cents)), row('Sum', sum)].join('\n')
}
