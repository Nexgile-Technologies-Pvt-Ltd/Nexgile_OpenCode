export interface Person {
  role: 'clerk' | 'manager'
}

export function mayRefund(person: Person): boolean {
  return person.role === 'manager'
}
