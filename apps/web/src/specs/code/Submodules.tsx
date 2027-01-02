/**
 * RPO-11: the submodules of a repository: which of them are not read, each with its folder, its repository and the reason,
 * and how many are. The Design page's Code coverage panel and the workspaces' Code index dialog show the same list, so
 * that nobody takes a folder that is empty here for an empty part of the system. Whoever may connect repositories to the
 * project gets a link to that setting beside each one that only needs to be connected.
 *
 * Folder and repository names come from the repository: they are React text, never HTML, and never an address to open.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RepositorySubmodule } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useWhoCan } from '../components/only-read'
import { ShellLink } from '../components/parts'

/** Submodules shown before **Show more submodules**. */
export const SUBMODULE_ROWS = 6

type Unread = Exclude<RepositorySubmodule['state'], 'read'>

/** Why a submodule is not read, by its state. */
export const SUBMODULE_REASON_KEYS = {
  not_connected: 'specs.submodules.notConnected',
  other_host: 'specs.submodules.otherHost',
  refused: 'specs.submodules.refused',
  no_address: 'specs.submodules.noAddress',
  too_deep: 'specs.submodules.tooDeep',
  commit_missing: 'specs.submodules.commitMissing',
  unavailable: 'specs.submodules.unavailable',
} as const satisfies Record<Unread, string>

/** The repository of a submodule as it is named to people: with its host when that is another one. */
export const repositoryName = (s: Pick<RepositorySubmodule, 'repository' | 'host'>): string => (s.host ? `${s.host}/${s.repository ?? ''}` : (s.repository ?? ''))

/** `connect`: the address of the project's Repositories setting for whoever may change it, `ask` for everyone else on a project's page; null where there is no project. */
export function Submodules({ submodules, connect }: { submodules: readonly RepositorySubmodule[]; connect: { href: string } | 'ask' | null }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const [all, setAll] = useState(false)
  const unread = submodules.filter((s): s is RepositorySubmodule & { state: Unread } => s.state !== 'read')
  const read = submodules.length - unread.length
  const more = unread.length - SUBMODULE_ROWS
  if (submodules.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 text-label-sm" data-submodules={`${unread.length}/${submodules.length}`}>
      {unread.length > 0 && (
        <>
          <p id={id}>{t('specs.submodules.notRead', { count: unread.length, number: formatNumber(unread.length) })}</p>
          <ul aria-labelledby={id} className="flex w-full min-w-0 list-disc flex-col gap-1.5 pl-5">
            {(all ? unread : unread.slice(0, SUBMODULE_ROWS)).map(s => (
              <li key={s.path} className="min-w-0 break-words" data-submodule={s.path} data-submodule-state={s.state}>
                <span className="break-all font-mono">{s.path}</span>: {t(SUBMODULE_REASON_KEYS[s.state], { repository: repositoryName(s) })}
                {s.state === 'not_connected' && connect !== null && connect !== 'ask' && (
                  <>
                    {' '}
                    <ShellLink href={connect.href} aria-label={t('specs.submodules.connectOf', { repository: repositoryName(s) })} className="font-medium text-accent underline underline-offset-4">
                      {t('specs.submodules.connect')}
                    </ShellLink>
                  </>
                )}
              </li>
            ))}
          </ul>
          {more > 0 && (
            <button type="button" aria-expanded={all} className="text-accent underline underline-offset-2 hover:no-underline" onClick={() => setAll(v => !v)} data-submodules-more="">
              {all ? t('specs.submodules.less') : t('specs.submodules.more', { count: more, number: formatNumber(more) })}
            </button>
          )}
          {connect === 'ask' && unread.some(s => s.state === 'not_connected') && <p className="text-foreground/70">{who('specs.submodules.whoCan')}</p>}
        </>
      )}
      {read > 0 && <p className="text-foreground/70">{t('specs.submodules.read', { count: read, number: formatNumber(read) })}</p>}
    </div>
  )
}
