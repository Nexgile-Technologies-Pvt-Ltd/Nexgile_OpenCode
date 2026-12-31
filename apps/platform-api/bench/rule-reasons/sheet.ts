/**
 * SOU-5: the made-up shop as the comparison sees it (README.md): its tickets and its merged work, and the 102 rules of `sheet.json`, each with
 * the tickets that a person found for it, the file of its code and words that stand in its lines. Built without a database and without a model.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { wishIndex, type RuleToExplain, type Wish } from '@nexgile/spec-model/rule-reasons'
import type { AskedWish } from '@nexgile/spec-model/rule-reasons-prompt'
import { buildShopRepository } from '../../../../scripts/specs-depth/material/shop-repository.ts'
import SHEET from './sheet.json'

const ROOT = join(import.meta.dir, '../../../..')

export interface SheetRule {
  feature: string
  file: string
  rule: string
  /** The right one first; the others are as good. Empty: nobody asked for this rule in a ticket. */
  tickets: string[]
  /** Words of the lines that the rule rests on. */
  code: string
}
interface Ticket {
  key: string
  type: string
  epic?: string
  title: string
  status: string
  text: string[]
  comments: Array<{ text: string }>
  labels?: string[]
  at: string
}
interface Commit {
  at: string
  message: string
  add?: string[]
  change?: Array<{ file: string }>
}
/** What the comparison knows besides the words: the files of the merged work, its lines too, or nothing. */
export type Known = 'files' | 'lines' | 'words'
export type SheetWish = Wish & AskedWish

export interface Shop {
  sheet: SheetRule[]
  rules: RuleToExplain[]
  wishes: SheetWish[]
  tickets: ReadonlySet<string>
}

const jsonOf = <T>(path: string): T => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as T

/** `folder` is where the repository of the shop is built for `lines`: its history says which commit wrote the lines of a rule. */
export function shop(known: Known, folder?: string): Shop {
  const sheet = SHEET as SheetRule[]
  const all = jsonOf<{ tickets: Ticket[] }>('docs/test-scenarios/depth/shop/tickets.json').tickets
  const commits = jsonOf<{ commits: Commit[] }>('infra/dev/fixtures/depth-shop.history.json').commits.map((c, i) => ({ ...c, id: `c${i}`, files: [...(c.add ?? []), ...(c.change ?? []).map((x) => x.file)].map((f) => `shop:${f}`) }))
  const titleOf = new Map(all.map((x) => [x.key, x.title]))
  const history = known === 'words' ? [] : commits
  const wishes: SheetWish[] = all
    .filter((x) => x.type !== 'Epic')
    .map((x) => {
      const work = history.filter((c) => new RegExp(`\\b${x.key}\\b`).test(c.message))
      return {
        id: x.key,
        name: x.key,
        kind: 'ticket',
        title: x.title,
        text: [...x.text, ...x.comments.map((c) => c.text)].join('\n'),
        group: [x.epic && titleOf.get(x.epic), ...(x.labels ?? [])].filter(Boolean).join(', '),
        outcome: x.labels?.includes('declined') ? 'dropped' : x.status === 'Done' ? 'done' : 'open',
        on: x.at,
        done: work[0]?.at.slice(0, 10) ?? null,
        commits: work.map((c) => c.id),
        files: [...new Set(work.flatMap((c) => c.files))],
      }
    })
  for (const c of history) {
    if (/SHP-\d+/.test(c.message)) continue
    const day = c.at.slice(0, 10)
    wishes.push({ id: c.id, name: `commit ${c.id}`, kind: 'change', title: c.message, text: '', group: '', outcome: 'done', on: day, done: day, commits: [c.id], files: c.files })
  }
  const lines = known === 'lines' ? linesOf(folder!, commits) : () => null
  const rules = sheet.map((s, i): RuleToExplain => {
    const commit = lines(s)
    return { id: `r${i}`, text: s.rule, feature: s.feature, files: known === 'words' ? [] : [`shop:${s.file}`], commits: commit ? [commit.id] : null, since: commit?.at.slice(0, 10) ?? null }
  })
  return { sheet, rules, wishes, tickets: new Set(all.map((x) => x.key)) }
}

/** The commit that wrote the line of a rule, as `git blame` says it. */
function linesOf<C extends { id: string }>(folder: string, commits: readonly C[]): (s: SheetRule) => C | null {
  if (!existsSync(folder)) {
    mkdirSync(folder, { recursive: true })
    buildShopRepository(folder)
  }
  const git = (...args: string[]) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' })
  const shas = git('log', '--reverse', '--format=%H').trim().split('\n')
  if (shas.length !== commits.length) throw new Error(`The repository in ${folder} has ${shas.length} commits, and the history of the shop ${commits.length}: remove the folder.`)
  const blamed = new Map<string, string[]>()
  return ({ file, code }) => {
    if (!code) return null
    const at = readFileSync(join(folder, file), 'utf8').split('\n').findIndex((l) => l.includes(code))
    if (at < 0) return null
    if (!blamed.has(file)) blamed.set(file, git('blame', '-l', '-s', '--root', file).split('\n').map((l) => l.split(' ')[0]!.replace('^', '')))
    return commits[shas.indexOf(blamed.get(file)![at]!)] ?? null
  }
}

/** The candidates of each rule, as the comparison finds them before it asks a model. */
export function candidatesOf({ rules, wishes }: Shop) {
  const index = wishIndex(wishes)
  return rules.map((r) => index.candidatesOf(r))
}
