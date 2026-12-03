/**
 * Claims of a move to In progress (SPC-10 step 6, claims.ts): an agent on an unassigned item takes it for the person it
 * acts for; on someone else's item it gets 409 `assigned_to_other` unless it sends `takeOver: true`; people are never
 * refused for an assignee; and checks registered by other issues (HND-02's `run_active`) answer for everyone.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../../http/errors.ts'
import type { SpecsActor } from '../../authz.ts'
import { claimCheckNames, claimInProgress, registerClaimCheck } from '../claims.ts'
import type { WorkItemRow } from '../records.ts'

const tx = {} as OrgTx
const ME = '01a2273d-97a2-7000-9e62-0000000000e1'
const OTHER = '01a2273d-97a2-7000-9e62-0000000000e2'

const row = (over: Partial<WorkItemRow> = {}) => ({ id: '01a2273d-97a2-7000-9e62-0000000000b1', assigneeId: null, assigneeName: null, assigneeFormer: false, ...over }) as WorkItemRow
const agent: SpecsActor = { userId: ME, source: 'mcp' }
const person: SpecsActor = { userId: ME, source: 'person' }

const removers: Array<() => void> = []
afterEach(() => {
  for (const r of removers.splice(0)) r()
})

describe('claimInProgress', () => {
  test('an agent on an unassigned item assigns it to the person it acts for; a person is not assigned by it', async () => {
    expect(await claimInProgress(tx, row(), agent, { takeOver: false })).toEqual({ assigneeId: ME })
    expect(await claimInProgress(tx, row(), person, { takeOver: false })).toEqual({})
    expect(await claimInProgress(tx, row({ assigneeId: ME }), agent, { takeOver: false })).toEqual({})
  })

  test("an agent on another person's item gets 409 assigned_to_other with their name; takeOver moves it and names the one before", async () => {
    const theirs = row({ assigneeId: OTHER, assigneeName: 'Ola Other' })
    const refused = await claimInProgress(tx, theirs, agent, { takeOver: false }).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(ApiError)
    expect(refused).toMatchObject({ code: 'assigned_to_other', status: 409, details: { assigneeId: OTHER, assigneeName: 'Ola Other' } })
    expect(await claimInProgress(tx, theirs, agent, { takeOver: true })).toEqual({ assigneeId: ME, previousAssigneeId: OTHER })
    // a person sees the assignee on the page and is not refused; with takeOver they take it too
    expect(await claimInProgress(tx, theirs, person, { takeOver: false })).toEqual({})
    expect(await claimInProgress(tx, theirs, person, { takeOver: true })).toEqual({ assigneeId: ME, previousAssigneeId: OTHER })
    // a former member is named as such
    const former = await claimInProgress(tx, row({ assigneeId: OTHER, assigneeName: 'Gone Person', assigneeFormer: true }), agent, { takeOver: false }).catch((e: unknown) => e)
    expect(former).toMatchObject({ details: { assigneeName: 'Former member' } })
  })

  test('a request that names the assignee itself is the claim', async () => {
    expect(await claimInProgress(tx, row({ assigneeId: OTHER }), agent, { takeOver: false, assigneeId: ME })).toEqual({})
  })

  test('a registered check refuses for everyone; a second registration of its name throws; removing it lets claims go on', async () => {
    const seen: string[] = []
    removers.push(
      registerClaimCheck('test.run-active', async (_tx, item, actor) => {
        seen.push(`${item.id}:${actor.source}`)
        return actor.userId === ME ? new ApiError('conflict', 'Another person runs this item.', { details: { reason: 'run_active' } }) : null
      }),
    )
    expect(claimCheckNames()).toContain('test.run-active')
    expect(() => registerClaimCheck('test.run-active', async () => null)).toThrow('registered already')
    expect(() => registerClaimCheck('Not A Name', async () => null)).toThrow('not a check name')
    await expect(claimInProgress(tx, row(), person, { takeOver: false })).rejects.toMatchObject({ code: 'conflict', details: { reason: 'run_active' } })
    await expect(claimInProgress(tx, row(), agent, { takeOver: true })).rejects.toMatchObject({ code: 'conflict' })
    expect(seen).toHaveLength(2)
    removers.pop()!()
    expect(await claimInProgress(tx, row(), agent, { takeOver: false })).toEqual({ assigneeId: ME })
  })
})
