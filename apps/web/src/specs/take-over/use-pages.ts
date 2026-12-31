/** BIG-2: the pages of a chat or a long run, read again when something happens in the project, and taking them over one press each. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PagesToTake, PageToTake } from '@nexgile/platform-client'
import { announceAppliedProposal } from '../agent/chat/applied'
import { chatTabs } from '../agent/chat/tabs'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { isSamePage, isTooLong, pageKey, takeOver, takeOverProblem, textToSend, type PagesOf, type Took } from './model'
import { keepWords, wordsOf } from './kept-words'

export type PagesState = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; pages: PagesToTake }

const readPages = (client: SpecsClient, orgId: string, projectId: string, of: PagesOf): Promise<PagesToTake> =>
  'sent' in of
    ? client.call('specs.sentPages.list', { params: { orgId, projectId } })
    : 'run' in of
    ? client.call('specs.pagesToTake.ofRun', { params: { orgId, projectId, runId: of.run } })
    : client.call('specs.pagesToTake.ofChat', { params: { orgId, chatId: of.chat }, query: of.answer ? { messageId: of.answer } : {} })

/** What the last press did, for the sentence at the top. */
export interface Said {
  page: PageToTake
  took: Took
}

export interface Pages {
  state: PagesState
  reload(): void
  /** The pages that are being taken over. */
  busy: ReadonlySet<string>
  /** Why a page was not taken over, by its key. */
  problems: ReadonlyMap<string, SpecsProblem>
  said: Said | null
  take(page: PageToTake): Promise<Took | null>
}

/** `owner`: the person in the project, whose own words on a page go with it. */
export function usePages(client: SpecsClient, orgId: string, projectId: string, of: PagesOf, owner: string): Pages {
  const [state, setState] = useState<PagesState>({ status: 'loading' })
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [problems, setProblems] = useState<ReadonlyMap<string, SpecsProblem>>(new Map())
  const [said, setSaid] = useState<Said | null>(null)
  const from = 'sent' in of ? 'sent' : 'run' in of ? `run ${of.run}` : `chat ${of.chat} ${of.answer ?? ''}`
  const asked = useRef(0)
  const answered = useRef(0)
  const at = useRef(of)
  at.current = of

  const reload = useCallback(async (): Promise<PagesToTake | null> => {
    const turn = ++asked.current
    try {
      const pages = await readPages(client, orgId, projectId, at.current)
      if (turn >= answered.current) {
        answered.current = turn
        setState({ status: 'ready', pages })
      }
      return pages
    } catch (error) {
      // what is shown stays when it cannot be read again
      if (turn >= answered.current) setState((now) => (now.status === 'ready' ? now : { status: 'error', problem: specsProblem(error) }))
      return null
    }
  }, [client, orgId, projectId])
  useEffect(() => {
    // the answers about another chat or run come too late
    answered.current = ++asked.current
    setState({ status: 'loading' })
    setSaid(null)
    setProblems(new Map())
    void reload()
  }, [reload, from])
  useProjectEvents(orgId, projectId, () => void reload())

  const working = useRef(new Set<string>())
  const take = useCallback(
    async (page: PageToTake): Promise<Took | null> => {
      const key = pageKey(page)
      // pressed twice, or Enter while it works
      if (working.current.has(key)) return null
      const own = wordsOf(owner, key)
      const setProblem = (problem: SpecsProblem | null) =>
        setProblems((now) => {
          const next = new Map(now)
          if (problem) next.set(key, problem)
          else next.delete(key)
          return next
        })
      if (isTooLong(textToSend(own))) {
        setProblem({ key: 'specs.takeOver.tooLong' })
        return null
      }
      working.current.add(key)
      setBusy(new Set(working.current))
      setProblem(null)
      setSaid(null)
      try {
        const took = await takeOver(client, { orgId, projectId }, page, own)
        if (!(took.is === 'there' && took.ownWordsLeft)) keepWords(owner, key, null)
        const now = await reload()
        // the page as it is by now says where it is
        setSaid({ page: now?.items.find((one) => isSamePage(one, page)) ?? page, took })
        announceAppliedProposal({ orgId, kind: 'document' })
        // the chat may stand open beside the page, or in another tab
        if (page.chatId !== null && page.of === null) chatTabs().tellAll({ orgId, projectId, chatId: page.chatId })
        return took
      } catch (error) {
        setProblem(takeOverProblem(error))
        void reload()
        return null
      } finally {
        working.current.delete(key)
        setBusy(new Set(working.current))
      }
    },
    [client, orgId, projectId, owner, reload],
  )
  return { state, reload: () => void reload(), busy, problems, said, take }
}
