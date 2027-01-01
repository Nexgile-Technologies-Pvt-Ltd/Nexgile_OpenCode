/**
 * `/o/<slug>/connect-chat#<secret>` (DOR-4, docs/cloud/chat-programs.md): the link that the bot sends into somebody's own chat. The page says which account becomes
 * whose, and after a yes it shows a number that the person writes to the bot. So the account is linked only when the same person is signed in here and writes there.
 *
 * The secret stands behind `#`, which no server sees, and goes from the address bar when the page has read it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy } from 'lucide-react'
import type { ChatLink, ChatLinkCode } from '@nexgile/platform-client'
import { activeLanguage, dateTimeFormat } from '../../format'
import { serverNow } from '../../server-clock'
import { Notice, PageColumn, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { settingsPath } from '../../settings/registry'
import { spaceName } from '../../shell/spaces'
import { shortName } from '../../shell/display'
import { useFragmentLinks } from '../../shell/fragment-link'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { sessionStore, useSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { useTaken } from '../../shell/use-taken'
import { useStep } from '../use-step'
import { chatProblem, spaced, tokenOf } from './model'

const LOOK_MS = 3_000

/** The secret of the address, which then goes from the address bar and the history. */
function takeToken(): string | null {
  const token = tokenOf(window.location.hash)
  if (window.location.hash) window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`)
  return token
}

type Look = { status: 'loading' } | { status: 'ready'; link: ChatLink } | { status: 'failed'; error: unknown }

export default function ConnectChatPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const { session } = useSession()
  const heading = usePageHeadingFocus()
  const [token, setToken] = useState(useTaken('chatProgram', takeToken))
  const [look, setLook] = useState<Look>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [code, setCode] = useState<ChatLinkCode | null>(null)
  const [isLinked, setLinked] = useState(false)
  const [isOver, setOver] = useState(false)
  const [copied, setCopied] = useState<boolean | null>(null)
  const { busy, error, run } = useStep()
  const number = useRef<HTMLParagraphElement>(null)

  // Another link opened in this tab: that one from here on
  useFragmentLinks(() => {
    setToken(takeToken())
    setCode(null)
    setLinked(false)
    setOver(false)
    setRound((n) => n + 1)
  })
  useEffect(() => {
    if (!token) return
    let isGone = false
    setLook({ status: 'loading' })
    platform.call('chatPrograms.lookAtLink', { params: { orgId }, body: { token } }).then(
      (link) => { if (!isGone) setLook({ status: 'ready', link }) },
      (failure: unknown) => { if (!isGone) setLook({ status: 'failed', error: failure }) },
    )
    return () => { isGone = true }
  }, [orgId, round, token])

  const link = look.status === 'ready' ? look.link : null
  const isWaiting = code !== null && !isLinked && !isOver
  const isAsking = useRef(false)
  const ask = useCallback(() => {
    if (!isWaiting || !link || isAsking.current) return
    isAsking.current = true
    platform.call('chatPrograms.list', { params: { orgId } })
      .then(({ mine }) => {
        if (mine.some((one) => one.accountId === link.accountId)) setLinked(true)
        else if (Date.parse(code.endsAt) <= serverNow()) setOver(true)
      }, () => undefined)
      .finally(() => { isAsking.current = false })
  }, [code, isWaiting, link, orgId])
  usePeriodicRefresh(ask, LOOK_MS)
  // the button is gone: whoever pressed it goes on at the number
  useEffect(() => { if (code) number.current?.focus() }, [code])

  const title = link ? t('web.chatPrograms.link.title', { title: link.title }) : t('web.chatPrograms.link.plain')
  const head = <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere">{title}</h1>
  if (!token) return <PageColumn>{head}<Notice tone="info">{t('web.chatPrograms.link.missing')}</Notice></PageColumn>
  if (look.status === 'loading') return <LoadingScreen />
  if (look.status === 'failed') {
    const problem = chatProblem(look.error)
    return (
      <PageColumn>
        {head}
        <div data-chat-link-problem=""><Notice>{t(problem.gone ? 'web.chatPrograms.link.over' : problem.key, problem.values)}</Notice></div>
        {!problem.gone && <div><SecondaryButton onClick={() => setRound((n) => n + 1)}>{t('web.shell.retry')}</SecondaryButton></div>}
      </PageColumn>
    )
  }
  const { account, program, title: kind, replaces } = look.link
  const me = session?.user.displayName || session?.user.email || ''
  if (isLinked) {
    return (
      <PageColumn>
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere">{t('web.chatPrograms.link.done')}</h1>
        <p role="status" className="text-label wrap-anywhere" data-chat-linked="">{t('web.chatPrograms.link.doneText', { account: shortName(account), title: kind })}</p>
        <ShellLink href={settingsPath(slug, 'chat-programs')} className="self-start text-label text-accent underline-offset-4 hover:underline">{t('web.chatPrograms.link.settings')}</ShellLink>
      </PageColumn>
    )
  }
  const refused = error === null ? null : chatProblem(error)
  return (
    <PageColumn>
      {head}
      <p className="text-label wrap-anywhere" data-chat-link="">{t('web.chatPrograms.link.text', { account: shortName(account), program: shortName(program), title: kind, name: shortName(me), org: shortName(spaceName(org, t)) })}</p>
      {!code && (
        <>
          <p className="text-label-sm text-secondary">{t('web.chatPrograms.link.means', { title: kind })}</p>
          {replaces && <Notice tone="info">{t('web.chatPrograms.link.replaces', { account: shortName(replaces) })}</Notice>}
          {refused && !refused.silent && <div data-chat-link-problem=""><Notice>{t(refused.gone ? 'web.chatPrograms.link.over' : refused.key, refused.values)}</Notice></div>}
          <div className="flex flex-wrap gap-2">
            {!refused?.gone && <PrimaryButton disabled={busy} onClick={() => run(async () => setCode(await platform.call('chatPrograms.claimLink', { params: { orgId }, body: { token } })))} data-chat-claim="">{t(busy ? 'web.chatPrograms.link.busy' : 'web.chatPrograms.link.yes')}</PrimaryButton>}
            <SecondaryButton disabled={busy} onClick={() => run(() => sessionStore.signOut())} data-chat-not-me="">{t('web.chatPrograms.link.notMe')}</SecondaryButton>
          </div>
          <p className="text-label-sm text-secondary">{t('web.chatPrograms.link.stranger')}</p>
        </>
      )}
      {code && (
        <>
          <p className="text-label wrap-anywhere">{t('web.chatPrograms.link.write', { title: kind })}</p>
          <div className="flex flex-wrap items-center gap-3">
            <p ref={number} tabIndex={-1} className="rounded-lg border border-border bg-sunken px-4 py-2 font-mono text-title font-semibold tabular-nums tracking-widest outline-none select-all" aria-label={t('web.chatPrograms.link.number', { digits: Array.from(code.code).join(' ') })} data-chat-code={code.code}>{spaced(code.code)}</p>
            <SecondaryButton
              className="gap-1.5" aria-label={t('web.common.copyValueOf', { name: t('web.chatPrograms.link.theNumber') })}
              onClick={() => { (navigator.clipboard?.writeText(code.code) ?? Promise.reject(new Error('no clipboard'))).then(() => setCopied(true), () => setCopied(false)) }}
            >
              <Copy aria-hidden="true" className="size-4 shrink-0" />{t('web.common.copyValue')}
            </SecondaryButton>
            <span role="status" className="text-label-sm">{copied === null ? '' : t(copied ? 'web.common.valueCopied' : 'web.common.valueNotCopied')}</span>
          </div>
          <p role="status" className="text-label-sm text-secondary" data-chat-waits={isOver ? 'over' : 'yes'}>{isOver ? t('web.chatPrograms.link.over') : t('web.chatPrograms.link.waits', { time: dateTimeFormat(activeLanguage(), { timeStyle: 'short' }).format(new Date(code.endsAt)) })}</p>
          <p className="text-label-sm text-secondary">{t('web.chatPrograms.link.onlyThere')}</p>
        </>
      )}
    </PageColumn>
  )
}
