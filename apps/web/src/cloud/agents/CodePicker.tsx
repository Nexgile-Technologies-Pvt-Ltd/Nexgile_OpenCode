/**
 * "Where is the code?" (docs/cloud/home.md): the repositories of every Git account the organisation connected, and code that
 * was uploaded, in one list, the ones the person worked in last first. The last choice is to go on without code.
 */
import { useEffect, useId, useMemo, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleSlash, FileArchive, GitBranch, Search } from 'lucide-react'
import { formatNumber, formatRelative } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { hostNameKey } from '../../shell/git-host-name'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { useDrawnEachMinute } from '../../shell/use-now'
import { gitSettingsPath } from './agents-model'
import { useNoneWords } from '../repository-rights/my-rights'
import { RightsNote } from '../repository-rights/RightsNote'
import { choicesOf, RepositorySearch, type ChatRepository } from './repository-search'
import { useWorkspaceUploads } from './UploadedCodeChoice'
import { useWorkspaces } from './workspaces-store'
import { holdsWords } from '../../shell/find-words'
import './chat-parts.css'

/** Where a repository is, as a line of its own. */
const placeKey = (provider: ChatRepository['provider']): string =>
  provider === 'generic' ? 'cloud.start.code.gitServer' : provider === 'import' ? 'cloud.start.code.uploaded' : hostNameKey(provider)

const NONE: readonly string[] = []

export function CodePicker({ orgId, orgSlug, userId, value, onChange, mayConnect, without, leftOut = NONE, takesOnly = false }: {
  orgId: string
  orgSlug: string
  userId: string
  value: ChatRepository | null
  onChange(repository: ChatRepository | null): void
  /** Whether this person may connect a Git account. */
  mayConnect: boolean
  /** The words of the last choice, where it is another than to go on without code. */
  without?: { name: string; does: string }
  /** Repositories, by id, that are no choice here. */
  leftOut?: readonly string[]
  /** The person said that there is code, and nothing yet of which: where there is only one, that is chosen. */
  takesOnly?: boolean
}) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const id = useId()
  const search = useMemo(() => new RepositorySearch(platform, orgId), [orgId])
  const { status, query, answered, items, problem, total } = useSyncExternalStore(search.subscribe, search.getSnapshot, search.getSnapshot)
  const workspaces = useWorkspaces(orgId).items
  const uploads = useWorkspaceUploads(platform, orgId, true)
  const uploaded = useMemo<ChatRepository[]>(() => {
    return (uploads.items ?? []).filter(one => !leftOut.includes(one.repositoryId) && holdsWords(query, one.name, one.fullName)).map(one => ({ id: one.repositoryId, fullName: one.fullName, provider: 'import' }))
  }, [uploads.items, query, leftOut])
  const choices = useMemo(() => choicesOf(items, workspaces, userId).filter(one => !leftOut.includes(one.id)), [items, workspaces, userId, leftOut])
  const none = status === 'ready' && answered === '' && query === '' && choices.length === 0 && uploaded.length === 0
  const found = choices.length + uploaded.length
  // The one that is chosen stays in sight, also when a search does not name it
  const away = value !== null && !choices.some(one => one.id === value.id) && !uploaded.some(one => one.id === value.id) ? value : null

  useEffect(() => {
    if (value && status === 'ready' && choices.find(one => one.id === value.id)?.isSignInOver) onChange(null)
  }, [value, status, choices, onChange])

  const all = status === 'ready' && answered === '' && query === '' && uploads.items !== null ? [...choices, ...uploaded] : []
  const only = takesOnly && value === null && all.length === 1 && total !== null && total <= 1 && !choices[0]?.isSignInOver ? all[0]! : null
  const [onlyId, onlyName, onlyProvider] = [only?.id, only?.fullName, only?.provider]
  useEffect(() => {
    if (onlyId && onlyName && onlyProvider) onChange({ id: onlyId, fullName: onlyName, provider: onlyProvider })
  }, [onlyId, onlyName, onlyProvider, onChange])

  const forThem = useNoneWords(orgId)
  const row = (repository: ChatRepository, name: string, line: string, { isOff = false, Icon = GitBranch } = {}) => (
    <label key={repository.id} className="code-choice" data-code-choice={repository.fullName}>
      <input type="radio" name={id} checked={value?.id === repository.id} disabled={isOff} onChange={() => onChange({ id: repository.id, fullName: repository.fullName, provider: repository.provider })} />
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <span>
        <b {...nameProps(name, 100)} />
        <small>{line}</small>
      </span>
    </label>
  )
  return (
    <fieldset className="code-picker" data-code-picker={status}>
      <legend>{t('cloud.start.code.title')}</legend>
      {none ? (
        <p className="chat-note">
          {forThem ? t(forThem.sentence) : mayConnect ? t('cloud.start.code.none') : t('cloud.start.code.noneAsk')}
          {mayConnect && !forThem && <> <ShellLink href={gitSettingsPath(orgSlug)} className="font-medium underline">{t('cloud.start.code.connect')}</ShellLink></>}
        </p>
      ) : (
        <div className="code-search">
          <Search aria-hidden="true" className="size-4" />
          <input
            type="search" value={query} maxLength={100} autoComplete="off" spellCheck={false}
            aria-label={t('cloud.start.code.search')}
            placeholder={total !== null && total > 1 ? t('cloud.start.code.searchCount', { count: total, shown: formatNumber(total) }) : t('cloud.start.code.search')}
            onChange={event => search.search(event.target.value)}
            onKeyDown={(event) => {
              // Enter must not start the chat from here
              if (event.key === 'Enter') event.preventDefault()
            }}
          />
        </div>
      )}
      {problem && !problem.silent && (
        <div className="grid justify-items-start gap-2">
          <Notice>{t(problem.key, problem.values)}</Notice>
          <SecondaryButton onClick={() => void search.read()}>{t('common.retry')}</SecondaryButton>
        </div>
      )}
      <RightsNote orgId={orgId} onLooked={() => void search.read()} />
      <div className="code-list" aria-busy={status === 'loading'}>
        {away && row(away, away.fullName, t(placeKey(away.provider)))}
        {choices.map(one => row(one, one.name, one.isSignInOver
          ? t('cloud.start.code.signInOver', { host: t(hostNameKey(one.provider)) })
          : one.usedAt ? t('cloud.start.code.used', { host: t(placeKey(one.provider)), when: formatRelative(one.usedAt) }) : t(placeKey(one.provider)), { isOff: one.isSignInOver }))}
        {uploaded.map(one => row(one, one.fullName, t(placeKey(one.provider)), { Icon: FileArchive }))}
      </div>
      <label className="code-choice" data-code-choice="">
        <input type="radio" name={id} checked={value === null} onChange={() => onChange(null)} />
        <CircleSlash aria-hidden="true" className="size-4 shrink-0" />
        <span>
          <b>{without?.name ?? t('cloud.start.code.without')}</b>
          <small>{without?.does ?? t('cloud.start.code.withoutDoes')}</small>
        </span>
      </label>
      <p role="status" className={status === 'ready' && query.trim() !== '' && found === 0 ? 'chat-note' : 'sr-only'}>
        {status === 'loading' ? t('cloud.start.code.loading') : query.trim() === '' ? '' : t('cloud.start.code.found', { count: found })}
      </p>
    </fieldset>
  )
}
