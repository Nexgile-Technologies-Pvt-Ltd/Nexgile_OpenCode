/** Why there is no example, and what somebody can do about it. An administrator opens an agent or a workflow for programs here, with a reason in the record. */
import type { CodeCannot } from '@nexgile/agent-spec/program-code'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { AskThem, type ReadyProps, toPage } from './parts.tsx'

export function Cannot({ area, found, why, refresh, at, go }: ReadyProps & { why: CodeCannot }) {
  const { t } = useTexts()
  const page = why === 'no_host' ? toPage(area, 'programs', 'webhooks.allow_host') : why === 'a2a_off' || why === 'files_off' ? toPage(area, 'new-parts', 'new_parts.list') : null
  const needsAdministrator = why === 'no_host' || why === 'a2a_off' || why === 'files_off' || why === 'not_open'
  return (
    <div className="space-y-3">
      <Notice title={t(`readyCode.cannot.${why}`)}>
        <p>
          {t(`readyCode.cannot.${why}.then`)}
          {needsAdministrator && !found.may.makeKey && <AskThem names={found.administrators} />}
        </p>
      </Notice>
      {page && <Link to={page} className="inline-block text-label font-semibold underline underline-offset-2">{t(why === 'no_host' ? 'programs.title' : 'newParts.title')}</Link>}
      {(why === 'no_start_for_programs' || why === 'needs_person') && <Button onClick={() => go({ way: 'a2a' })}>{t('readyCode.way.a2a')}</Button>}
      {why === 'not_open' && found.may.makeKey && <OpenIt area={area.id} found={found} refresh={refresh} at={at} />}
    </div>
  )
}

/** Both switches in one step, when the area itself has nothing open yet. Whoever comes from outside still needs a key that is on its list. */
function OpenIt({ area, found, refresh, at }: { area: string } & Pick<ReadyProps, 'found' | 'refresh' | 'at'>) {
  const { t } = useTexts()
  const { client } = useConsole()
  const { kind, package: pkg, name, a2a } = found
  const send = async (reason: string): Promise<void> => {
    if (!a2a.isAreaOpen) await client('asked.switch', { params: { area }, body: { on: true, seen: a2a.areaVersion, reason } })
    await client('asked.change', { params: { area }, body: { kind, package: pkg, name, on: true, callers: a2a.callers, seen: a2a.version, reason } })
  }
  const title = visible(found.title)
  return (
    <ReasonDialog
      label={t('readyCode.open')} look="main" title={t('readyCode.open.title', { title })} confirm={t('readyCode.open.now')} reasonLabel={t('readyCode.open.reason')}
      send={send} failed={(failure) => <Refused failure={failure} />} refresh={() => void refresh()} at={at} hasArrived={() => a2a.isOpen} said={() => t('readyCode.open.done', { title })} onDone={() => void refresh()} goesAway
    >
      <p className="text-label">{t('readyCode.open.more')}</p>
      {!a2a.isAreaOpen && <p className="text-label font-medium">{t('readyCode.open.area')}</p>}
    </ReasonDialog>
  )
}
function Refused({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'readyCode.open.unsure')}</Notice>
  return error.reason === 'changed_meanwhile' ? <Notice kind="bad">{t('readyCode.open.changed')}</Notice> : <ErrorWords error={error} />
}
