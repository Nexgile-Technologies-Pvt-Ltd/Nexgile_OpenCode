/** The words of a made case: what goes in, and why just this value. */
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { type Field, MISSING, type Point } from './points.ts'

const LONGEST_VALUE = 40

const sayValue = (value: Point['value']): string => {
  if (value === MISSING) return 'missing'
  const text = typeof value === 'string' ? (value.trim() === value && value !== '' ? value : JSON.stringify(value)) : JSON.stringify(value)
  const characters = [...text.replaceAll(/\s+/g, ' ')]
  return characters.length > LONGEST_VALUE ? `${characters.slice(0, LONGEST_VALUE - 1).join('')}…` : characters.join('')
}

/** `amount 5000.01, status paid`. */
export const sayInput = (fields: readonly Field[], points: readonly Point[]): string => fields.map(({ name }, index) => `${name} ${sayValue(points[index]!.value)}`).join(', ')

/** The title of a case, with as many fields as there is room for. */
export function titleOf(id: string, fields: readonly Field[], points: readonly Point[], end = ''): string {
  const parts = fields.map((field, index) => sayInput([field], [points[index]!]))
  const write = (count: number) => `${id}: ${parts.slice(0, count).join(', ')}${count < parts.length ? `, and ${parts.length - count} more` : ''}${end}`
  let count = parts.length
  while (count > 0 && [...write(count)].length > PACKAGE_LIMITS.title) count--
  return [...write(count)].slice(0, PACKAGE_LIMITS.title).join('')
}

/** The sentences that there are. A rule that only calculates says nothing about an everyday value, and an empty description is no description. */
export function describedBy(...sentences: readonly string[]): { description?: string } {
  const said = sentences.filter((sentence) => sentence !== '').join(' ')
  return said === '' ? {} : { description: [...said].slice(0, PACKAGE_LIMITS.description).join('') }
}

/** A sentence for each value that stands at an edge or is wrong. */
export function sayPoints(fields: readonly Field[], points: readonly Point[]): string[] {
  return fields.flatMap(({ name }, index) => {
    const { kind, note } = points[index]!
    return note !== '' && (kind === 'edge' || kind === 'shape' || kind === 'wrong' || kind === 'missing') ? [`${name}: ${note}.`] : []
  })
}
