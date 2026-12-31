/** PRQ-6: the card of a pull request says whose name it has at the Git server, and for our bot why. Without that it is as before. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { BOT_REASONS } from '@nexgile/shared/git/person-git'
import en from '@nexgile/shared/i18n/locales/en.json'
import { projectChatEntrySchema } from '@nexgile/shared/threads/types'
import { PrCardName } from '../PrCardName'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const BASE = { id: 'msg_1', at: '2026-12-31T10:00:00.000Z', kind: 'pr_card', threadId: 'thr_1', number: 7, url: 'https://github.com/acme/shop/pull/7' }
/** As the chat's file gives it: read with the schema. */
const card = (more: object): string => {
  const entry = projectChatEntrySchema.parse({ ...BASE, ...more })
  if (entry.kind !== 'pr_card') throw new Error('not a card')
  return renderToStaticMarkup(<PrCardName name={entry.name} />)
}
const line = (more: object): string | undefined => /data-testid="pr-card-name"[^>]*>([^<]*)</.exec(card(more))?.[1]

describe('whose name a pull request has', () => {
  test('nothing where it is not known, or a newer runner says something else', () => {
    expect([{}, { name: undefined }, { name: { as: 'somebody' } }, { name: 'x' }].map(line)).toEqual([undefined, undefined, undefined, undefined])
  })

  test('the person, our bot, and the bot with the person beside it', () => {
    // Another file of the same process may have loaded the texts
    expect(line({ name: { as: 'person', name: 'Zoë Ömer' } })).toMatch(/^(threads\.pr\.name\.person|In the name of Zoë Ömer)$/)
    expect(line({ name: { as: 'bot', beside: 'Zoë Ömer' } })).toMatch(/^(threads\.pr\.name\.botWith|In the name of our bot, with Zoë Ömer beside it)$/)
    expect(line({ name: { as: 'bot', why: 'schedule' } })).toMatch(/^(threads\.pr\.name\.botWhy|In the name of our bot: a schedule started this, so there is no person\.)$/)
    // a reason that this app does not know yet
    expect(line({ name: { as: 'bot', why: 'moon' } })).toMatch(/^(threads\.pr\.name\.bot|In the name of our bot)$/)
  })

  test('there are words for every reason', () => {
    expect(BOT_REASONS.filter(why => !(`threads.pr.name.why.${why}` in en))).toEqual([])
  })
})
