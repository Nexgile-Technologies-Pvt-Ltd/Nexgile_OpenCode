import { describe, expect, test } from 'bun:test'
import type { RequestContext } from '@nexgile/server-core/transport'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { kindsOf, setupImportOverrides } from '../setup-import.ts'

const ctx = { clientId: 'c', workspaceId: 'w', webContentsId: null, principal: { sub: 'user_1' } } as RequestContext

describe('the audit events of a setup that was taken over', () => {
  test('say who, how many of each kind, and no name', async () => {
    const events: RunnerEventEntry[] = []
    const overrides = setupImportOverrides(list => { events.push(...list) })
    const taken = ['person:claude:command:ship', 'person:codex:command:go:there', 'repository:cursor:hook:cursor.stop.1'].map(id => ({ id, becomes: 'x' }))
    const answer = { taken, problems: [], look: {} }
    expect(await overrides['setupImport:take']!(async () => answer)(ctx, 'w', null, [])).toBe(answer as never)
    await overrides['setupImport:setKeys']!(async () => [])(ctx, 'w', null, 'id', [{ name: 'KEY', value: 'made-up' }])
    await overrides['setupImport:letRun']!(async () => [])(ctx, 'w', null, 'id', 'print')
    expect(events.map(({ type, userId, data }) => ({ type, userId, data }))).toEqual([
      { type: 'setup.taken', userId: 'user_1', data: { kinds: 'command 2, hook 1' } },
      { type: 'setup.keys_saved', userId: 'user_1', data: {} },
      { type: 'setup.commands_allowed', userId: 'user_1', data: {} },
    ])
  })

  test('there is none when nothing was taken over or it was refused, and a full outbox loses no answer', async () => {
    const none = setupImportOverrides(() => { throw new Error('no event expected') })
    expect(await none['setupImport:take']!(async () => ({ taken: [], problems: [] }))(ctx)).toEqual({ taken: [], problems: [] } as never)
    // A second press: it was there already
    expect(await none['setupImport:take']!(async () => ({ taken: [{ id: 'person:claude:command:ship', becomes: 'x', wasHere: true }], problems: [] }))(ctx)).toMatchObject({ problems: [] })
    await expect(none['setupImport:letRun']!(async () => { throw new Error('changed') })(ctx) as Promise<unknown>).rejects.toThrow('changed')
    expect(await none['setupImport:setKeys']!(async () => ['x'])(ctx)).toEqual(['x'] as never)
  })

  test('counts by kind', () => expect(kindsOf([])).toBe(''))
})
