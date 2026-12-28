/** A link into a project that names something with an id that is none, such as one that a mail program cut off. The view leaves it out. */
import { isId, type ProjectView } from '../paths'

const isEntry = (text: string) => /^[a-z]+\/.{1,64}$/.test(text)
const isVersion = (text: string) => /^[1-9]\d{0,8}$/.test(text)
/** What each view names in its address. */
const NAMED: Readonly<Partial<Record<ProjectView, Readonly<Record<string, (text: string) => boolean>>>>> = {
  map: { entry: isEntry },
  assistant: { chat: isId },
  try: { open: isId, again: isId, chat: (text) => text === 'new' || isId(text) },
  tests: { set: isId },
  versions: { from: isVersion, to: isVersion },
  releases: { release: isId },
}

export function leadsNowhere(view: ProjectView, search: string): boolean {
  const query = new URLSearchParams(search)
  return Object.entries(NAMED[view] ?? {}).some(([name, isRight]) => Boolean(query.get(name)) && !isRight(query.get(name)!))
}
