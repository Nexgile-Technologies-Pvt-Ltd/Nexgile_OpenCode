/** What an operator does with a release: activate it, step back to it, retire it, delete it. Each asks once more, with a reason. */
import { useState } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import { API_ROUTES } from '../../api/routes.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { titleOf } from '../../new-parts/title.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog, type Failure } from '../../ui/ReasonDialog.tsx'
import { Tick } from '../../ui/Tick.tsx'
import { useSaw } from '../../ui/use-saw.ts'
import { ASKS_ONCE_MORE, refusalText } from '../changes.ts'
import { Comparison } from './Comparison.tsx'
import { StandsStill } from './StandsStill.tsx'

export type Release = Answer<'releases.list'>['releases'][number]
/** What a button needs to know of a release. */
export type Named = Pick<Release, 'id' | 'version'>

/** The Runtime refuses a longer one, see `LONGEST_REASON` of its `releases/releases.ts`. */
const LONGEST_REASON = 1_000

export const mayChangeReleases = (roles: readonly string[]): boolean => (API_ROUTES['releases.activate'].roles as readonly string[]).some((role) => roles.includes(role))

interface ButtonProps {
  area: string
  package: string
  release: Named
  /** When the page heard last what the release is. */
  at: number | null
  refresh(): void
}

/**
 * Shows what will be different, and activates the release. `active`: the one that this page shows as active, so nobody replaces one that they
 * have not seen. When the answer is lost, the page finds the release active, and the button goes away with its dialog. `isBack`: it was active before, and the button says that it is a step back.
 */
export function ActivateButton({ area, package: name, release, active, isBack, isMain, at, refresh }: ButtonProps & { active: (Named & { openRuns: number }) | null; isBack: boolean; isMain?: boolean }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [isConfirmed, setConfirmed] = useState(false)
  const called = `${visible(name)} ${release.version}`
  const label = t(isBack ? 'agents.release.back' : 'agents.release.activate', { release: release.version })
  /** With this one they compare it. Another one that is active meanwhile does not go without a word. */
  const { saw: compared, open, send } = useSaw(active)
  /** With the runs of now, as long as it is the same one. */
  const old = active?.id === compared?.id ? active : compared
  return (
    <ReasonDialog
      label={label}
      look={isMain ? 'main' : 'usual'}
      title={t(isBack ? 'agents.release.back.title' : 'agents.release.activate.title', { release: called })}
      confirm={t(isBack ? 'agents.release.back.now' : 'agents.release.activate.now')}
      leave={isBack ? t('agents.release.back.leave') : undefined}
      reasonLabel={t('agents.release.reason')}
      longest={LONGEST_REASON}
      onOpen={open}
      send={(reason) => send((seen) => client('releases.activate', { params: { area, release: release.id }, body: { reason, instead: seen?.id ?? null, ...(isConfirmed && { isConfirmed }) } }))}
      failed={(failure) => <NotDone failure={failure} confirmed={[isConfirmed, setConfirmed]} />}
      onClose={() => setConfirmed(false)}
      refresh={refresh}
      at={at}
      goesAway
      said={() => t('agents.release.activate.done', { release: called })}
      onDone={refresh}
    >
      <div role="region" aria-label={t('agents.changes')} tabIndex={0} className="max-h-[45vh] overflow-auto rounded-lg border bg-paper px-4 py-3">
        <Comparison area={area} release={release.id} from={compared?.id} />
      </div>
      <StandsStill area={area} release={release.id} by="activate" />
      <p className="text-label">{t('agents.release.activate.more')}</p>
      {old && old.openRuns > 0 && <p className="text-label">{t('agents.release.activate.open', { count: old.openRuns, version: old.version })}</p>}
    </ReasonDialog>
  )
}

export function RetireButton({ area, package: name, release, at, refresh, isActive, openRuns }: ButtonProps & { isActive: boolean; openRuns: number }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [isConfirmed, setConfirmed] = useState(false)
  return (
    <ReasonDialog
      label={t('agents.release.retire')}
      title={t('agents.release.retire.title', { release: `${visible(name)} ${release.version}` })}
      confirm={t('agents.release.retire.now')}
      reasonLabel={t('agents.release.reason')}
      longest={LONGEST_REASON}
      goesAway
      said={() => t('agents.release.retire.done', { release: `${visible(name)} ${release.version}` })}
      send={(reason) => client('releases.retire', { params: { area, release: release.id }, body: { reason, ...(isConfirmed && { isConfirmed }) } })}
      failed={(failure) => <NotDone failure={failure} confirmed={[isConfirmed, setConfirmed]} />}
      onClose={() => setConfirmed(false)}
      refresh={refresh}
      at={at}
      onDone={refresh}
    >
      <div className="space-y-1 text-label">
        <p>{t('agents.release.retire.more')}</p>
        {openRuns > 0 && <p>{t('agents.release.retire.open', { count: openRuns })}</p>}
        {isActive && <p className="font-medium">{t('agents.release.retire.active')}</p>}
      </div>
      {isActive && <StandsStill area={area} release={release.id} by="retire" />}
    </ReasonDialog>
  )
}

/** `onLeave`: it is on its way out, until the Runtime says no. Without an answer it is gone, or still there. */
export function DeleteButton({ area, package: name, release, at, refresh, onLeave, onDone }: ButtonProps & { onLeave(is: boolean): void; onDone(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const send = async (reason: string): Promise<void> => {
    onLeave(true)
    try {
      await client('releases.delete', { params: { area, release: release.id }, body: { reason } })
    } catch (error) {
      if (error instanceof ApiError) onLeave(false)
      throw error
    }
  }
  return (
    <ReasonDialog
      label={t('agents.release.delete')}
      confirmLook="danger"
      title={t('agents.release.delete.title', { release: `${visible(name)} ${release.version}` })}
      confirm={t('agents.release.delete.now')}
      reasonLabel={t('agents.release.reason')}
      longest={LONGEST_REASON}
      send={send}
      failed={(failure) => <NotDone failure={failure} />}
      refresh={refresh}
      at={at}
      said={() => t('agents.release.delete.done', { release: `${visible(name)} ${release.version}` })}
      onDone={onDone}
    >
      <p className="text-label">{t('agents.release.delete.more')}</p>
    </ReasonDialog>
  )
}

/** Why the Runtime said no: in the words of the Console, and with what is missing. `confirmed`: where a person can say that they want it all the same. */
export function NotDone({ failure: { error, isHeard }, confirmed }: { failure: Pick<Failure, 'error' | 'isHeard'>; confirmed?: [boolean, (isConfirmed: boolean) => void] }) {
  const texts = useTexts()
  if (!(error instanceof ApiError)) return <Notice kind="bad" title={texts.t(isHeard ? 'shell.notDone' : 'agents.release.unsure')} />
  const text = refusalText(texts, error.reason)
  if (text === null) return <ErrorWords error={error} />
  /** Of what is missing, its name says enough. A part of the Runtime has one in the language of the reader. */
  const missing = (name: string): string => (error.reason === 'missing_features' ? titleOf(texts, name) : visible(name))
  return (
    <Notice kind="bad" title={text}>
      {error.fields.length > 0 && (
        <ul className="ms-4 list-disc break-words">
          {error.fields.map(({ field, message }, index) => (
            // the name of a connection or of a file, or the reason of a test, which has a sentence of its own
            <li key={index}>{field.startsWith('tests.') ? visible(message) : error.reason?.startsWith('missing_') && error.reason !== 'missing_packages' ? missing(field) : `${visible(field)}: ${visible(message)}`}</li>
          ))}
        </ul>
      )}
      {confirmed && ASKS_ONCE_MORE.has(error.reason) && <Tick field="confirmed" label={texts.t('agents.release.anyway')} error={null} isOn={confirmed[0]} set={confirmed[1]} />}
    </Notice>
  )
}
