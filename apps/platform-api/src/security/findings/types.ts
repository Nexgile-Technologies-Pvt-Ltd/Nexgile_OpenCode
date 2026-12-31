/**
 * What a source of findings gives and gets (SCN-1, docs/cloud/security-findings.md#for-developers). Every source comes in through
 * `addFindings` (service.ts): our own scan, the review of a pull request, another scanner, an advisory, an attack test.
 */
import type { CodeAmount, CodeFindingConfidence, CodeFindingSeverity, CodeFindingSourceKind, CodeFindingState } from '@nexgile/platform-client'
import type { CodeWindow } from '@nexgile/shared/security-scan/fingerprint'
import type { AuditActorType } from '../../audit/sink.ts'

/** Who found it. `name` is what people read ("SonarQube"); the sources of our own have the name `''` of their kind (`OWN_NAMES`). */
export interface SourceId {
  kind: CodeFindingSourceKind
  name: string
}

export interface Source extends SourceId {
  /** What of the source it was: the number of a pull request (`#207`). */
  ref?: string | null
}

/** A package with a known weakness. */
export interface Dependency {
  /** `npm`, `pypi`, `maven`, `go`, …: as the package URL names it (https://github.com/package-url/purl-spec). */
  ecosystem: string
  name: string
  version: string
  /** The first version without the weakness, when there is one. */
  fixedIn?: string | null
}

export interface IncomingFinding {
  /** `security`, or what the other searches look for (SCN-5). */
  area?: string
  /** Left out: read out of the CWE numbers, the rule and the title (`weaknessKind`). */
  kind?: string
  cwe?: readonly number[]
  /** How the source calls the rule. */
  rule?: string | null
  /** How the source knows the finding again, when it does. */
  key?: string | null
  severity: CodeFindingSeverity
  confidence?: CodeFindingConfidence
  title: string
  /** Why it is weak. */
  description?: string | null
  /** How somebody gets in, one step after the other. */
  steps?: readonly string[]
  /** What to change. */
  proposal?: string | null
  /** From the root of the repository, with `/`. */
  path?: string | null
  startLine?: number | null
  endLine?: number | null
  /**
   * The flagged lines with `CONTEXT_LINES` lines before and after them. Without them a finding is known again only by its file and line, or by `key`.
   */
  code?: CodeWindow | null
  dependency?: Dependency | null
  /** How much of it there is, where that can be counted (SCN-5). */
  amount?: CodeAmount | null
  /** `CVE-2026-1234`, `GHSA-…`. */
  advisories?: readonly string[]
  /** Its page at the source. */
  url?: string | null
  /** When the source looked at the code, as an ISO time, where that was before the take-in: what was repaired after it is not open again because of it. */
  lookedAt?: string | null
}

export interface TakeIn {
  repositoryId: string
  branch: string
  commit?: string | null
  /** When the code was looked at. A report that comes late does not open again what was repaired after it. */
  seenAt: Date
  source: Source
  findings: readonly IncomingFinding[]
  /**
   * What was looked at completely: what this source found there before and does not find now is gone. Null: only a part was looked at (a
   * pull request, a search that ended half way), and nothing is closed. `paths`: the folders or files; left out, the whole repository.
   * `only`: nothing but these findings was looked for, by their ids: no other one can be gone.
   */
  whole: { areas: readonly string[]; paths?: readonly string[]; only?: readonly string[] } | null
  /**
   * Findings, by their ids, whose code is still where it was, although this source does not name them now: the same code in another file is a second
   * place then, and not the first one that moved.
   */
  stands?: readonly string[]
}

/** Who does something here: a person, a token, or a part of the platform. */
export interface FindingActor {
  userId: string | null
  audit: { type: AuditActorType; id: string | null }
  meta?: { requestId: string | null; ip: string | null; userAgent: string | null }
}

export interface TakenFinding {
  id: string
  isNew: boolean
  /** It was repaired, and it is there again. */
  isBack: boolean
  state: CodeFindingState
  /** Somebody said that it is no problem or that it is accepted: nobody is told again. */
  isQuiet: boolean
}

export interface TakenIn {
  takeId: string
  /** Different findings, after doubles within the report were joined. */
  found: number
  added: number
  back: number
  /** No longer there. */
  gone: number
  quiet: number
  /** One for each finding that was given, in the same order. */
  findings: TakenFinding[]
}
