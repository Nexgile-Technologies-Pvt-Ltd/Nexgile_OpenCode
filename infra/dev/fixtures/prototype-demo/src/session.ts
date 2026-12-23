/** Who works with the board. */
export interface Person {
  id: number
  name: string
}

export const currentPerson: Person = { id: 1, name: 'Dana' }
