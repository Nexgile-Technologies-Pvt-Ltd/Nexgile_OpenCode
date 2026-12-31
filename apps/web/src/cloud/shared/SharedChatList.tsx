/** The chats that are shared with a person, those that they share, and for administrators all of them, with the rule of the organisation (SHW-4). */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, MessagesSquare } from 'lucide-react'
import { memberAllows, type SharedChatList as ListAnswer, type SharedChatListed, type SharedChatWhich } from '@nexgile/platform-client'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { SettingsTable, type SettingsColumn } from '../../settings/components/SettingsTable'
import { usePagedList } from '../../settings/components/use-paged-list'
import { useSettled } from '../../settings/components/use-settled'
import { shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { ShellLink } from '../../shell/ShellLink'
import { coworkPath } from '../agents/agents-model'
import { LINK } from '../looks'
import type { VisitClient } from '../published/visit'
import { sharedChatPath } from './paths'
import { CAN_KEYS, chatInWorkspacePath, peopleWords, sharedProblem, stateWords, untilWords } from './shared-model'

const SEARCH_MS = 300
/** A link that a finger hits. */
const THUMB = 'pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center'
const WHICH_KEYS: Record<SharedChatWhich, string> = { with_me: 'cloud.sharedChat.list.withMe', by_me: 'cloud.sharedChat.list.byMe', all: 'cloud.sharedChat.list.all' }
const EMPTY_KEYS: Record<SharedChatWhich, string> = { with_me: 'cloud.sharedChat.list.emptyWithMe', by_me: 'cloud.sharedChat.list.emptyByMe', all: 'cloud.sharedChat.list.emptyAll' }

export function SharedChatList({ client }: { client: VisitClient }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const isAdmin = memberAllows(org, 'org.update')
  const [which, setWhich] = useState<SharedChatWhich>('with_me')
  const [text, setText] = useState('')
  const words = useSettled(text.trim(), SEARCH_MS)
  const [ending, setEnding] = useState<SharedChatListed | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pages, list] = usePagedList<SharedChatListed, ListAnswer & { items: SharedChatListed[] }>(`shared-chats:${org.orgId}:${which}:${words}`, async (cursor) => {
    const page = await client.call('sharedChats.list', { params: { orgId: org.orgId }, query: { which, ...(words && { words }), ...(cursor && { cursor }) } })
    return { ...page, items: page.chats }
  })
  const total = pages.page?.total ?? 0
  const columns = useMemo<SettingsColumn<SharedChatListed>[]>(() => [
    {
      key: 'chat', header: t('cloud.sharedChat.list.chat'), className: 'align-top min-w-0',
      cell: (one) => {
        const title = shortName(one.title || t('cloud.sharedChat.untitled'), 200)
        const href = which === 'with_me' ? sharedChatPath(org.slug, one.id) : which === 'by_me' && one.workspace ? chatInWorkspacePath(org.slug, one.workspace.id, one.workspace.chatId) : null
        return (
          <div className="flex min-w-0 flex-col gap-0.5">
            {href ? <ShellLink href={href} className={`${LINK} ${THUMB} text-label wrap-anywhere`} data-shared-chat-link={one.id}>{title}</ShellLink> : <span className="text-label font-medium wrap-anywhere">{title}</span>}
            <span className="text-secondary wrap-anywhere">
              {which === 'all' && one.workspace ? `${shortName(one.workspace.name, 60)} · ` : ''}{stateWords(one, locale, t)}
            </span>
          </div>
        )
      },
    },
    ...(which === 'by_me' ? [] : [{
      key: 'by', header: t('cloud.sharedChat.list.by'), className: 'align-top wrap-anywhere', wideOnly: true,
      cell: (one: SharedChatListed) => shortName(one.sharedBy?.name || t('cloud.sharedChat.unnamed'), 60),
    }]),
    which === 'with_me'
      ? { key: 'can', header: t('cloud.sharedChat.list.you'), className: 'align-top wrap-anywhere', cell: (one: SharedChatListed) => (one.can ? <>{t(CAN_KEYS[one.can])}<span className="block text-secondary">{untilWords(one.until, locale, t)}</span></> : null) }
      : { key: 'with', header: t('cloud.sharedChat.list.with'), className: 'align-top wrap-anywhere', cell: (one: SharedChatListed) => peopleWords(one.people ?? [], locale, t) },
    ...(which === 'with_me' ? [] : [{
      key: 'end', header: <span className="sr-only">{t('cloud.sharedChat.end.button')}</span>, className: 'align-top text-end',
      cell: (one: SharedChatListed) => one.mayEnd && <SecondaryButton aria-label={t('cloud.sharedChat.end.of', { name: one.title })} onClick={() => setEnding(one)} data-shared-chat-end={one.id}>{t('cloud.sharedChat.end.button')}</SecondaryButton>,
    }]),
  ], [locale, org.slug, t, which])
  const isEmpty = pages.status === 'ready' && pages.items.length === 0
  return (
    <div className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans text-foreground sm:px-8 sm:pt-6" data-shared-chats={which}>
      <ShellLink href={coworkPath(org.slug)} className={`${PROJECT_BACK} self-start`}><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('web.titles.cowork')}</ShellLink>
      <div className="flex min-w-0 flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.titles.sharedChats')}</h1>
        <p className={PAGE_DESCRIPTION}>{t('cloud.sharedChat.list.lead')}</p>
        {isAdmin && <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/shared-chats`} className={`${LINK} ${THUMB} self-start text-label-sm`} data-shared-chat-rule-link>{t('cloud.sharedChat.rule.label')}</ShellLink>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <div role="group" aria-label={t('cloud.sharedChat.list.which')} className="flex min-w-0 flex-wrap rounded-lg border border-border p-0.5">
          {(['with_me', 'by_me', ...(isAdmin ? ['all' as const] : [])] as const).map((one) => (
            <button
              key={one} type="button" aria-pressed={which === one} onClick={() => { setNotice(null); setWhich(one) }} data-shared-chats-which={one}
              className="min-h-8 rounded-md px-3 text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent aria-pressed:bg-fill-selected max-sm:min-h-11"
            >
              {t(WHICH_KEYS[one])}
            </button>
          ))}
        </div>
        {!(isEmpty && text === '') && <ListSearch label={t('cloud.sharedChat.list.search')} value={text} onChange={setText} />}
        <p role="status" className="text-label-sm text-secondary" data-shared-chats-count={total}>{pages.status === 'ready' && total > 0 ? t(words ? 'web.settings.previews.found' : 'cloud.sharedChat.list.count', { count: total }) : ''}</p>
      </div>
      {notice && <div role="status"><Notice tone="info">{notice}</Notice></div>}
      <SettingsTable
        name="shared-chats" caption={t('cloud.sharedChat.list.caption')} columns={columns} snapshot={pages} rowKey={(one: SharedChatListed) => one.id} rowLabel={(one) => one.title}
        emptyText={words ? t('web.settings.table.noMatch') : <ListEmpty icon={MessagesSquare} title={t(EMPTY_KEYS[which])}>{t('cloud.sharedChat.list.emptyHint')}</ListEmpty>}
        onLoadMore={() => void list.loadMore()} onRetry={() => void (pages.status === 'error' ? list.load() : list.loadMore())}
      />
      {ending && (
        <ConfirmDialog
          name="end-shared-chat" danger title={t('cloud.sharedChat.end.title', { name: shortName(ending.title, 80) })} description={<p>{t('cloud.sharedChat.end.text')}</p>}
          confirmLabel={t('cloud.sharedChat.end.button')} busyLabel={t('cloud.sharedChat.end.busy')} onClose={() => setEnding(null)} describe={sharedProblem}
          onConfirm={async () => {
            await client.call('sharedChats.end', { params: { orgId: org.orgId, sharedChatId: ending.id } })
            setEnding(null)
            setNotice(t('cloud.sharedChat.end.said', { name: shortName(ending.title, 80) }))
            void list.refresh()
          }}
        />
      )}
    </div>
  )
}
