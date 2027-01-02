import { type ApiFile, type Group } from './shapes.ts'

export type Security = Array<{ [name: string]: string[] }>

/** The names of the keys that a program sends in the head of a request. A cookie is the session of a person in a browser, and no program has one. */
export const keyNames = (file: Pick<ApiFile, 'components'>): string[] => Object.entries(file.components.securitySchemes).filter(([, { type, scheme }]) => type === 'http' && scheme === 'bearer').map(([name]) => name)

/** The ways in which a program can call an operation. Empty: nobody has to sign in. Null: a program cannot call it. */
export function securityForPrograms({ security }: Group, names: readonly string[]): Security | null {
  const asked = security as Security
  const opened = asked.filter((one) => Object.keys(one).every((name) => names.includes(name)))
  return asked.length > 0 && opened.length === 0 ? null : opened
}
