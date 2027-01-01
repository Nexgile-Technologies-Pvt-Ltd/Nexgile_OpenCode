/**
 * The rules for messages where the platform asks a model by itself (CTL-13): the wikis of repositories, what a pull request does and questions about one, and
 * proposals for environments (`wiki/model.ts`). It is what a workspace's key proxy does with a request: only what a program finds is looked for, nobody is asked,
 * and whatever a rule hides, asks about or refuses has a sign in its place.
 */
import { checkText, ruleOfFile, SignsHere } from '@nexgile/agent-runtime/content-checks/messages'
import { MESSAGE_RULE_LIMITS } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import { sharedFinder } from '../../studio/content-rules/text-checks.ts'
import type { AskedFor } from '../rule-sets/hold.ts'
import { type FoundThere, writeDown } from './hits.ts'
import { messageRulesOn } from './switch.ts'
import { isUnseen, rulesOfWork } from './there.ts'

export interface OwnTexts {
  /** A rule names this file, so nothing of it goes to a model. The record hears of it with the next question. */
  leavesOut(path: string): boolean
  /** Null: nobody could look now, so nothing may be sent. */
  clean(texts: readonly string[], signal: AbortSignal): Promise<string[] | null>
  /** The values again in the place of their signs, for what does not go to a model. */
  putBack(text: string): Promise<string>
}

/** Null: no rule counts for this work. The signs are the same ones in all questions of it. */
export async function ownTexts(deps: Pick<AppDeps, 'db' | 'keys' | 'now' | 'meaningFinder'>, orgId: string, by: AskedFor): Promise<OwnTexts | null> {
  const rules = messageRulesOn(orgId) && await deps.db.withOrg(orgId, (tx) => rulesOfWork(tx, by), { name: 'message_rules.own_texts' })
  if (!rules) return null
  const ready = { ...rules.ready, subjects: [], services: [] }
  const signs = new SignsHere()
  const seen = new Set<string>()
  const files = new Map<string, FoundThere>()
  return {
    putBack: (text) => signs.putBack(text, () => true),
    leavesOut(path) {
      const rule = ruleOfFile(rules.ready, path)
      if (!rule) return false
      const key = `file:${rule.id}:${path}`
      if (!seen.has(key)) {
        seen.add(key)
        const one = files.get(rule.id) ?? { rule: rule.id, name: rule.name, kind: 'file', did: rule.then, count: 0, id: Bun.randomUUIDv7() }
        files.set(rule.id, { ...one, count: one.count + 1 })
      }
      return rule.then !== 'note'
    },
    async clean(texts, signal) {
      const found: FoundThere[] = []
      const out: string[] = []
      for (const text of texts) {
        const checked = await checkText(text, ready, {
          signs, meanings: deps.meaningFinder ?? sharedFinder(), isGiven: false, askSubjects: null, askService: () => Promise.reject(new Error('no service is asked')), excerpt: rules.forAll.excerpts ? MESSAGE_RULE_LIMITS.excerpt : 0, signal,
        })
        if (isUnseen(checked, rules)) return null
        out.push(checked.text)
        // the same value in the next question is no new find
        for (const { keys, ...one } of checked.found) {
          const fresh = keys.filter((key) => !seen.has(`${one.rule} ${key}`))
          for (const key of fresh) seen.add(`${one.rule} ${key}`)
          if (fresh.length > 0) found.push({ ...one, count: fresh.length, id: Bun.randomUUIDv7() })
        }
      }
      found.unshift(...files.values())
      files.clear()
      if (found.length > 0) await writeDown(deps, orgId, found, { place: 'platform', userId: by.userId ?? null })
      return out
    },
  }
}
