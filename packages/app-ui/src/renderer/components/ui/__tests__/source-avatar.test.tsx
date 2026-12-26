/** The icon file of a source is asked for by the workspace's id, not by the name of the workspace's folder. */
import { afterEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { createStore, Provider } from 'jotai'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { LoadedSource } from '@nexgile/shared/sources/types'
import { windowWorkspaceIdAtom } from '@/atoms/sessions'
import { clearIconCaches, iconCache } from '@/lib/icon-cache'
import { SourceAvatar } from '../source-avatar'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()
afterEach(clearIconCaches)

const PICTURE = 'data:image/png;base64,aWNvbg=='

/** A source of the workspace "Card services 💳", whose folder is `card-services`. */
const source = {
  config: { id: 'src_1', slug: 'fees', name: 'Fees', enabled: true, provider: 'fees', type: 'local', local: { path: '/tmp' } },
  guide: null,
  folderPath: '/home/a/.nexgile/workspaces/card-services/sources/fees',
  workspaceRootPath: '/home/a/.nexgile/workspaces/card-services',
  workspaceId: 'card-services',
} as unknown as LoadedSource

function avatar(windowWorkspaceId: string | null): string {
  const store = createStore()
  store.set(windowWorkspaceIdAtom, windowWorkspaceId)
  return renderToStaticMarkup(<Provider store={store}><I18nextProvider i18n={i18n}><SourceAvatar source={source} /></I18nextProvider></Provider>)
}

describe('SourceAvatar', () => {
  test('takes the icon of the workspace that is open, whose id is not its folder name', () => {
    iconCache.set('source:28870299-e716:fees', PICTURE)
    expect(avatar('28870299-e716')).toContain(PICTURE)
  })

  test('without an open workspace the folder name is all there is', () => {
    iconCache.set('source:card-services:fees', PICTURE)
    expect(avatar(null)).toContain(PICTURE)
  })
})
