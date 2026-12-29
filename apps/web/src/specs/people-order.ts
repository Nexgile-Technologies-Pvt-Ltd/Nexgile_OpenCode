/**
 * The server answers with the people of a project and of the organisation in the order they came in. Whoever looks for one of fifty
 * knows the name, so a list to choose from is by name: who has none comes last, and two of one name keep their order.
 */
interface Named {
  displayName: string | null
  email?: string | null
}

const named = (person: Named): string => person.displayName || person.email || ''

export function byPersonName(a: Named, b: Named): number {
  const [one, other] = [named(a), named(b)]
  if (one === '' || other === '') return Number(one === '') - Number(other === '')
  return one.localeCompare(other, undefined, { sensitivity: 'base', numeric: true })
}

/** The same people, by name. */
export const inOrderOfNames = <T extends Named>(people: readonly T[]): T[] => [...people].sort(byPersonName)
