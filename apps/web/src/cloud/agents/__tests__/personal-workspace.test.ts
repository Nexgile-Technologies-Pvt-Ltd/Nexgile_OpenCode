import { describe, expect, test } from 'bun:test'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { openWorkspacePath, workspaceActions } from '../agents-model'
import { openPersonalWorkspace } from '../personal-workspace'
import { WorkspacesStore, type AgentsClient } from '../workspaces-store'
import { workspace } from './fixtures'

function fixture(items: ReturnType<typeof workspace>[] | Error) {
  const writes: unknown[] = []
  const client: AgentsClient = {
    call: (async (route: string, input: unknown) => {
      if (route === 'workspaces.list') {
        if (items instanceof Error) throw items
        return { items, nextCursor: null }
      }
      if (route !== 'workspaces.create') throw new Error(route)
      writes.push(input)
      return { workspace: workspace({ name: 'Personal Workspace', repositories: [], cowork: { canRun: false } }) }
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
    expect(f.writes[0]).toMatchObject({ params: { orgId: IDS.acme }, body: { personal: true, repositoryIds: [] } })
    expect(f.store.find(personal!.id)).toEqual(personal!)
    expect(openWorkspacePath('acme-dev', personal!)).toBe('/o/acme-dev/agents/open')
    expect(workspaceActions(personal!)).not.toContain('start')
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
