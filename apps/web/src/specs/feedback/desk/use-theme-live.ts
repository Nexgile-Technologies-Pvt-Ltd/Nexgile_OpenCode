/** What a person can do with a theme that is live, or is to be (FDB-3): one thing at a time, and each answers the theme as it is now. */
import { useCallback, useRef, useState } from 'react'
import type { MarkThemeLiveInput, ThemeDetail } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import type { FeedbackProblem } from '../model'
import type { LiveBusy } from './LiveBox'
import { liveProblem, type Message } from './live-model'

export interface ThemeLive {
  busy: LiveBusy
  problem: FeedbackProblem | null
  send(message: Message): void
  hold(): void
  /** Answers whether it is live now. */
  mark(body: MarkThemeLiveInput): Promise<boolean>
  unmark(): void
  /** Forgets the sentence of the last refusal. */
  clear(): void
}

export function useThemeLive({ client, orgId, theme, onTheme, onDone }: { client: SpecsClient; orgId: string; theme: ThemeDetail | null; onTheme(theme: ThemeDetail): void; onDone(): void }): ThemeLive {
  const [busy, setBusy] = useState<LiveBusy>(null)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const isBusy = useRef(false)
  const clear = useCallback(() => setProblem(null), [])

  async function run(what: Exclude<LiveBusy, null>, call: (params: { orgId: string; themeId: string }, live: ThemeDetail['live']) => Promise<{ theme: ThemeDetail }>): Promise<boolean> {
    if (!theme || isBusy.current) return false
    isBusy.current = true
    setBusy(what)
    setProblem(null)
    try {
      onTheme((await call({ orgId, themeId: theme.id }, theme.live)).theme)
      return true
    } catch (error) {
      setProblem(liveProblem(error))
      return false
    } finally {
      isBusy.current = false
      setBusy(null)
      // also after a refusal: what the page shows may be older than what is true now
      onDone()
    }
  }

  return {
    busy,
    problem,
    // the server takes the life and the last press that the page showed: a lost answer, or a second press, sends nothing twice
    send: (message) => void run('send', (params, live) => client.call('specs.themes.tell', { params, body: { live: live.now?.id ?? '', toldAt: live.told?.at ?? null, ...message } })),
    hold: () => void run('hold', (params) => client.call('specs.themes.holdMessage', { params })),
    mark: (body) => run('mark', (params) => client.call('specs.themes.live', { params, body })),
    unmark: () => void run('unmark', (params) => client.call('specs.themes.notLive', { params })),
    clear,
  }
}
