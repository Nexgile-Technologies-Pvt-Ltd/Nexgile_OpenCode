/** The words of the attack tests (SCN-6): what each status, reason, check, ownership, proof and refusal is called. */
import type { TFunction } from 'i18next'
import { ATTACK_TEST_CHECKS, ATTACK_TEST_OWNERSHIP, ATTACK_TEST_PROOFS, ATTACK_TEST_REASONS, ATTACK_TEST_REFUSALS, ATTACK_TEST_STATUSES, type AttackTestCheck, type AttackTestOwnership, type AttackTestProof, type AttackTestReason, type AttackTestRefusal, type AttackTestStatus } from '@nexgile/platform-client'

/** Each key is written with its beginning in a template, which is how the build finds the words that this page loads (`apps/web/build/locale-split.ts`). */
const keys = <T extends string>(values: readonly T[], keyOf: (value: T) => string): Readonly<Record<T, string>> =>
  Object.fromEntries(values.map((value) => [value, keyOf(value)])) as Record<T, string>

export const STATUS_KEYS = keys(ATTACK_TEST_STATUSES, (value) => `web.attackTests.status.${value}`)
export const REASON_KEYS = keys(ATTACK_TEST_REASONS, (value) => `web.attackTests.reason.${value}`)
export const CHECK_KEYS = keys(ATTACK_TEST_CHECKS, (value) => `web.attackTests.checks.${value}`)
export const OWNERSHIP_KEYS = keys(ATTACK_TEST_OWNERSHIP, (value) => `web.attackTests.ownership.${value}`)
export const PROOF_KEYS = keys(ATTACK_TEST_PROOFS, (value) => `web.attackTests.proof.${value}`)
export const REFUSAL_KEYS = keys(ATTACK_TEST_REFUSALS, (value) => `web.attackTests.refusal.${value}`)

/** A reason the page does not say in words, because the card already shows the state another way. */
const SILENT_REASONS: ReadonlySet<AttackTestReason> = new Set(['person_stopped', 'interrupted'])

export const statusWords = (t: TFunction, status: AttackTestStatus): string => t(STATUS_KEYS[status])
export const reasonWords = (t: TFunction, reason: AttackTestReason | null): string | null =>
  reason === null || SILENT_REASONS.has(reason) ? null : t(REASON_KEYS[reason])
export const ownershipWords = (t: TFunction, ownership: AttackTestOwnership): string => t(OWNERSHIP_KEYS[ownership])
export const checkWords = (t: TFunction, check: AttackTestCheck): string => t(CHECK_KEYS[check])
export const proofWords = (t: TFunction, proof: AttackTestProof): string => t(PROOF_KEYS[proof])
export const refusalWords = (t: TFunction, refusal: AttackTestRefusal): string => t(REFUSAL_KEYS[refusal])
