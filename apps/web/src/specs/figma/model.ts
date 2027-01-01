/**
 * The words and rules of **Figma**, a tab of a project's settings (DSI-5, docs/specs/figma-frames.md), without React:
 * what each file is doing, why it is not read, and the sentence of a failed call. The server decides every request.
 */
import { FIGMA_LIMITS, figmaPlaceOf, type FigmaFile, type FigmaFileState } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { problemKey } from '../../settings/pages/connection-model'
import { codeOf, detailString, retryAfterOf } from '../../shell/errors'
import type { StatusTone } from '../knowledge/model'
import { webAddress } from '../sources/add-source'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** How often the tab reads its files again: while one is about to be asked for, and otherwise. */
export const FIGMA_DUE_MS = 5_000
export const FIGMA_REFRESH_MS = 30_000

export const STATE_WORDS: Readonly<Record<FigmaFileState, { key: string; tone: StatusTone }>> = {
  followed: { key: 'specs.figma.state.followed', tone: 'good' },
  waiting: { key: 'specs.figma.state.waiting', tone: 'busy' },
  paused: { key: 'specs.figma.state.paused', tone: 'neutral' },
  failing: { key: 'specs.figma.state.failing', tone: 'bad' },
  closed: { key: 'specs.figma.state.closed', tone: 'bad' },
  disconnected: { key: 'specs.figma.state.disconnected', tone: 'neutral' },
}

/** Figma is asked for the file within seconds. */
export const isDue = (file: Pick<FigmaFile, 'nextAskAt' | 'state'>, now: number): boolean => file.nextAskAt !== null && file.state !== 'waiting' && Date.parse(file.nextAskAt) <= now

/** Whether **Ask now** has something to ask: a frame that a requirement shows, and nothing in its way. */
export const canAsk = (file: Pick<FigmaFile, 'state' | 'frames'>): boolean => file.frames > 0 && (file.state === 'followed' || file.state === 'failing' || file.state === 'closed')

/** What a file's state means, where the word alone does not say it; `when`: the time in words. */
export function stateSentence(file: Pick<FigmaFile, 'state' | 'problem' | 'waitUntil'>, when: (iso: string) => string): { key: string; values?: Record<string, string> } | null {
  switch (file.state) {
    case 'followed':
      return null
    case 'waiting':
      return { key: 'specs.figma.hint.waiting', values: { when: file.waitUntil ? when(file.waitUntil) : '' } }
    case 'paused':
      return { key: 'specs.figma.hint.paused' }
    case 'closed':
      return { key: 'specs.figma.hint.closed' }
    case 'disconnected':
      return { key: 'specs.figma.hint.disconnected' }
    case 'failing':
      return { key: file.problem === 'frame_too_large' ? 'specs.figma.hint.tooLarge' : problemKey(file.problem) }
  }
}

/** The link of a file, or of anything in it, as somebody typed it; null for any other address. */
export function fileLinkOf(typed: string): string | null {
  const link = webAddress(typed)
  return figmaPlaceOf(link) ? link : null
}

const CONFLICTS: Readonly<Record<string, string>> = {
  already_there: 'specs.figma.errors.alreadyThere',
  file_closed: 'specs.figma.errors.closed',
  connection_paused: 'specs.figma.errors.connectionPaused',
}

/** The sentence of a failed call of this tab. */
export function figmaProblem(error: unknown, when: (iso: string) => string): SpecsProblem {
  const code = codeOf(error)
  if (code === 'conflict') {
    const reason = detailString(error, 'reason') ?? ''
    if (Object.hasOwn(CONFLICTS, reason)) return { key: CONFLICTS[reason]! }
    if (reason === 'wait') return { key: 'specs.figma.errors.wait', values: { when: when(detailString(error, 'until') ?? new Date(serverNow()).toISOString()) } }
    if (reason === 'connection_failed') {
      const problem = detailString(error, 'problem')
      return problem === 'disconnected' ? { key: 'specs.figma.hint.disconnected' } : { key: problemKey(problem), retryable: true }
    }
  }
  if (code === 'limit_reached') return { key: 'specs.figma.errors.limit', values: { max: FIGMA_LIMITS.filesPerProject } }
  if (code === 'feature_disabled') return { key: 'specs.figma.off' }
  if (code === 'validation_failed') return { key: 'specs.figma.add.linkInvalid' }
  if (code === 'not_found') return { key: 'specs.figma.errors.gone', gone: true }
  if (code === 'rate_limited') return { key: 'specs.figma.errors.tooOften', values: { count: Math.max(1, Math.ceil(retryAfterOf(error) / 60)) } }
  return specsProblem(error)
}
