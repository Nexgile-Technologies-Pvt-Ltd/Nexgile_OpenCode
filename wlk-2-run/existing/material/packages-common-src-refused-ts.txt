/** Something a person asked for and may not have. The words are shown to them as they are. */
export class Refused extends Error {
  constructor(readonly code: string, message: string, readonly status = 409) {
    super(message)
  }
}

export const notFound = (what: string): Refused => new Refused('not_found', `We do not know this ${what}.`, 404)

export const wrongInput = (message: string): Refused => new Refused('wrong_input', message, 400)

export function need<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw notFound(what)
  return value
}
