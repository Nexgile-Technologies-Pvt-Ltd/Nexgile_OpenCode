/** What an operator does with a release: activate it, step back to it, retire it, delete it. Each asks once more, with a reason. */
import { ApiError, type Answer } from '../../api/client.ts'
import { API_ROUTES } from '../../api/routes.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog, type Failure } from '../../ui/ReasonDialog.tsx'
import { refusalText } from '../changes.ts'
import { Comparison } from './Comparison.tsx'

export type Release = Answer<'releases.list'>['releases'][number]
/** What a button needs to know of a release. */
export type Named = Pick<Release, 'id' | 'version'>

export const mayChangeReleases = (roles: readonly string[]): boolean => (API_ROUTES['releases.activate'].roles as readonly string[]).some((role) => roles.includes(role))

interface ButtonProps {
  area: string
  package: string
  release: Named
  onDone(): void
}

/**
 * Shows what will be different, and activates the release. `active`: the one that this page shows as active, so nobody replaces one that they
 * have not seen. When the answer is lost, the page finds the release active, and the button goes away with its dialog. `isBack`: it was active before, and the button says that it is a step back.
 */
export function ActivateButton({ area, package: name, release, active, isBack, isMain, onDone }: ButtonProps & { active: (Named & { openRuns: number }) | null; isBack: boolean; isMain?: boolean }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const called = `${visible(name)} ${release.version}`
  const label = t(isBack ? 'agents.release.back' : 'agents.release.activate', { release: release.version })
  const send = async (reason: string): Promise<void> => {
    try {
      await client('releases.activate', { params: { area, release: release.id }, body: { reason, instead: active?.id ?? null } })
    } catch (error) {
      // somebody else may have been faster, or the answer was lost
      onDone()
      throw error
    }
  }
  return (
    <ReasonDialog
      label={label}
      look={isMain ? 'main' : 'usual'}
      title={t(isBack ? 'agents.release.back.title' : 'agents.release.activate.title', { release: called })}
      confirm={t(isBack ? 'agents.release.back.now' : 'agents.release.activate.now')}
      reasonLabel={t('agents.release.reason')}
      send={send}
      failed={(failure) => <NotDone failure={failure} />}
      goesAway
      onDone={onDone}
    >
      <div role="region" aria-label={t('agents.changes')} tabIndex={0} className="max-h-[45vh] overflow-auto rounded-lg border bg-paper px-4 py-3">
        <Comparison area={area} release={release.id} from={active?.id} />
      </div>
      <p className="text-label">{t('agents.release.activate.more')}</p>
      {active && active.openRuns > 0 && <p className="text-label">{t('agents.release.activate.open', { count: active.openRuns, version: active.version })}</p>}
    </ReasonDialog>
  )
}

export function RetireButton({ area, package: name, release, onDone, isActive, openRuns }: ButtonProps & { isActive: boolean; openRuns: number }) {
  const { t } = useTexts()
  const { client } = useConsole()
  return (
    <ReasonDialog
      label={t('agents.release.retire')}
      title={t('agents.release.retire.title', { release: `${visible(name)} ${release.version}` })}
      confirm={t('agents.release.retire.now')}
      reasonLabel={t('agents.release.reason')}
      goesAway
      send={(reason) => client('releases.retire', { params: { area, release: release.id }, body: { reason } })}
      failed={(failure) => <NotDone failure={failure} />}
      onDone={onDone}
    >
      <div className="space-y-1 text-label">
        <p>{t('agents.release.retire.more')}</p>
        {openRuns > 0 && <p>{t('agents.release.retire.open', { count: openRuns })}</p>}
        {isActive && <p className="font-medium">{t('agents.release.retire.active')}</p>}
      </div>
    </ReasonDialog>
  )
}

export function DeleteButton({ area, package: name, release, onDone }: ButtonProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  return (
    <ReasonDialog
      label={t('agents.release.delete')}
      confirmLook="danger"
      title={t('agents.release.delete.title', { release: `${visible(name)} ${release.version}` })}
      confirm={t('agents.release.delete.now')}
      reasonLabel={t('agents.release.reason')}
      send={(reason) => client('releases.delete', { params: { area, release: release.id }, body: { reason } })}
      failed={(failure) => <NotDone failure={failure} />}
      onDone={onDone}
    >
      <p className="text-label">{t('agents.release.delete.more')}</p>
    </ReasonDialog>
  )
}

/** Why the Runtime said no: in the words of the Console, and with what is missing. */
export function NotDone({ failure: { error } }: { failure: Pick<Failure, 'error'> }) {
  const texts = useTexts()
  if (!(error instanceof ApiError)) return <Notice kind="bad" title={texts.t('agents.release.unsure')} />
  const text = refusalText(texts, error.reason)
  if (text === null) return <ErrorNotice error={error} />
  return (
    <Notice kind="bad" title={text}>
      {error.fields.length > 0 && (
        <ul className="ms-4 list-disc break-words">
          {error.fields.map(({ field, message }, index) => (
            // the name of a connection or of a file, or the reason of a test, which has a sentence of its own
            <li key={index}>{field.startsWith('tests.') ? visible(message) : error.reason?.startsWith('missing_') ? visible(field) : `${visible(field)}: ${visible(message)}`}</li>
          ))}
        </ul>
      )}
    </Notice>
  )
}
