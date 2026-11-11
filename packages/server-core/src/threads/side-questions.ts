/**
 * THR-09: `/btw` side questions about a project, in a side pane beside its chat.
 *
 * - The question is no chat entry and never reaches the coordinator or a thread. It is answered
 *   by one tool-less model call, from the project as the coordinator's wake shows it
 *   (`buildProjectSnapshot`: settings, instructions, memory, threads, the end of the chat).
 * - It uses the window's provider and model (the workspace's default connection), not the
 *   project's coordinator profile, and is not added to the project's Usage.
 * - Earlier side questions are kept in the project's own folder (`threads/side-questions.json`, so
 *   they go when the project is deleted), the last 20, each for 30 days.
 * - Stop ends an answer ("stopped"); a call is stopped after 120 s.
 */

import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWriteFileSync } from '@nexgile/shared/utils'
import {
  BTW_ANSWER_MAX,
  BTW_TIMEOUT_MS,
  buildBtwPrompt,
  cleanBtwError,
  normalizeBtwHistory,
  trimBtwHistory,
  type BtwExchange,
} from '@nexgile/shared/slash-commands/btw'
import { PROJECT_SIDE_QUESTION_SYSTEM_PROMPT, SIDE_QUESTIONS_KEEP_MS } from '@nexgile/shared/threads/chat-edits'
import { projectThreadsPaths } from '@nexgile/shared/threads'

export const SIDE_QUESTIONS_FILE = 'side-questions.json'

/** One plain request to the window's model (tests pass their own). */
export type SideQuestionAsker = (request: {
  workspaceRootPath: string
  systemPrompt: string
  prompt: string
  signal: AbortSignal
}) => Promise<{ text: string; model?: string }>

export function sideQuestionsPath(workspaceRootPath: string, projectSlug: string): string {
  return join(projectThreadsPaths(workspaceRootPath, projectSlug).dir, SIDE_QUESTIONS_FILE)
}

/** The side timeout, which tests may shorten with NEXGILE_BTW_TIMEOUT_MS. */
function timeoutMs(): number {
  const override = Number(process.env.NEXGILE_BTW_TIMEOUT_MS)
  return Number.isFinite(override) && override > 0 ? override : BTW_TIMEOUT_MS
}

export class ProjectSideQuestions {
  private readonly active = new Map<string, { stop(): void; key: string }>()

  constructor(
    private readonly ask: SideQuestionAsker,
    private readonly log?: { info(message: string): void; warn(message: string): void },
  ) {}

  /** The project's side questions, oldest first, those older than 30 days left out. */
  history(workspaceRootPath: string, projectSlug: string, now = Date.now()): BtwExchange[] {
    const path = sideQuestionsPath(workspaceRootPath, projectSlug)
    let raw: unknown = null
    try {
      raw = existsSync(path) ? JSON.parse(readFileSync(path, 'utf-8')) : null
    } catch {
      raw = null
    }
    return normalizeBtwHistory(raw).filter(e => now - e.askedAt < SIDE_QUESTIONS_KEEP_MS)
  }

  /** **Clear**: the project's side questions go. */
  clear(workspaceRootPath: string, projectSlug: string): void {
    rmSync(sideQuestionsPath(workspaceRootPath, projectSlug), { force: true })
  }

  /** **Stop** an answer still running. */
  stop(exchangeId: string): void {
    this.active.get(exchangeId)?.stop()
  }

  /** Whether an answer for this project runs now. */
  answering(workspaceRootPath: string, projectSlug: string): boolean {
    const key = sideQuestionsPath(workspaceRootPath, projectSlug)
    for (const entry of this.active.values()) if (entry.key === key) return true
    return false
  }

  /**
   * Answers `question` about the project. `snapshot` is the project as it is now. Resolves with the
   * finished exchange (done, stopped or error), which is kept with the project's side questions.
   */
  async answer(workspaceRootPath: string, projectSlug: string, snapshot: string, question: string, exchangeId: string): Promise<BtwExchange> {
    const text = question.trim()
    if (!text) throw new Error('Type a question after /btw')
    const key = sideQuestionsPath(workspaceRootPath, projectSlug)
    if (this.answering(workspaceRootPath, projectSlug)) throw new Error('A side question is being answered: wait for it, or stop it, first.')
    const exchange: BtwExchange = { id: exchangeId, question: text, answer: '', status: 'pending', askedAt: Date.now() }
    const controller = new AbortController()
    let reason: 'stopped' | 'timeout' | null = null
    const stopWith = (why: 'stopped' | 'timeout') => {
      if (reason) return
      reason = why
      controller.abort()
    }
    this.active.set(exchangeId, { stop: () => stopWith('stopped'), key })
    const limit = timeoutMs()
    const timer = setTimeout(() => stopWith('timeout'), limit)
    try {
      const earlier = this.history(workspaceRootPath, projectSlug).filter(e => e.status === 'done')
      const prompt = buildBtwPrompt(snapshot, text, earlier, { systemPrompt: PROJECT_SIDE_QUESTION_SYSTEM_PROMPT })
      const result = await Promise.race([
        this.ask({ workspaceRootPath, systemPrompt: PROJECT_SIDE_QUESTION_SYSTEM_PROMPT, prompt, signal: controller.signal }),
        new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true })),
      ])
      const full = result.text.trim()
      exchange.answer = full.slice(0, BTW_ANSWER_MAX)
      if (full.length > BTW_ANSWER_MAX) exchange.truncated = true
      exchange.status = 'done'
      if (result.model) exchange.model = result.model
    } catch (error) {
      if (reason === 'stopped') {
        exchange.status = 'stopped'
      } else if (reason === 'timeout') {
        exchange.status = 'error'
        exchange.error = `The side question timed out after ${Math.round(limit / 1000)} s.`
      } else {
        exchange.status = 'error'
        exchange.error = cleanBtwError(error instanceof Error ? error.message : String(error))
      }
    } finally {
      clearTimeout(timer)
      this.active.delete(exchangeId)
    }
    exchange.answeredAt = Date.now()
    try {
      const kept = this.history(workspaceRootPath, projectSlug).filter(e => e.id !== exchange.id)
      mkdirSync(projectThreadsPaths(workspaceRootPath, projectSlug).dir, { recursive: true })
      atomicWriteFileSync(key, JSON.stringify({ version: 1, exchanges: trimBtwHistory([...kept, exchange]) }, null, 2))
    } catch (error) {
      this.log?.warn(`[threads] could not keep a side question of ${projectSlug}: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.log?.info(`[threads] ${projectSlug}: side question ${exchange.status}`)
    return { ...exchange }
  }
}
