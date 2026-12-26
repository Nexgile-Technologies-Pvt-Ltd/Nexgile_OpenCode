/**
 * The body of the "Code index" dialog (SAG-07 step 5), without its calls: one line per repository in a polite live
 * region, so a screen reader hears a change ("Indexing…", then "Ready, …"), the note that the lines are the last status
 * a stopped or slow workspace reported, and **Rebuild index** per repository for those who may (`mayRebuild`) while
 * the workspace runs. Under a repository with an index: how many of its files are not in it, by reason (CIX-1), as the
 * runner counted them, and its submodules that are not read (RPO-11). One that is indexed in part lists the folders that come first (RPO-6). `CodeIndexDialog` reads the status and asks for rebuilds; this part is rendered on its own in
 * `code-index-lines.test.tsx`.
 *
 * Repository names are React text, never HTML; the runner's own error text is never shown (a fixed sentence per code).
 */
import { serverNow } from '../../server-clock'
import { LoadingStatus } from '../../shell/LoadingState'
import { formatNumber } from '../../format'
import { useTranslation } from 'react-i18next'
import type { CodeIndexAnswer, Workspace } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { PrimaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { AreaList } from '../../specs/code/IndexedPart'
import { AsTextFiles, LeftOutList } from '../../specs/code/LeftOutList'
import { Submodules } from '../../specs/code/Submodules'
import { canRebuildNow, codeIndexLine, type CodeIndexText } from './code-index-model'

export interface CodeIndexLinesProps {
  ws: Pick<Workspace, 'state'>
  /** The last answer of `workspaces.codeIndex.get`; null until the first one. */
  answer: CodeIndexAnswer | null
  /** The first read failed (the dialog shows the problem instead of "Reading…"). */
  failed: boolean
  /** The person may ask for a rebuild (`mayRebuild`). */
  manager: boolean
  /** The repository a rebuild is being asked for; every Rebuild button waits meanwhile. */
  rebuilding: string | null
  onRebuild(repositoryId: string, fullName: string): void
  /** For the relative times (tests pass a fixed one). */
  now?: number
}

export function CodeIndexLines({ ws, answer, failed, manager, rebuilding, onRebuild, now = serverNow() }: CodeIndexLinesProps) {
  const { t, i18n } = useTranslation()
  const lang = i18n.language || 'en'
  const say = (text: CodeIndexText) => {
    const values: Record<string, string | number> = { ...text.values }
    if (typeof values.reason === 'string') values.reason = t(values.reason)
    return t(text.key, values)
  }
  const format = {
    count: (n: number) => formatNumber(n, { locale: lang }),
    when: (iso: string) => relativeTime(iso, now, lang),
  }
  const running = canRebuildNow(ws)
  const repositories = answer?.repositories ?? []

  return (
    <div aria-live="polite" className="flex flex-col gap-3" data-code-index-status="">
      {!answer && !failed && <LoadingStatus>{t('specs.codeIndex.loading')}</LoadingStatus>}
      {answer?.cached && repositories.length > 0 && (
        <p className="text-label-sm text-foreground/70" data-code-index-cached="">{t(ws.state === 'running' ? 'specs.codeIndex.cachedSlow' : 'specs.codeIndex.cachedStopped')}</p>
      )}
      {answer && repositories.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.codeIndex.none')}</p>}
      {repositories.length > 0 && (
        <ul aria-label={t('specs.codeIndex.listLabel')} className="flex flex-col gap-3" data-code-index-list="">
          {repositories.map((repo) => {
            const line = codeIndexLine(repo, format)
            return (
              <li key={repo.repositoryId} className="flex flex-wrap items-start justify-between gap-2" data-code-index-repository={repo.fullName} data-code-index-state={line.state}>
                <div className="flex min-w-0 flex-col gap-0.5 text-label-sm">
                  <span className="break-all font-mono"><span {...nameProps(repo.fullName)} /></span>
                  <span data-code-index-line="">{say(line.main)}</span>
                  {line.notes.map((note) => <span key={note.key} id={`code-index-${repo.repositoryId}-${note.key}`} className="text-foreground/70" data-code-index-note="">{say(note)}</span>)}
                  {repo.truncated && repo.areas.length > 0 && <AreaList areas={repo.areas} labelledBy={`code-index-${repo.repositoryId}-specs.codeIndex.areas`} />}
                  {repo.leftOut && repo.leftOut.files > 0 && (
                    <div className="mt-1 flex min-w-0 flex-col gap-1" data-code-index-left-out={repo.leftOut.files}>
                      <p id={`code-index-left-out-${repo.repositoryId}`} className="text-foreground/70">
                        {t('specs.codeIndex.notIndexed', { count: repo.leftOut.files, files: format.count(repo.leftOut.files) })}
                      </p>
                      <LeftOutList groups={repo.leftOut.groups} labelledBy={`code-index-left-out-${repo.repositoryId}`} />
                    </div>
                  )}
                  {repo.leftOut && <AsTextFiles asText={repo.leftOut.asText} />}
                  {repo.submodules && <div className="mt-1"><Submodules submodules={repo.submodules} connect={null} /></div>}
                </div>
                {manager && running && (
                  <PrimaryButton
                    disabled={rebuilding !== null}
                    aria-label={t('specs.codeIndex.rebuildOf', { repository: repo.fullName })}
                    data-code-index-rebuild={repo.fullName}
                    onClick={() => onRebuild(repo.repositoryId, repo.fullName)}
                  >
                    {t('specs.codeIndex.rebuild')}
                  </PrimaryButton>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {manager && !running && repositories.length > 0 && <p className="text-label-sm text-foreground/70">{t('specs.codeIndex.startToRebuild')}</p>}
    </div>
  )
}
