import { describe, expect, test } from 'bun:test'
import type { Claim, Settlement } from '../../contracts/index.ts'
import { failedCases, ledgerCases, ledgerTests, ManualClock, MemoryLedger, memoryLedgerRig, rejection } from '../index.ts'

describe('MemoryLedger', () => ledgerTests(memoryLedgerRig()))

describe('the tests of the ledgers find a ledger that', () => {
  test('counts a limit after the claim and not with it', async () => {
    class Late extends MemoryLedger {
      override async claim(claim: Claim) {
        const free = await super.claim({ ...claim, limits: claim.limits.map(limit => ({ ...limit, amount: '0' })) })
        await Promise.resolve()
        return free
      }
    }
    expect(await failedCases(ledgerCases, memoryLedgerRig(Late))).toContain('of 20 requests of 100 against a limit of 500 at the same moment, exactly 5 are reserved')
  })

  test('sends a call again after a restart', async () => {
    class Again extends MemoryLedger {
      override async claim(claim: Claim) {
        return super.claim({ ...claim, keyIsSent: true })
      }
    }
    const failed = await failedCases(ledgerCases, memoryLedgerRig(Again))
    expect(failed).toContain('after a restart the keys are taken, the amounts are reserved, and a sent call is not sent again')
    expect(failed).toContain('a call is sent once, and again only when the system knows its key')
  })

  test('gives the amount of an unknown attempt back', async () => {
    class Hopes extends MemoryLedger {
      override async settle(areaId: string, attemptId: string, settlement: Settlement, by?: Parameters<MemoryLedger['settle']>[3]) {
        return super.settle(areaId, attemptId, settlement.state === 'unknown' ? { ...settlement, state: 'failed' } : settlement, by)
      }
    }
    expect(await failedCases(ledgerCases, memoryLedgerRig(Hopes))).toContain('a proven failure gives its amount back; what was done or is unknown keeps it')
  })
})

test('a broken memory ledger rejects each call, and works again afterwards', async () => {
  const ledger = new MemoryLedger(new ManualClock())
  ledger.broken = new Error('the database does not answer')
  const claim: Claim = { scope: { areaId: 'a', runId: 'r', caseId: 'c', releaseDigest: 'd' }, requestKey: 'k', actionId: 'x', key: ['1'], input: {}, keyIsSent: false, limits: [] }
  for (const call of [() => ledger.claim(claim), () => ledger.open('a'), () => ledger.get('a', '1'), () => ledger.send('a', '1'), () => ledger.settle('a', '1', { state: 'done', output: null })]) expect((await rejection(call())).message).toBe('the database does not answer')
  ledger.broken = null
  expect((await ledger.claim(claim)).kind).toBe('claimed')
})
