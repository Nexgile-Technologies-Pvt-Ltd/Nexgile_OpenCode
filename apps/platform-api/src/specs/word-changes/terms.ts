/**
 * OLD-6: the project's list of terms after a change of words, so that what is written from now on uses the new ones: the new word is a term
 * with the old one as a word not to use. A term that the old word had becomes the new word's. Two words that were exchanged for each other
 * both stay in use, so neither is one to avoid. Going back brings back what the list had, but for a term that somebody saved since.
 */
import type { OrgTx } from '@nexgile/db'
import { SPEC_TERM_LIMITS, type ChangedWord, type SpecTerm } from '@nexgile/platform-client'
import { termKey } from '@nexgile/spec-model/terms'
import { ApiError } from '../../http/errors.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { createTerm, deleteTerm, listTerms, updateTerm, type TermRow } from '../terms.ts'
import type { SavedTerm } from './store.ts'

const bodyOf = (t: Pick<TermRow, 'term' | 'language' | 'meaning' | 'allowed' | 'avoid' | 'exceptions' | 'codeName' | 'state' | 'ownerUserId'>) => ({
  term: t.term,
  language: t.language,
  meaning: t.meaning,
  allowed: t.allowed,
  avoid: t.avoid,
  exceptions: t.exceptions,
  codeName: t.codeName,
  state: t.state,
  ownerUserId: t.ownerUserId,
})

/** Puts the new words on the list, in a transaction of its own: what the list does not take (it is full, or has the word twice) throws, and nothing of it is kept. */
export async function keepNewWords(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, words: readonly ChangedWord[]): Promise<SavedTerm[]> {
  const news = new Set(words.map((w) => `${w.language} ${termKey(w.to)}`))
  const saved: SavedTerm[] = []
  const keep = (id: string, made: SpecTerm, before: TermRow | null) => {
    const known = saved.find((s) => s.id === id)
    if (known) known.revision = made.revision
    else saved.push({ id, revision: made.revision, before: before && bodyOf(before) })
  }
  for (const { from, to, meaning, language } of words) {
    const own = (await listTerms(tx, projectId)).filter((t) => t.projectId !== null && t.language === language)
    const of = (word: string) => own.find((t) => termKey(t.term) === termKey(word))
    // the old word is a new one of another pair: it stays in use
    const isNew = news.has(`${language} ${termKey(from)}`)
    const without = (list: readonly string[], word: string) => list.filter((w) => termKey(w) !== termKey(word))
    const avoid = (list: readonly string[]) => {
      const next = isNew ? [...list] : [...without(list, from), from]
      if (next.length > SPEC_TERM_LIMITS.words) throw new ApiError('limit_reached', 'The term has as many words not to use as it can have.')
      return next
    }
    // another term that says not to use the new word would speak against every rule of it
    for (const t of own) {
      const rest = without(t.avoid, to)
      if (rest.length < t.avoid.length && termKey(t.term) !== termKey(to) && termKey(t.term) !== termKey(from)) keep(t.id, await updateTerm(tx, ctx, actor, projectId, t.id, { ...bodyOf(t), avoid: rest, revision: t.revision }), t)
    }
    const [there, old] = [of(to), of(from)]
    if (there) {
      const next = { ...bodyOf(there), meaning: meaning || there.meaning, allowed: without(there.allowed, from), avoid: avoid(there.avoid), state: 'agreed' as const, revision: there.revision }
      keep(there.id, await updateTerm(tx, ctx, actor, projectId, there.id, next), there)
    } else if (old && !isNew) {
      const next = { ...bodyOf(old), term: to, meaning: meaning || old.meaning, allowed: without(old.allowed, to), avoid: avoid(without(old.avoid, to)), state: 'agreed' as const, revision: old.revision }
      keep(old.id, await updateTerm(tx, ctx, actor, projectId, old.id, next), old)
    } else if (!isNew || meaning !== '') {
      const made = await createTerm(tx, ctx, actor, projectId, { term: to, language, meaning, allowed: [], avoid: isNew ? [] : [from], exceptions: [], codeName: null, state: 'agreed', ownerUserId: null })
      keep(made.id, made, null)
    }
  }
  return saved
}

/**
 * Brings the list back to what it was, in a transaction of its own. A term that somebody saved since stays as it is, and one that somebody
 * deleted stays deleted. Answers whether none stayed.
 */
export async function bringTermsBack(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, saved: readonly SavedTerm[]): Promise<boolean> {
  const now = new Map((await listTerms(tx, projectId)).map((t) => [t.id, t]))
  for (const { id, revision, before } of saved) {
    if (now.get(id)?.revision !== revision) continue
    if (before === null) await deleteTerm(tx, ctx, actor, projectId, id)
    else await updateTerm(tx, ctx, actor, projectId, id, { ...(before as ReturnType<typeof bodyOf>), revision })
  }
  return saved.every(({ id, revision }) => (now.get(id)?.revision ?? revision) === revision)
}
