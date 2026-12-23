/**
 * RPL-1.2: one page of what the agent reads when it pairs an old system with the new one, and the checks of what it then
 * proposes. Pure: `propose.ts` reads the rows of a plan and writes what this answers, and the tests of the skill run it
 * on a made-up shop.
 *
 * - It goes through the old side folder by folder. A page holds the features of one folder that nobody and no agent
 *   looked at yet, with their rules, and the features of the new side that read most like them (a small one: all).
 * - Everything the agent names is checked against the plan as it is now: a feature or rule of another plan or side, or
 *   one that is gone, refuses the whole call with the place it stands at.
 * - A pair names the rules that led to it: where both features have rules, at least one of each other feature was compared.
 * - A rule whose numbers differ is never kept as "same", whatever the agent says: it becomes "different"
 *   (`numbersThatDiffer`), and the answer says so.
 */
import { numbersThatDiffer } from '@nexgile/spec-model/rule-numbers'
import { mostAlike } from './alike.ts'
import { foldersOf, nextFolder } from './folders.ts'

/**
 * How much one page holds: as many features as fit, and at least one. A new side whose rules are at most `whole`
 * characters is shown whole; of a larger one, the `candidates` most alike of each old feature.
 */
export const PARITY_FOLDER_LIMITS = { features: 12, chars: 60_000, whole: 20_000, candidates: 5, others: 300, codePaths: 3 } as const

export interface PlanRule {
  id: string
  ref: string | null
  text: string
}
/** A feature of the old side that is still there, by its item in the plan; its rules by theirs. In tree order. */
export interface OldFeature {
  id: string
  name: string
  depth: number
  /** Neither the agent nor a person looked at it. */
  left: boolean
}
/** A feature of the new side, by its document. */
export interface NewFeature {
  id: string
  name: string
  rules: PlanRule[]
  /** Places in the code that its rules rest on. */
  code: readonly string[]
}
/** What `folderPage` needs of the old features of its page. */
export interface OldDetail {
  rules: PlanRule[]
  code: readonly string[]
  /** What the agent proposed for it before. */
  before: { state: 'waiting' | 'accepted' | 'rejected'; with: string[] } | null
}

type RuleShown = { rule: string; ref: string | null; text: string }
export interface FolderPage {
  folder: { id: string | null; title: string | null; features: number; left: number }
  features: Array<{ item: string; name: string; rules: RuleShown[]; code: string[]; alike: string[]; before: OldDetail['before'] }>
  new: Array<{ feature: string; name: string; rules: RuleShown[]; code: string[] }>
  /** The other features of the new side, by name only. */
  others: Array<{ feature: string; name: string }>
  next: { id: string | null; title: string | null } | null
  left: number
}
export interface FolderQuery {
  /** Absent: the folder a run goes on with. */
  folder?: string | null
  /** Also what was looked at before. */
  again?: boolean
  /** Features of the new side to show with their rules besides those most alike. */
  named?: readonly string[]
  after?: string
}

/** The old features of the page a query asks for. Null: nothing is left; `missing`: no such folder, or no such feature in it. */
export function featuresOfPage(old: readonly OldFeature[], query: FolderQuery): { folder: string | null; inside: OldFeature[]; page: OldFeature[] } | { missing: 'folder' | 'after' } | null {
  const folders = foldersOf(old)
  const folder = query.folder === undefined ? nextFolder(old) : query.folder
  if (folder === undefined) return null
  const inside = old.filter((r) => folders.get(r.id) === folder)
  if (inside.length === 0) return { missing: 'folder' }
  const wanted = inside.filter((r) => query.again || r.left)
  const from = query.after === undefined ? 0 : wanted.findIndex((r) => r.id === query.after) + 1
  if (query.after !== undefined && from === 0) return { missing: 'after' }
  return { folder, inside, page: wanted.slice(from, from + PARITY_FOLDER_LIMITS.features) }
}

export const nextOf = (old: readonly OldFeature[]): FolderPage['next'] => {
  const id = nextFolder(old)
  return id === undefined ? null : { id, title: id === null ? null : old.find((r) => r.id === id)!.name }
}

const shownRules = (rules: readonly PlanRule[]): RuleShown[] => rules.map((x) => ({ rule: x.id, ref: x.ref, text: x.text }))
const sizeOf = (name: string, rules: ReadonlyArray<{ text: string }>) => name.length + rules.reduce((n, r) => n + r.text.length + 60, 60)

export function folderPage(old: readonly OldFeature[], found: { folder: string | null; inside: OldFeature[]; page: OldFeature[] }, details: ReadonlyMap<string, OldDetail>, side: readonly NewFeature[], named: readonly string[]): FolderPage | { missing: 'named' } {
  const byId = new Map(side.map((f) => [f.id, f]))
  if (named.some((id) => !byId.has(id))) return { missing: 'named' }
  const detail = (id: string): OldDetail => details.get(id) ?? { rules: [], code: [], before: null }
  const alike = mostAlike(
    found.page.map((r) => ({ id: r.id, title: r.name, rules: detail(r.id).rules.map((x) => x.text), code: detail(r.id).code })),
    side.map((f) => ({ id: f.id, title: f.name, rules: f.rules.map((x) => x.text), code: f.code })),
    PARITY_FOLDER_LIMITS.candidates,
  )
  const whole = side.reduce((n, f) => n + sizeOf(f.name, f.rules), 0) <= PARITY_FOLDER_LIMITS.whole
  const shown = new Map(whole ? byId : named.map((id) => [id, byId.get(id)!]))
  let chars = [...shown.values()].reduce((n, f) => n + sizeOf(f.name, f.rules), 0)
  const features: FolderPage['features'] = []
  for (const r of found.page) {
    const { rules, code, before } = detail(r.id)
    const mostLike = alike.get(r.id) ?? []
    const fresh = mostLike.filter((id) => !shown.has(id)).map((id) => byId.get(id)!)
    const more = sizeOf(r.name, rules) + fresh.reduce((n, f) => n + sizeOf(f.name, f.rules), 0)
    if (features.length > 0 && chars + more > PARITY_FOLDER_LIMITS.chars) break
    chars += more
    for (const f of fresh) shown.set(f.id, f)
    features.push({ item: r.id, name: r.name, rules: shownRules(rules), code: code.slice(0, PARITY_FOLDER_LIMITS.codePaths), alike: mostLike, before })
  }
  // what this page holds is looked at with it; the folder after it is that of the first feature then left
  const taken = new Set(features.map((f) => f.item))
  return {
    folder: { id: found.folder, title: found.folder === null ? null : old.find((r) => r.id === found.folder)!.name, features: found.inside.length, left: found.inside.filter((r) => r.left).length },
    features,
    new: [...shown.values()].map((f) => ({ feature: f.id, name: f.name, rules: shownRules(f.rules), code: f.code.slice(0, PARITY_FOLDER_LIMITS.codePaths) })),
    others: side.filter((f) => !shown.has(f.id)).slice(0, PARITY_FOLDER_LIMITS.others).map((f) => ({ feature: f.id, name: f.name })),
    next: nextOf(old.map((r) => (taken.has(r.id) ? { ...r, left: false } : r))),
    left: old.filter((r) => r.left).length,
  }
}

// ---- what the agent proposes ----

export interface ProposedFeature {
  /** The old feature's item. */
  item: string
  with: string[]
  note: string
  rules: Array<{ old: string; new: string[]; result: 'same' | 'different'; note?: string }>
}
/** A proposal that passed the checks, by the ids of the plan. */
export interface CheckedProposal {
  itemId: string
  name: string
  features: Array<{ id: string; name: string }>
  rules: Array<{ old: PlanRule; new: Array<PlanRule & { feature: string }>; result: 'same' | 'different'; note: string | null }>
  note: string
  onlyOld: number
  onlyNew: number
}
/** What is wrong with a call: the place in it, and what to do. */
export interface ProposeIssue {
  at: string
  what: string
}
/** A rule the agent called the same although its numbers differ. */
export interface NumbersDiffer {
  item: string
  feature: string
  rule: string
  old: string[]
  new: string[]
}

export function checkProposals(old: readonly OldFeature[], rulesOf: ReadonlyMap<string, readonly PlanRule[]>, side: readonly NewFeature[], input: readonly ProposedFeature[]): { proposals: CheckedProposal[]; numbers: NumbersDiffer[]; issues: ProposeIssue[] } {
  const items = new Map(old.map((r) => [r.id, r]))
  const byId = new Map(side.map((f) => [f.id, f]))
  const ids = input.map((f) => f.item.toLowerCase())
  const issues: ProposeIssue[] = []
  const refuse = (at: string, what: string) => void issues.push({ at, what })
  const numbers: NumbersDiffer[] = []
  const proposals: CheckedProposal[] = []

  input.forEach((f, n) => {
    const where = `features[${n}]`
    const item = items.get(ids[n]!)
    if (!item) return refuse(where, 'item is not an old feature of this plan: use item from read_parity_folder')
    if (ids.indexOf(ids[n]!) !== n) return refuse(where, 'names the same old feature twice: put its partners into one entry')
    const partners = [...new Set(f.with.map((id) => id.toLowerCase()))].map((id) => byId.get(id))
    if (partners.some((p) => !p)) return refuse(`${where}.with`, 'names a feature that is not on the new side: use feature from read_parity_folder')
    const mine = rulesOf.get(item.id) ?? []
    const theirs = partners.flatMap((p) => p!.rules.map((r) => ({ ...r, feature: p!.id })))
    const compared: CheckedProposal['rules'] = []
    const seen = new Set<string>()
    f.rules.forEach((c, m) => {
      const place = `${where}.rules[${m}]`
      const before = find(mine, c.old)
      if (!before) return refuse(`${place}.old`, `is not a rule of ${item.name}`)
      if (seen.has(before.id)) return refuse(`${place}.old`, 'is compared twice: put all rules it became into one entry')
      seen.add(before.id)
      const now = c.new.map((id) => find(theirs, id))
      if (now.some((r) => !r)) return refuse(`${place}.new`, 'names a rule that is in none of the features of with')
      if (c.result === 'different' && !c.note?.trim()) return refuse(`${place}.note`, 'is needed for a rule that is different: say in one sentence what differs')
      const found = [...new Map(now.map((r) => [r!.id, r!])).values()]
      const differ = numbersThatDiffer(before.text, found.map((r) => r.text))
      if (c.result === 'same' && differ) numbers.push({ item: item.id, feature: item.name, rule: before.ref ?? before.text.slice(0, 80), ...differ })
      compared.push({ old: before, new: found, result: differ ? 'different' : c.result, note: c.note?.trim() || null })
    })
    // a rule that was refused above may be the one that leads there
    for (const p of issues.some((i) => i.at.startsWith(`${where}.`)) ? [] : partners) {
      if (mine.length > 0 && p!.rules.length > 0 && !compared.some((c) => c.new.some((r) => r.feature === p!.id))) {
        refuse(`${where}.rules`, `names no rule that leads to ${p!.name}: compare at least one of its rules, or leave the feature out of with`)
      }
    }
    const used = new Set(compared.flatMap((c) => c.new.map((r) => r.id)))
    proposals.push({
      itemId: item.id,
      name: item.name,
      features: partners.map((p) => ({ id: p!.id, name: p!.name })),
      rules: compared,
      note: f.note.trim(),
      onlyOld: mine.length - compared.length,
      onlyNew: theirs.filter((r) => !used.has(r.id)).length,
    })
  })
  return { proposals, numbers, issues }
}

/** A rule the agent names: by its id, or by its stable id where that says which one it is. */
function find<R extends PlanRule>(list: readonly R[], said: string): R | undefined {
  const id = said.trim().toLowerCase()
  const byRef = list.filter((r) => r.ref !== null && r.ref.toLowerCase() === id)
  return list.find((r) => r.id === id) ?? (byRef.length === 1 ? byRef[0] : undefined)
}
