/**
 * DGN-1: which of the arrows that the start files show are there in the code. Many systems give every service one block of settings with the
 * addresses of all others, so that a setting says nothing of who uses it. Then the code decides: whose files name the setting, or the thing
 * of a shared file that holds it (`queue: connect(setting('QUEUE_URL'))`), has the arrow, and the others do not.
 *
 * Nothing is taken away where the code says nothing: a framework that reads a setting by itself names it in no file. A part whose code names
 * none of the settings that it has keeps all of its arrows. Pure.
 */
import type { FoundPart } from './find.ts'

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isWord = (name: string): RegExp => new RegExp(`(?<![\\w$])${escaped(name)}(?![\\w$])`)

const DECLARED = /^(?:export\s+)?(?:default\s+)?(?:public\s+|static\s+)*(?:async\s+)?(?:function\*?|const|let|var|class|def|func|fun)\s+(?:\([^)\n]{0,80}\)\s*)?([A-Za-z_$][\w$]*)/
/** The thing at the outer level of a file that holds a place of it: what the last line without a space before it declares. */
function holderOf(text: string, at: number): string | null {
  const lines = text.slice(Math.max(0, at - 20_000), at).split('\n')
  // the end of a signature of more lines than one, and a brace of its own, still belong to it
  const line = lines.findLast((l) => /^\S/.test(l) && !/^(?:\)(?!;?\s*$)|\{\s*$)/.test(l))
  return line === undefined ? null : (DECLARED.exec(line)?.[1] ?? null)
}

const PROPERTY = /([A-Za-z_$][\w$]*)\s*:\s*[^,;{}=\n]{0,100}$/
const ASSIGNED = /(?:^|\n)\s+([A-Za-z_]\w*)\s*(?::[^=\n]{1,60})?=\s*[^=\n]{0,100}$/
/** By which names the rest of the code gets what is made with a setting in this file: the property that it is, else what holds it. */
function namesFor(text: string, setting: string): { exact: string[]; holders: string[] } {
  const out = { exact: [] as string[], holders: [] as string[] }
  for (const m of text.matchAll(new RegExp(isWord(setting), 'g'))) {
    const before = text.slice(Math.max(0, m.index - 400), m.index)
    const property = PROPERTY.exec(before)?.[1]
    const holder = holderOf(text, m.index)
    // a field of a class: `database_url: str = env("DATABASE_URL")`
    const field = property === undefined ? ASSIGNED.exec(before)?.[1] : undefined
    if (property !== undefined) out.exact.push(property)
    else if (field !== undefined) out.exact.push(field, ...(holder ? [holder] : []))
    else if (holder !== null) out.holders.push(holder)
  }
  return out
}

/** The files that none of the parts has alone. */
const sharedOf = (repository: string, parts: readonly FoundPart[], sources: ReadonlyMap<string, string>): Array<[string, string]> => {
  const folders = parts.filter((p) => p.kind !== 'piece').flatMap((p) => p.code.filter((c) => c.repository === repository).map((c) => c.path))
  return [...sources].filter(([path]) => !folders.some((f) => f === '' || path === f || path.startsWith(`${f}/`)))
}

/** Which parts of `texts` have to do with a setting; null when the code does not say. */
function usersOf(setting: string, texts: ReadonlyMap<string, readonly string[]>, shared: ReadonlyArray<[string, string]>): Set<string> | null {
  const names = new Set([setting])
  let holders = new Set<string>()
  for (const [, text] of shared) {
    if (!isWord(setting).test(text)) continue
    const found = namesFor(text, setting)
    for (const n of found.exact) names.add(n)
    for (const n of found.holders) holders.add(n)
  }
  // a shared file that uses the one that holds it, twice at most
  for (let step = 0; step < 2 && holders.size > 0; step++) {
    const next = new Set<string>()
    for (const holder of holders) {
      names.add(holder)
      for (const [, text] of shared) for (const m of text.matchAll(new RegExp(isWord(holder), 'g'))) {
        const by = holderOf(text, m.index)
        if (by !== null && !names.has(by) && by !== holder) next.add(by)
      }
    }
    holders = next
  }
  for (const holder of holders) names.add(holder)
  const patterns = [...names].map(isWord)
  const users = new Set([...texts].flatMap(([key, all]) => (all.some((text) => patterns.some((p) => p.test(text))) ? [key] : [])))
  return users.size === 0 ? null : users
}

/** The parts of a repository with the arrows that are there; `sources`: their code and what they share, without remarks. */
export function asCodeSays(repository: string, parts: readonly FoundPart[], sources: ReadonlyMap<string, string>): FoundPart[] {
  const textsOf = new Map(parts.map((p) => [p.key, p.code.filter((c) => c.repository === repository && c.path !== '').flatMap(({ path }) => [...sources].filter(([at]) => at === path || at.startsWith(`${path}/`)).map(([, text]) => text))] as const).filter(([, texts]) => texts.length > 0))
  const shared = sharedOf(repository, parts, sources)
  // the settings that more than one part has, by whose address they hold
  const given = new Map<string, Set<string>>()
  for (const p of parts) if (textsOf.has(p.key)) for (const r of p.reaches ?? []) given.set(r.setting, (given.get(r.setting) ?? new Set()).add(p.key))
  const known = new Map<string, Set<string> | null>()
  const usersOfSetting = (setting: string) => {
    if (!known.has(setting)) known.set(setting, usersOf(setting, textsOf, shared))
    return known.get(setting)!
  }
  // by which settings each part is reached
  const settingsTo = new Map<string, Set<string>>()
  for (const p of parts) for (const r of p.reaches ?? []) settingsTo.set(r.key, (settingsTo.get(r.key) ?? new Set()).add(r.setting))
  const isShared = (setting: string) => (given.get(setting)?.size ?? 0) > 1
  return parts.map((p) => {
    if (!textsOf.has(p.key) || !(p.reaches ?? []).some((r) => isShared(r.setting) && usersOfSetting(r.setting)?.has(p.key))) return p
    const isThere = (key: string): boolean => {
      const settings = [...(settingsTo.get(key) ?? [])].filter(isShared)
      return settings.length === 0 || settings.map(usersOfSetting).some((users) => users === null || users.has(p.key))
    }
    const uses = p.uses.filter(isThere)
    return uses.length === p.uses.length ? p : { ...p, uses, ...(p.reaches ? { reaches: p.reaches.filter((r) => uses.includes(r.key)) } : {}) }
  })
}

/** Without what only plays a system of others that nobody reaches. */
export const withoutIdleStandIns = (parts: readonly FoundPart[]): FoundPart[] => {
  const reached = new Set(parts.flatMap((p) => p.uses))
  return parts.filter((p) => !p.standsIn || reached.has(p.key)).map(({ standsIn: _, ...p }) => p)
}
