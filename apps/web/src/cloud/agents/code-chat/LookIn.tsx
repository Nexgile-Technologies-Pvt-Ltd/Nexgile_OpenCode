/**
 * WIS-2: the line above a chat that can read the code of the organisation (docs/cloud/home.md, "Ask about your code"): in which repositories it looks, and how deep.
 * While nobody chose, it looks in all that the person may open. Where nothing is in the index yet, it says so, and who can change that.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Search, X } from 'lucide-react'
import { COWORK_CODE_DEPTHS, COWORK_CODE_REPOSITORIES, type HostedCodeIndex, type RouteResponse, type ROUTES } from '@nexgile/platform-client'
import { formatNumber, formatRelative } from '../../../format'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { usePagedList, useSaidBeside } from '../../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { useSettled } from '../../../settings/components/use-settled'
import { markOf, rereadMs } from '../../../settings/code-index/code-index-model'
import { apart, nameProps } from '../../../shell/display'
import { platform } from '../../../shell/platform'
import { ShellLink } from '../../../shell/ShellLink'
import { agentsProblem } from '../agents-errors'
import { gitSettingsPath } from '../agents-model'
import { shortNames, shownRepositories, withoutRepository, type Look, type LookedIn } from './code-chat'
import { useDrawnEachMinute } from '../../../shell/use-now'
import '../chat-parts.css'
import './code-chat.css'

type Page = RouteResponse<(typeof ROUTES)['codeIndex.list']>
const PAGE = 50
/** One more than stand above the chat by name. */
const FIRST = 5

const keyOf = (row: HostedCodeIndex): string => row.repositoryId
const read = (orgId: string, limit: number, query: string, cursor: string | undefined): Promise<Page> =>
  platform.call('codeIndex.list', { params: { orgId }, query: { limit, state: 'wanted', ...(query ? { query } : {}), ...(cursor ? { cursor } : {}) } })

/** `onReady`: whether there is code that a question can be about. */
export function LookIn({ orgId, slug, look, onChange, onReady, isBusy }: { orgId: string; slug: string; look: Look; onChange(look: Partial<Look>): void; onReady(isReady: boolean): void; isBusy: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [snapshot, list] = usePagedList<HostedCodeIndex, Page>(`look-in:${orgId}`, (cursor) => read(orgId, FIRST, '', cursor), { keyOf, quiet: true })
  const said = useSaidBeside<HostedCodeIndex, Page>(snapshot)
  const settings = said?.settings
  const [isOpen, setIsOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const add = useRef<HTMLButtonElement>(null)
  usePeriodicRefresh(() => void list.refresh(), rereadMs(settings))

  const close = () => {
    setIsOpen(false)
    add.current?.focus()
  }
  useEffect(() => {
    if (!isOpen) return
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setIsOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [isOpen])
  useEffect(() => { if (isBusy) setIsOpen(false) }, [isBusy])

  const { items, hasMore } = snapshot
  const isReady = settings !== undefined && (items.some((row) => row.index !== null) || (hasMore && settings.counts.ready > 0))
  useEffect(() => { onReady(isReady) }, [isReady, onReady])

  // An installation that cannot answer yet, or a line that is gone: the chat itself still answers
  if (!settings) return null
  if (!isReady && !look.repositories) {
    const link = 'font-medium text-accent underline underline-offset-2'
    const isMade = settings.counts.waiting + settings.counts.working > 0
    // There is an index, but of nothing that this person may open at the Git host, as far as is known
    const why = said?.problem === 'not_linked' ? 'notLinked' : settings.counts.ready > 0 && items.length === 0 ? 'closed' : isMade ? 'making' : 'nothing'
    return (
      <p className="code-look text-label-sm text-secondary" data-look-in={why}>
        <span>{t(why === 'notLinked' ? 'cloud.cowork.code.linkFirst' : why === 'closed' ? said?.problem ? 'web.settings.git.codeIndex.hostUnavailable' : 'cloud.cowork.code.noneOpen' : why === 'making' ? 'cloud.cowork.code.making' : settings.mayManage ? 'cloud.cowork.code.nothing' : 'cloud.cowork.code.nothingAsk')}</span>
        {why === 'notLinked' && <ShellLink href="/account/git-accounts" className={link}>{t('cloud.cowork.code.linkAccount')}</ShellLink>}
        {why === 'nothing' && settings.mayManage && <ShellLink href={gitSettingsPath(slug)} className={link}>{t('cloud.cowork.code.openGit')}</ShellLink>}
      </p>
    )
  }
  const known = hasMore ? null : items.filter((row) => row.index !== null).map((row): LookedIn => ({ id: row.repositoryId, fullName: row.fullName }))
  const shown = shownRepositories(look, known)
  const names = shortNames(shown ?? [])
  const choose = (repositories: Look['repositories']) => onChange({ repositories })
  return (
    <div ref={root} className="code-look" data-look-in={look.repositories ? 'chosen' : 'all'} onKeyDown={(event) => {
      if (event.key === 'Escape' && isOpen) {
        event.stopPropagation()
        close()
      }
    }}>
      <div className="code-look-where" role="group" aria-labelledby={`${id}-in`}>
        <span id={`${id}-in`} className="text-label-sm text-secondary">{t('cloud.cowork.code.looksIn')}</span>
        {shown ? shown.map((one) => {
          const name = names.get(one.fullName)!
          // The only one there is cannot be left out
          const isOnly = !look.repositories && shown.length === 1
          return (
            <span key={one.id} className="code-chip" data-looks-in={one.fullName} title={one.fullName}>
              <span {...nameProps(name, 60)} />
              {!isOnly && <button type="button" disabled={isBusy} aria-label={t('cloud.cowork.code.remove', { name: apart(one.fullName) })} onClick={() => {
                choose(withoutRepository(shown, one.id))
                add.current?.focus()
              }}><X aria-hidden="true" /></button>}
            </span>
          )
        }) : <span className="code-chip" data-looks-in="">{t('cloud.cowork.code.all')}</span>}
        <button ref={add} type="button" className="code-add" disabled={isBusy} aria-expanded={isOpen} aria-haspopup="dialog" title={t('cloud.cowork.code.choose')} onClick={() => setIsOpen(!isOpen)}>
          <Plus aria-hidden="true" />{t('cloud.cowork.code.add')}
        </button>
      </div>
      <fieldset className="code-depth" disabled={isBusy}>
        <legend className="sr-only">{t('cloud.cowork.code.depth')}</legend>
        {COWORK_CODE_DEPTHS.map((depth) => (
          <label key={depth} title={t(depth === 'quick' ? 'cloud.cowork.code.quickDoes' : 'cloud.cowork.code.thoroughDoes')}>
            <input type="radio" name={`${id}-depth`} value={depth} checked={look.depth === depth} onChange={() => onChange({ depth })} aria-describedby={`${id}-${depth}`} />
            <span>{t(depth === 'quick' ? 'cloud.cowork.code.quick' : 'cloud.cowork.code.thorough')}</span>
            <span id={`${id}-${depth}`} className="sr-only">{t(depth === 'quick' ? 'cloud.cowork.code.quickDoes' : 'cloud.cowork.code.thoroughDoes')}</span>
          </label>
        ))}
      </fieldset>
      {isOpen && <Picker orgId={orgId} chosen={look.repositories} onChange={choose} onClose={close} />}
    </div>
  )
}

function Picker({ orgId, chosen, onChange, onClose }: { orgId: string; chosen: Look['repositories']; onChange(chosen: Look['repositories']): void; onClose(): void }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const query = useSettled(text.trim().slice(0, 100), 300)
  const [{ items, status, error, hasMore, loadingMore }, list] = usePagedList<HostedCodeIndex, Page>(`look-in:${orgId}:${query}`, (cursor) => read(orgId, PAGE, query, cursor), { keyOf })
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => { search.current?.focus() }, [])
  const now = serverNow()
  const ids = new Set(chosen?.map((one) => one.id))
  const isFull = ids.size >= COWORK_CODE_REPOSITORIES
  const toggle = ({ repositoryId: id, fullName }: Pick<HostedCodeIndex, 'repositoryId' | 'fullName'>) =>
    onChange(ids.has(id) ? withoutRepository(chosen!, id) : [...(chosen ?? []), { id, fullName }])
  // What is chosen stays in sight, also when it is on a later page, not in the index any more, or not what is searched for
  const away = (chosen ?? []).filter((one) => !items.some((row) => row.repositoryId === one.id))
  const problem = error ? agentsProblem(error) : null
  const row = (id: string, fullName: string, line: string) => (
    <label key={id} className="code-choice" data-look-choice={fullName}>
      <input type="checkbox" checked={ids.has(id)} disabled={isFull && !ids.has(id)} onChange={() => toggle({ repositoryId: id, fullName })} />
      <span><b {...nameProps(fullName, 300)} /><small>{line}</small></span>
    </label>
  )
  return (
    <section role="dialog" aria-label={t('cloud.cowork.code.choose')} className="code-picker code-look-picker" data-look-picker={status}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-label font-medium">{t('cloud.cowork.code.choose')}</h3>
        <button type="button" className="direct-action" aria-label={t('common.close')} onClick={onClose}><X aria-hidden="true" /></button>
      </div>
      <div className="code-search">
        <Search aria-hidden="true" className="size-4" />
        <input ref={search} type="search" value={text} maxLength={100} autoComplete="off" spellCheck={false} aria-label={t('cloud.start.code.search')} placeholder={t('cloud.start.code.search')} onChange={(event) => setText(event.target.value)} />
      </div>
      {problem && !problem.silent && <div className="grid justify-items-start gap-2">
        <Notice>{t(problem.key, problem.values)}</Notice>
        <SecondaryButton onClick={() => void list.load()}>{t('common.retry')}</SecondaryButton>
      </div>}
      <div className="code-list" aria-busy={status === 'loading'}>
        {query === '' && <label className="code-choice" data-look-choice="">
          <input type="checkbox" checked={!chosen} onChange={() => onChange(null)} />
          <span><b>{t('cloud.cowork.code.all')}</b><small>{t('cloud.cowork.code.allDoes')}</small></span>
        </label>}
        {away.map((one) => row(one.id, one.fullName, t('cloud.cowork.code.chosenBefore')))}
        {items.map((one) => row(one.repositoryId, one.fullName, one.index ? t('cloud.cowork.code.indexed', { commit: one.index.commit.slice(0, 7), when: formatRelative(one.index.builtAt, now) }) : (markOf(one, t)?.text ?? '')))}
        {hasMore && <SecondaryButton disabled={loadingMore} onClick={() => void list.loadMore()}>{t('web.settings.table.loadMore')}</SecondaryButton>}
      </div>
      <div className="flex items-center justify-between gap-3">
        <p role="status" className="text-label-sm text-secondary">
          {status === 'loading' ? t('cloud.start.code.loading')
            : query !== '' && items.length === 0 ? t('cloud.start.code.found', { count: 0 })
            : isFull ? t('cloud.cowork.code.most', { number: formatNumber(COWORK_CODE_REPOSITORIES) })
            : chosen ? t('cloud.cowork.code.chosen', { count: ids.size, number: formatNumber(ids.size) }) : ''}
        </p>
        <button type="button" className="rounded-lg bg-accent-solid px-4 py-2 text-label-sm text-on-accent" onClick={onClose}>{t('common.done')}</button>
      </div>
    </section>
  )
}
