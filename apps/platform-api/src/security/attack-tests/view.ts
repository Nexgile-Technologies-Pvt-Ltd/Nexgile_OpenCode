/** The rows of attack tests as the API gives them (SCN-6). */
import type { AttackTest, AttackTestAgreement, AttackTestRequest, AttackTestRow as AttackTestRowJson, AttackTestTarget } from '@nexgile/platform-client'
import type { AgreementRow, RequestRow, RunRow, TargetRow } from './store.ts'

export function targetJson(row: TargetRow): AttackTestTarget {
  return {
    id: row.id,
    address: row.address,
    proof: row.proof,
    proofAt: row.proofAt,
    ownership: row.ownership,
    refusal: row.refusal,
    checkedAt: row.checkedAt ? row.checkedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    hasAgreement: row.hasAgreement,
  }
}

export function agreementJson(row: AgreementRow): AttackTestAgreement {
  return {
    targetId: row.targetId,
    addresses: row.addresses,
    window: { days: row.windowDays, fromHour: row.windowFromHour, toHour: row.windowToHour, timeZone: row.windowTimeZone },
    ratePerSecond: row.ratePerSecond,
    accounts: row.accounts,
    contact: row.contact,
    version: row.version,
    acceptedBy: row.acceptedBy,
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
  }
}

function rowFields(row: RunRow): AttackTestRowJson {
  return {
    id: row.id,
    targetId: row.targetId,
    address: row.address,
    status: row.status,
    reason: row.reason,
    checks: row.checks,
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    counts: { requests: row.requests, refused: row.refused, findings: row.findings, trapsTouched: row.trapsTouched },
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
  }
}

export const runRowJson = (row: RunRow): AttackTestRowJson => rowFields(row)

export function runJson(row: RunRow): AttackTest {
  return {
    ...rowFields(row),
    spent: { calls: row.calls, tokensIn: row.tokensIn, tokensOut: row.tokensOut, usd: row.usd === null ? null : Number(row.usd) },
    threadId: row.threadId,
    report: row.report,
    stoppedBy: row.stoppedBy,
    limitUsd: Number(row.limitUsd),
  }
}

export function requestJson(row: RequestRow): AttackTestRequest {
  return { at: row.at.toISOString(), method: row.method, host: row.host, path: row.path, purpose: row.purpose, allowed: row.allowed, refused: row.refused, status: row.status }
}
