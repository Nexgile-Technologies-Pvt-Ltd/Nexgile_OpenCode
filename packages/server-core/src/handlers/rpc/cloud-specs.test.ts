import { afterEach, expect, test } from 'bun:test'
import type { CoworkSpecsHost } from '@nexgile/shared/specs/cowork-specs'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { setNexgileCloudAccountForTests } from '../../cloud/cloud-account'
import { setCloudSpecsServiceForTests } from '../../cloud/cloud-specs-source'
import { wireCloudSpecs } from './cloud-specs'

afterEach(() => {
  setNexgileCloudAccountForTests(null)
  setCloudSpecsServiceForTests(null)
})

/** The host that the chats get when an app registers the calls. */
function hostOf(more: Partial<HandlerDeps>): CoworkSpecsHost | null {
  let host: CoworkSpecsHost | null = null
  const deps = {
    platform: { logger: { info() {}, warn() {} } },
    sessionManager: { setCoworkSpecsHost: (next: CoworkSpecsHost | null) => { host = next } },
    skillsLibrary: 'host',
    ...more,
  } as unknown as HandlerDeps
  wireCloudSpecs({ push() {} } as unknown as RpcServer, deps)
  return host
}

test('the desktop app gives its chats the specs of the account of this computer; an app that does not say so gives none (CWK-1)', async () => {
  const host = hostOf({ coworkSpecs: 'account' })
  expect(host?.self).toBeString()
  // Nobody is signed in: nothing to offer, and nobody is asked
  expect((await host!.specsOf(host!.self!, { workspaceId: 'ws', folder: process.cwd() })).state).toBe('none')
  setNexgileCloudAccountForTests(null)
  setCloudSpecsServiceForTests(null)
  expect(hostOf({})).toBeNull()
})
