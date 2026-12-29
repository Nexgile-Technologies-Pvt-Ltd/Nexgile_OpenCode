/**
 * RUL-3: a person's queue, read from and written to the server (`queue.ts` has its rules). An answer is sent the moment it
 * is given, beside others that are still on their way; the page says so and warns who closes it before they are stored.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AnswerRuleCheckBody, RuleCheck } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { checkProblem, refusalOf } from './model'
import { answered, emptyQueue, gone, kept, loaded, needsCount, needsMore, reopened, returned, stored, type Queue } from './queue'

export type QueueStatus = 'loading' | 'ready' | { error: unknown }

export interface RuleQueue {
  status: QueueStatus
  queue: Queue
  /** `writing`: the person writes about the rule that is shown next, so one that comes back waits behind it. */
  answer(check: RuleCheck, body: AnswerRuleCheckBody): void
  reopen(check: RuleCheck): void
  keep(id: string): void
  reload(): void
}

/** What changes a rule that waits: the checks themselves, the feature's text, its confirmation, its lines of code. */
const RELEVANT = new Set(['rule_check.changed', 'document.changed', 'document.restored', 'feature_rule.changed', 'requirement_source.changed'])

export function useRuleQueue(client: Pick<SpecsClient, 'call'>, orgId: string, projectId: string, writing: () => boolean): RuleQueue {
  const [status, setStatus] = useState<QueueStatus>('loading')
  const [queue, setQueue] = useState<Queue>(emptyQueue)
  const now = useRef(queue)
  const reads = useRef(0)
  const open = useRef(true)
  const change = useCallback((next: Queue) => {
    now.current = next
    if (open.current) setQueue(next)
  }, [])

  const read = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      const since = now.current.clock
      const [shown] = now.current.items
      const first = shown?.id ?? null
      if (!quiet) setStatus('loading')
      try {
        const page = await client.call('specs.ruleChecks.mine', { params: { orgId, projectId }, query: { limit: 20, ...(first ? { first } : {}) } })
        if (mine !== reads.current) return
        change(loaded(now.current, page, since, first))
        setStatus('ready')
        if (needsCount(now.current)) void read(true)
      } catch (error) {
        // a quiet read that failed leaves the rules that are here: the next answer or change reads again. Not for somebody
        // who left the project meanwhile: there is nothing to answer any more
        if (mine === reads.current && (!quiet || codeOf(error) === 'not_found')) setStatus({ error })
      }
    },
    [change, client, orgId, projectId],
  )
  useEffect(() => {
    open.current = true
    void read(false)
    return () => {
      open.current = false
      reads.current += 1
    }
  }, [read])
  useProjectEventsOf(orgId, projectId, (event) => RELEVANT.has(event.type), () => void read(true))

  const { size: onTheWay } = queue.sending
  useEffect(() => {
    if (onTheWay === 0) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [onTheWay])

  const answer = useCallback(
    (check: RuleCheck, body: AnswerRuleCheckBody) => {
      if (now.current.sending.has(check.id)) return
      change(answered(now.current, check))
      client.call('specs.ruleChecks.answer', { params: { orgId, projectId, checkId: check.id }, body }).then(
        (done) => {
          change(stored(now.current, check, done))
          if (needsMore(now.current) || needsCount(now.current)) void read(true)
        },
        (error) => {
          const refused = refusalOf(error)
          change(refused === 'gone' ? gone(now.current, check) : returned(now.current, check, { body, problem: checkProblem(error) }, writing()))
          if (refused || needsCount(now.current)) void read(true)
        },
      )
    },
    [change, client, orgId, projectId, read, writing],
  )
  const reopen = useCallback((check: RuleCheck) => change(reopened(now.current, check)), [change])
  const keep = useCallback((id: string) => change(kept(now.current, id)), [change])
  const reload = useCallback(() => void read(false), [read])
  return { status, queue, answer, reopen, keep, reload }
}
