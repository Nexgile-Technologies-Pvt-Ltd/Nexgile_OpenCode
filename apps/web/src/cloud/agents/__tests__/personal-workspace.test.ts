import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { openWorkspacePath, workspaceActions } from '../agents-model'
import { openPersonalWorkspace } from '../personal-workspace'
import { WorkspacesStore, type AgentsClient } from '../workspaces-store'
import { workspace } from './fixtures'

setupI18n()

function fixture(items: ReturnType<typeof workspace>[] | Error, isOffline = false) {
  const writes: unknown[] = []
  const client: AgentsClient = {
    call: (async (route: string, input: unknown) => {
      if (route === 'workspaces.list') {
        if (items instanceof Error) throw items
        return { items, nextCursor: null }
      }
      writes.push(input)
      if (route === 'workspaces.update') {
        if (isOffline) throw new Error('unavailable')
        return { workspace: { ...(items as ReturnType<typeof workspace>[])[0], name: 'Chats' } }
      }
      if (route !== 'workspaces.create') throw new Error(route)
      return { workspace: workspace({ name: 'Chats', repositories: [], cowork: { canRun: false } }) }
    }) as AgentsClient['call'],
  }
  const store = new WorkspacesStore({ client, orgId: IDS.acme })
  return { store, writes, open: (mayCreate = true) => openPersonalWorkspace(client, store, IDS.user, mayCreate) }
}

describe('the private Cowork default', () => {
  test('uses the marked workspace even after a rename, with no write on returning', async () => {
    const mine = workspace({ name: 'Renamed', repositories: [], cowork: { canRun: true } })
    const other = workspace({ name: 'Personal Workspace', repositories: [] })
    const f = fixture([other, mine])
    expect(await f.open(false)).toEqual(mine)
    expect(await f.open()).toEqual(mine)
    expect(f.writes).toHaveLength(0)
    expect(openWorkspacePath('acme-dev', mine)).toBe('/o/acme-dev/agents/w/' + mine.id)
  })

  test('never takes another member’s, a shared, deleted or same-named workspace', async () => {
    const base = workspace({ name: 'Personal Workspace', repositories: [], cowork: { canRun: false } })
    const f = fixture([
      { ...base, owner: { ...base.owner, userId: IDS.otherSession } },
      { ...base, myAccess: 'editor' }, { ...base, myAccess: 'viewer' },
      { ...base, desiredState: 'deleted' }, { ...base, cowork: undefined },
    ])
    const personal = await f.open()
    expect(personal?.id).not.toBe(base.id)
    expect(f.writes).toHaveLength(1)
    expect(f.writes[0]).toMatchObject({ params: { orgId: IDS.acme }, body: { personal: true, name: 'Chats', repositoryIds: [] } })
    expect(f.store.find(personal!.id)).toEqual(personal!)
    expect(openWorkspacePath('acme-dev', personal!)).toBe('/o/acme-dev/agents/open')
    expect(workspaceActions(personal!)).not.toContain('start')
  })

  test('one with the old name gets the new one, once, and opens also when that fails', async () => {
    const old = workspace({ name: 'Personal Workspace', repositories: [], cowork: { canRun: true } })
    for (const isOffline of [false, true]) {
      const f = fixture([old], isOffline)
      expect(await f.open()).toEqual(old)
      await Bun.sleep(0)
      expect(f.writes).toEqual([{ params: { orgId: IDS.acme, workspaceId: old.id }, body: { name: 'Chats' } }])
      expect(f.store.find(old.id)?.name).toBe(isOffline ? 'Personal Workspace' : 'Chats')
    }
    // a viewer may not change it
    const f = fixture([old])
    expect(await f.open(false)).toEqual(old)
    expect(f.writes).toHaveLength(0)
  })

  test('a failed list or no create permission never causes a reservation', async () => {
    const refused = fixture([])
    expect(await refused.open(false)).toBeNull()
    expect(refused.writes).toHaveLength(0)
    const offline = fixture(new Error('unavailable'))
    await expect(offline.open()).rejects.toThrow('unavailable')
    expect(offline.writes).toHaveLength(0)
  })
})
