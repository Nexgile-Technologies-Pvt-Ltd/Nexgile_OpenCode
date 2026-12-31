/** SHW-2: what the card of Share shows to whom, without a browser. The way through it is in apps/web/e2e/previews-share.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { Preview, PreviewApp, PreviewList } from '@nexgile/platform-client'
import type { HostPreviewsProps } from '@/host/types'
import { render, textOf } from '../../../specs/__tests__/fixtures'
import ShareCard, { type SharePlace } from '../ShareCard'
import { createShareStore, type ShareClient } from '../share-store'
import { app, preview } from './fixtures'

const everybody: PreviewList['may'] = { audiences: ['workspace', 'people', 'org'], days: 7 }

async function show(of: HostPreviewsProps, { previews = [], may = everybody, apps = [app(5173, 'chat-a', 'Voucher in the basket')], isPersonal = false }: { previews?: Preview[]; may?: PreviewList['may']; apps?: PreviewApp[]; isPersonal?: boolean } = {}) {
  const client: ShareClient = { call: (async (route: string) => (route === 'previews.apps' ? { apps } : { previews, may })) as ShareClient['call'] }
  const store = createShareStore({ client, orgId: 'org', workspaceId: 'ws', setTimer: () => 0, clearTimer: () => {} })
  await Promise.all([store.load(), store.loadApps()])
  const place: SharePlace = { orgId: 'org', orgName: 'Acme Dev', isPersonal, userId: 'me', client }
  return render(<ShareCard of={of} store={store} place={place} titleId="title" />)
}
const audiences = (markup: string) => [...markup.matchAll(/data-share-with="(\w+)"/g)].map(([, one]) => one)
const here: HostPreviewsProps = { port: 5173, sessionId: 'chat-a', look: 'icon' }

describe('an app that is not shared yet', () => {
  test('with whom, for how long, and one button; nothing of an address', async () => {
    const markup = await show(here)
    const text = textOf(markup)
    for (const words of ['Share the running app', 'Port 5173', 'People of this workspace', 'Named people', 'Everybody in Acme Dev', 'Tell the app who visits', 'Share and copy the link', '7 days', '1 day']) expect(text).toContain(words)
    expect(audiences(markup)).toEqual(['workspace', 'people', 'org'])
    for (const words of ['End it', 'pull request', 'password', 'Until']) expect(text).not.toContain(words)
  })
  test('of a thread: whether its pull request names it', async () => {
    expect(textOf(await show({ ...here, isThread: true }))).toContain('Put the link into the pull request')
  })
  test('for people without an account only where an administrator allowed it', async () => {
    expect(audiences(await show(here, { may: { audiences: ['workspace', 'people', 'org', 'public'], days: 3 } }))).toEqual(['workspace', 'people', 'org', 'public'])
    expect(textOf(await show(here, { may: { audiences: ['workspace'], days: 3 } }))).not.toContain('7 days')
  })
  test('in a personal space there is nobody else to choose', async () => {
    expect(audiences(await show(here, { isPersonal: true }))).toEqual(['workspace'])
  })
  test('nothing runs: what to do first', async () => {
    expect(textOf(await show({ port: null, look: 'icon' }, { apps: [] }))).toBe('Share the running app No app runs in this workspace now. Start one, then share it here.')
  })
  test('several apps: one is chosen by its port and chat', async () => {
    const text = textOf(await show({ port: null, look: 'icon' }, { apps: [app(5173, 'chat-a', 'Voucher <b>'), app(5173, 'chat-b', 'Dark mode'), app(8000)] }))
    for (const words of ['Port 5173: Voucher', 'Port 5173: Dark mode', 'Port 8000']) expect(text).toContain(words)
  })
})

describe('an app that is shared', () => {
  const people = [{ userId: 'olivia', displayName: 'Olivia Owner' }, { userId: 'nameless', displayName: null }]
  test('its address, its people and its end', async () => {
    const markup = await show(here, { previews: [preview({ audience: 'people', people })] })
    const text = textOf(markup)
    for (const words of ['Copy the link', 'Open', 'End it', 'Olivia Owner', 'Unnamed member', 'Until', '7 days from now']) expect(text).toContain(words)
    expect(markup).toContain('value="https://brave-otter-41.previews.test/"')
    expect(text).not.toContain('Share and copy the link')
  })
  test('that does not run says that it starts', async () => {
    expect(textOf(await show(here, { previews: [preview()], apps: [app(9000)] }))).toContain('It starts when somebody opens the address.')
  })
  test('further than this person may share: it is shown as it is', async () => {
    expect(audiences(await show(here, { previews: [preview({ audience: 'org' })], may: { audiences: ['workspace', 'people'], days: 7 } }))).toEqual(['workspace', 'people', 'org'])
  })
  test('to whoever may not share: with whom and until when, and nothing to change', async () => {
    const markup = await show(here, { previews: [preview({ audience: 'people', people })], may: { audiences: [], days: 7 } })
    const text = textOf(markup)
    expect(text).toContain('Mia Member shares this app with 2 named people, until')
    expect(text).toContain('Copy the link')
    expect(text).not.toContain('Olivia Owner')
    for (const part of ['data-share-with', 'data-share-end', 'data-share-switch', 'data-share-days']) expect(markup).not.toContain(part)
  })
  test('and nothing to do for whoever may not share an app that is not shared', async () => {
    expect(textOf(await show(here, { may: { audiences: [], days: 7 } }))).toContain('Only the owner and the editors of this workspace share its apps')
  })
})
