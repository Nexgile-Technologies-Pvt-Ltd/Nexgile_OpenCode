/**
 * The routes about the words of one person (USE-1, `COMPANY_MAP_WORD_ROUTES`): what the map has for those that they type, and what words with several meanings mean for them. That is kept by a chat
 * (runner-routes.ts), and here they see it and take it away.
 */
import { aboutOf, type Meaning, meaningOf, offersFor } from '@nexgile/agent-spec/asked'
import { COMPANY_MAP_WORD_LIMITS as LIMITS, type COMPANY_MAP_WORD_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { SignedIn } from '../people.ts'
import { askerNow } from './ask.ts'
import { choicesOf, forgetChoices } from './chosen.ts'
import { openMap } from './map.ts'

const READ = { action: 'company_map.read', orgFrom: 'params.orgId' } as const

export function companyMapWordHandlers(deps: Pick<AppDeps, 'now'>): Handlers<typeof COMPANY_MAP_WORD_ROUTES> {
  return {
    'companyMapWords.list': {
      authz: READ, rateLimit: { key: 'user', limit: 240, windowSeconds: 60 }, audit: null,
      async handle(ctx) {
        const [{ tx }, { userId }] = [orgScope(ctx), SignedIn.of(ctx)]
        const choices = await choicesOf(tx, userId)
        const who = choices.length === 0 ? null : await askerNow(tx, { userId })
        const askable = who && (await openMap(tx, who, deps.now())).askable
        const shown = (one: Meaning) => ({ kind: one.kind, id: one.id, field: one.field, title: one.title.slice(0, 300), about: aboutOf(askable!, one)?.slice(0, 300) ?? null })
        return { items: choices.map(({ id, said, means, chosenAt }) => { const one = askable && meaningOf(askable, means); return { id, word: said, means: one && shown(one), chosenAt: chosenAt.toISOString() } }) }
      },
    },
    'companyMapWords.offered': {
      // each letter that somebody types can ask, a moment after the last one
      authz: READ, rateLimit: { key: 'user', limit: 600, windowSeconds: 60 }, audit: null,
      async handle(ctx, { query }) {
        const { tx } = orgScope(ctx)
        const who = await askerNow(tx, { userId: SignedIn.of(ctx).userId })
        if (who === null) return { items: [] }
        const { askable } = await openMap(tx, who, deps.now())
        return { items: offersFor(askable, query.words, LIMITS.offered).map((one) => ({ kind: one.kind, id: one.id, title: one.title.slice(0, 300), says: one.says, about: aboutOf(askable, one)?.slice(0, 300) ?? null })) }
      },
    },
    'companyMapWords.forget': {
      authz: READ, rateLimit: { key: 'user', limit: 60, windowSeconds: 60 }, audit: { none: 'a person takes away what they said a word means for them: it changes nothing in the map, and nobody else sees it' },
      handle: async (ctx, { query }) => ({ forgotten: await forgetChoices(orgScope(ctx).tx, SignedIn.of(ctx).userId, query.id === undefined ? undefined : [query.id]) }),
    },
  }
}
