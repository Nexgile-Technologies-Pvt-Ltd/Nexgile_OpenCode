/**
 * OPS-10 step 1: the types of the launch gate (scripts/launch/gate.ts holds the checks, check.ts the command).
 *
 * A row's outcome is one of:
 * - `pass`: every part of the condition was checked and holds, with its evidence;
 * - `fail`: a part was checked and does not hold;
 * - `unknown`: a part could not be checked (its source is missing or unreachable), which never counts as a pass;
 * - `missing`: everything that could be checked holds, but a manual sign-off is missing or too old.
 */
import type { SignoffBook, SignoffSpec } from './signoffs'
import type { GitHubReader, LaunchStatus, Loaded, MetricsReader, PublicReader } from './sources'

export type Stage = 'closed-beta' | 'open-beta' | 'ga' | 'paid'
export const STAGES: readonly Stage[] = ['closed-beta', 'open-beta', 'ga', 'paid']
export type Product = 'cloud' | 'specs'
export const PRODUCTS: readonly Product[] = ['cloud', 'specs']
export type Env = 'local' | 'staging' | 'production'
export const ENVS: readonly Env[] = ['local', 'staging', 'production']
export type Outcome = 'pass' | 'fail' | 'unknown' | 'missing'

export interface GateResult {
  outcome: Outcome
  detail: string
  evidence?: string
}

export interface GateContext {
  env: Env
  product: Product
  stage: Stage
  now: Date
  repoRoot: string
  github: GitHubReader
  metrics: MetricsReader
  status: Loaded<LaunchStatus>
  web: PublicReader
  signoffs: SignoffBook
}

export interface GateCheck {
  /** 'G05', 'S02', 'P01', 'GA03' */
  id: string
  title: string
  products: Product[]
  /** The first stage that requires it */
  from: Stage
  /** The issues that own the condition */
  issues: string[]
  /** `manual`: only sign-off lines in docs/launch/<product>.md; `auto`: read from its sources (and maybe sign-offs too) */
  kind: 'auto' | 'manual'
  /** How the automatic part is checked, for docs/launch/checklist.md */
  how: string
  /** Sign-off lines this row also needs */
  signoffs?: SignoffSpec[]
  /**
   * The parts of the condition that wait for an owner-only item Aryan parked on #580 on 9 December 2026 (accounts,
   * keys, counsel, people). A row that does not pass names them, so a run on local staging says which of its failures
   * wait for the owner and which do not. They never make a row pass.
   */
  deferred?: Deferred[]
  run?(ctx: GateContext): Promise<GateResult>
}

/** The sections of #580, the issue that keeps the owner-only items (OPS-10, #422). */
export const DEFERRED_ISSUE = 580
export const DEFERRED_SECTIONS = {
  A: 'AWS accounts and the staging domain',
  B: 'the test GitHub App and repository',
  C: 'release signing',
  D: 'other accounts and keys',
  E: 'people, counsel and physical devices',
  F: 'quick items for Aryan',
} as const
export type DeferredSection = keyof typeof DEFERRED_SECTIONS

export interface Deferred {
  section: DeferredSection
  /** What waits there, in a few words: "the pen-test firm and contract" */
  what: string
}

export const pass = (detail: string, evidence?: string): GateResult => ({ outcome: 'pass', detail, ...(evidence ? { evidence } : {}) })
export const fail = (detail: string, evidence?: string): GateResult => ({ outcome: 'fail', detail, ...(evidence ? { evidence } : {}) })
export const unknown = (detail: string): GateResult => ({ outcome: 'unknown', detail })

const RANK: Record<Outcome, number> = { pass: 0, missing: 1, unknown: 2, fail: 3 }

/** All parts must pass: the worst outcome wins (fail, then unknown, then missing); details and evidence are joined. */
export function allOf(parts: GateResult[]): GateResult {
  if (parts.length === 0) return unknown('nothing was checked')
  const outcome = parts.reduce<Outcome>((worst, p) => (RANK[p.outcome] > RANK[worst] ? p.outcome : worst), 'pass')
  const evidence = parts.map((p) => p.evidence).filter(Boolean).join('; ')
  const details = [...new Set(parts.map((p) => p.detail))]
  return { outcome, detail: details.join('; '), ...(evidence ? { evidence } : {}) }
}

/** Whole days between two times. */
export function daysBetween(earlier: Date | string, later: Date): number {
  return (later.getTime() - new Date(earlier).getTime()) / 86_400_000
}
