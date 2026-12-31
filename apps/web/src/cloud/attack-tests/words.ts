/** The words of the attack tests (SCN-6): what each status, reason, check, ownership, proof and refusal is called. */
import type { TFunction } from 'i18next'
import { ATTACK_TEST_CHECKS, ATTACK_TEST_OWNERSHIP, ATTACK_TEST_PROOFS, ATTACK_TEST_REASONS, ATTACK_TEST_REFUSALS, ATTACK_TEST_STATUSES, type AttackTestCheck, type AttackTestOwnership, type AttackTestProof, type AttackTestReason, type AttackTestRefusal, type AttackTestStatus } from '@nexgile/platform-client'

const keys = <T extends string>(values: readonly T[], prefix: string): Readonly<Record<T, string>> =>
  Object.fromEntries(values.map((value) => [value, `${prefix}.${value}`])) as Record<T, string>

export const STATUS_KEYS = keys(ATTACK_TEST_STATUSES, 'web.attackTests.status')
export const REASON_KEYS = keys(ATTACK_TEST_REASONS, 'web.attackTests.reason')
export const CHECK_KEYS = keys(ATTACK_TEST_CHECKS, 'web.attackTests.checks')
export const OWNERSHIP_KEYS = keys(ATTACK_TEST_OWNERSHIP, 'web.attackTests.ownership')
export const PROOF_KEYS = keys(ATTACK_TEST_PROOFS, 'web.attackTests.proof')
export const REFUSAL_KEYS = keys(ATTACK_TEST_REFUSALS, 'web.attackTests.refusal')

/** A reason the page does not say in words, because the card already shows the state another way. */
const SILENT_REASONS: ReadonlySet<AttackTestReason> = new Set(['person_stopped', 'interrupted'])

export const statusWords = (t: TFunction, status: AttackTestStatus): string => t(STATUS_KEYS[status])
export const reasonWords = (t: TFunction, reason: AttackTestReason | null): string | null =>
  reason === null || SILENT_REASONS.has(reason) ? null : t(REASON_KEYS[reason])
export const ownershipWords = (t: TFunction, ownership: AttackTestOwnership): string => t(OWNERSHIP_KEYS[ownership])
export const checkWords = (t: TFunction, check: AttackTestCheck): string => t(CHECK_KEYS[check])
export const proofWords = (t: TFunction, proof: AttackTestProof): string => t(PROOF_KEYS[proof])
export const refusalWords = (t: TFunction, refusal: AttackTestRefusal): string => t(REFUSAL_KEYS[refusal])
