/** **All work** in the desktop app (CLI-8, docs/cloud/all-work.md): the chats and threads of this computer and of the person's cloud workspaces. */
import { useEffect, useMemo, useRef } from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import type { AnswerRefusal } from '@nexgile/shared/all-work/cloud'
import type { WorkSource } from '@nexgile/shared/all-work/types'
import { useActionLabel } from '@/actions'
import { allWorkAtom, nextWaitingAskedAtom } from '@/atoms/all-work'
import { AllWork, type AllWorkHost } from '@/components/all-work/AllWork'
import { SignIn } from '@/components/chat-to-cloud/parts'
import { Button } from '@/components/ui/button'
import { startTypingAhead } from '@/components/app-shell/input/typed-ahead'
import { useAppShellContext } from '@/context/AppShellContext'
import { peekAppHost } from '@/host'
import { useFreshAllWork, useOpenWork } from '@/hooks/useAllWork'
import { navigate, routes } from '@/lib/navigate'

/** The main process says why in a word (`WorkReply`). */
class Refused extends Error {
  constructor(readonly why: AnswerRefusal) { super(why) }
}

const OFFERED_WITHIN_MS = 15_000
const STARTING: WorkSource[] = [{ id: 'computer', name: null, state: 'reading', hasMore: false }]

export function AllWorkPage() {
  const { t } = useTranslation()
  const { isOffered, isSignedOut, items, sources } = useAtomValue(allWorkAtom)
  const nextAsked = useAtomValue(nextWaitingAskedAtom)
  const { hotkey } = useActionLabel('work.next')
  const { onInputChange, workspaces } = useAppShellContext()
  const heading = useRef<HTMLHeadingElement>(null)
  const openWork = useOpenWork()
  useFreshAllWork()
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  const host = useMemo((): AllWorkHost => {
    const api = window.electronAPI
    const goes = (open: () => void) => ({ open })
    return {
      find: words => api.findWork(words),
      again: () => void api.readAllWorkAgain().catch(() => {}),
      async answer({ key }, askId, answer) {
        const reply = await api.replyToWork(key, askId, answer)
        if ('refused' in reply) throw new Refused(reply.refused)
        return reply.result
      },
      open: item => goes(() => void openWork(item)),
      changes: item => (item.kind === 'thread' ? goes(() => void openWork(item, true)) : null),
      openSource({ id }) {
        const address = workspaces.find(({ cloud }) => cloud?.orgId === id)?.cloud?.apiUrl
        return address ? goes(() => void api.openUrl(address)) : null
      },
      errorWords: error => t(`allWork.refused.${error instanceof Refused ? error.why : 'failed'}`),
    }
  }, [openWork, workspaces, t])
  const wasOffered = useRef(false)
  useEffect(() => {
    if (isOffered) {
      wasOffered.current = true
      return
    }
    const leave = () => navigate(routes.view.allSessions(), { replace: true })
    // Switched off while it was open; the web app has a page of its own
    if (wasOffered.current || peekAppHost()?.allWork) return leave()
    // The app opened with this page: which organisations have it is read in a moment
    const timer = setTimeout(leave, OFFERED_WITHIN_MS)
    return () => clearTimeout(timer)
  }, [isOffered])
  // The one line about the sign-in says it for all of them
  const shown = useMemo(() => (!isOffered ? STARTING : isSignedOut ? sources.filter(({ id }) => id === 'computer') : sources), [isOffered, isSignedOut, sources])
  const newChat = () => {
    startTypingAhead(t('chatInput.placeholder.describeTask'), onInputChange)
    void navigate(routes.action.newSession())
  }
  return (
    <div className="h-full overflow-y-auto" data-all-work-area="">
      <div className="mx-auto w-full max-w-[100rem] px-6 pt-10 pb-8">
        <AllWork
          items={items} sources={shown} hasComputer host={host} heading={heading} headingLook="text-title font-semibold" nextAsked={nextAsked} nextHotkey={hotkey}
          start={<Button variant="secondary" onClick={newChat} data-new-chat="">{t('allWork.newChat')}</Button>}
          notice={isSignedOut && (
            <div role="status" className="rounded-lg border border-border bg-raised px-3 py-2 text-label" data-testid="all-work-sign-in">
              <p>{t('allWork.signIn.about')}</p>
              <SignIn onSignedIn={() => void window.electronAPI.readAllWorkAgain().catch(() => {})} />
            </div>
          )}
        />
      </div>
    </div>
  )
}
