/** The words of the page **Bring your setup** (CLI-9) that depend on what was found */
import { IMPORT_TOOL_LABELS } from '@nexgile/shared/slash-commands/editor-commands'
import type { SetupItem, SetupNote, SetupProblem } from '@nexgile/shared/setup-import/types'
import { canTake, hasNote, shownName, type Highlight, type SetupGroup } from './groups'

export type Translate = (key: string, options?: Record<string, unknown>) => string
const W = 'settings.bringSetup'

export const toolName = (tool: SetupItem['tool']): string => (tool === 'nexgile' ? 'Nexgile OpenCode' : IMPORT_TOOL_LABELS[tool])
/** Actions and keys of the keyboard have numbers of their own in the program; a person reads their names */
export interface NoteWords { action: (id: string) => string; key: (hotkey: string) => string }
export function noteText(t: Translate, note: SetupNote, words: NoteWords): string {
  const { action, key, from, to, count, ...params } = note.params ?? {}
  const isOfKeyboard = note.key === 'keyTaken' || note.key === 'keyChanged'
  return t(`${W}.notes.${note.key}`, {
    ...params,
    ...(action !== undefined ? { action: isOfKeyboard ? words.action(action) : action } : {}),
    ...(key !== undefined ? { key: isOfKeyboard ? words.key(key) : key } : {}),
    ...(from !== undefined ? { from: isOfKeyboard ? words.key(from) : from } : {}),
    ...(to !== undefined ? { to: words.key(to) } : {}),
    ...(count !== undefined ? { count: Number(count) } : {}),
  })
}
export const problemText = (t: Translate, problem: SetupProblem): string => t(`${W}.problems.${problem.reason}`, { detail: problem.detail ?? '' })

export const kindTitle = (t: Translate, kind: SetupItem['kind'], count: number): string => t(`${W}.kinds.${kind}`, { count })

export const whenText = (t: Translate, item: SetupItem): string => t(`${W}.when.${item.when ?? 'other'}`, { event: item.part ?? '' })

/** What an entry is called: a hook by when it runs and what it runs (`after each edit: ./scripts/format.sh`), everything else by its name */
export function titleOf(t: Translate, item: SetupItem): string {
  if (item.kind !== 'hook' || !item.text) return shownName(item)
  return t(`${W}.hookName`, { when: whenText(t, item), command: item.text.trim().split('\n')[0] })
}

/** The names under the title of a line: `/ship, /fix and 12 more` */
export function namesText(t: Translate, items: readonly SetupItem[], most = 4): string {
  const names = items.slice(0, most).map(item => {
    const [path, ...more] = item.paths ?? []
    const title = titleOf(t, item)
    const name = title.length > 60 ? `${title.slice(0, 59)}…` : title
    return path ? t(`${W}.nameForPaths`, { name, paths: more.length ? `${path}, …` : path }) : name
  })
  return items.length > most ? t(`${W}.andMore`, { names: names.join(', '), count: items.length - most }) : names.join(', ')
}

/** What a line becomes here. `isShared`: a cloud workspace, where nothing is for one person only. */
export function becomesText(t: Translate, group: SetupGroup, isShared: boolean): string {
  const place = group.scope === 'repository' ? 'repository' : isShared ? 'workspace' : 'person'
  if (group.kind === 'permission') {
    const asked = group.items.filter(item => hasNote(item, 'becomesAsk'))
    if (!group.takeable.length) return t(`${W}.becomes.onlyAsk`, { count: asked.length, rule: asked[0]?.name ?? '' })
    if (asked.length) return t(`${W}.becomes.rulesAndAsk`, { rules: t(`${W}.becomes.rules`, { count: group.takeable.length }), rule: asked[0]!.name })
    return t(`${W}.becomes.rules`, { count: group.takeable.length })
  }
  if (group.kind === 'key') return t(`${W}.becomes.keys`, { count: group.items.length, taken: group.takeable.filter(item => item.state !== 'exists' && !hasNote(item, 'keyTaken')).length })
  if (group.kind === 'hook') return t(`${W}.becomes.hook`, { count: group.takeable.length })
  const text = t(`${W}.becomes.${group.kind}_${place}`)
  const rules = group.kind === 'instructions' ? group.takeable.filter(item => item.paths?.length).length : 0
  return rules ? t(`${W}.becomes.withPaths`, { text, count: rules }) : text
}

export function highlightText(t: Translate, highlight: Highlight, words: NoteWords): string {
  switch (highlight.kind) {
    case 'exists': return highlight.count === 1 ? t(`${W}.look.exists`, { name: titleOf(t, highlight.item) }) : t(`${W}.look.existMany`, { count: highlight.count })
    case 'more': return t(`${W}.look.more`)
    case 'fewer': return t(`${W}.look.fewer`)
    case 'changed': return t(`${W}.look.changed`, { count: highlight.count })
    case 'keyTaken': return highlight.count === 1 ? t(`${W}.look.keyTaken`, { key: words.key(highlight.key) }) : t(`${W}.look.keysTaken`, { count: highlight.count })
    case 'nameTaken': return highlight.count === 1 ? t(`${W}.look.nameTaken`, { name: highlight.name }) : t(`${W}.look.namesTaken`, { count: highlight.count })
  }
}

/** What the state of one entry is called */
export const stateText = (t: Translate, item: SetupItem): string => (canTake(item) ? (item.becomes ?? '') : t(`${W}.states.${item.state}`))
