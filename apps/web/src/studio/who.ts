/** Who did something in Studio, in words, without React. */
import type { TFunction } from 'i18next'

/** A person as an answer of Studio names them: `token` is the API token through which they did it (OPN-1). */
export interface Who {
  name: string | null
  token?: string | undefined
}

/** "Eddie Editor", or "Eddie Editor (with the token “build-server”)". `nobody`: the words for an account that is gone, or one that has no name. */
export function whoWords(t: TFunction, person: Who | null, nobody: string): string {
  const name = person?.name ?? nobody
  return person?.token === undefined ? name : t('studio.programs.who', { name, token: person.token })
}
