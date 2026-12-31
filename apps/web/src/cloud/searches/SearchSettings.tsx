/** When a repository is searched by itself, how much a search may cost, and what the agents should know (SCN-2). */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_SEARCH_LIMITS as L, type CodeSearchKind, type CodeSearchSettings, type RepositoryCodeSearches } from '@nexgile/platform-client'
import { browserTimeZone, timeZones, zoneName } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useUnsentFields } from '../../studio/unsent'
import { Labelled, saidOf } from '../Labelled'
import { FIELD, LINK } from '../looks'
import { MoneyField } from '../MoneyField'
import { shortName } from '../repositories'
import { SwitchLine } from '../SwitchLine'
import { useStep } from '../use-step'
import { Refused } from './parts'
import { searchRefusal } from './problems'
import { limitIn, limitWrong } from './StartDialog'
import type { OneKind, SearchesClient } from './use-searches'
import { isAlwaysAll, KIND_KEYS } from './words'

const NOTES_FILE = 'SECURITY-REVIEW.md'
/** What helps the agents of each kind, and an example of it. */
const NOTES_KEYS: Readonly<Record<CodeSearchKind, { hint: string; example: string }>> = {
  weaknesses: { hint: 'web.searches.settings.notesHint', example: 'web.searches.settings.notesExample' },
  slow_places: { hint: 'web.searches.settings.notesHintSlow', example: 'web.searches.settings.notesExampleSlow' },
  unused_code: { hint: 'web.searches.settings.notesHintUnused', example: 'web.searches.settings.notesExampleUnused' },
  missing_tests: { hint: 'web.searches.settings.notesHintTests', example: 'web.searches.settings.notesExampleTests' },
  barriers: { hint: 'web.searches.settings.notesHintBarriers', example: 'web.searches.settings.notesExampleBarriers' },
}
type Typed = Partial<Pick<CodeSearchSettings, 'atNight' | 'eachMonth' | 'beforeVersion' | 'versionBranches' | 'timeZone'> & { limit: string; nightLimit: string }>

/** Nobody said whose night it is before the first settings: it is that of the person who writes them. */
export const zoneOf = (settings: Pick<CodeSearchSettings, 'version' | 'timeZone'>): string => (settings.version === 0 ? (browserTimeZone() ?? settings.timeZone) : settings.timeZone)
export const bodyOf = ({ atNight, eachMonth, beforeVersion, versionBranches, limitUsd, nightLimitUsd, notes, version, ...rest }: CodeSearchSettings) =>
  ({ atNight, eachMonth, beforeVersion, versionBranches, limitUsd, nightLimitUsd, notes, version, timeZone: zoneOf({ version, ...rest }) })

export function SearchSettings({ client, orgId, repository, kind, onClose, onSaved, onOld }: {
  client: SearchesClient
  orgId: string
  repository: RepositoryCodeSearches['repository']
  kind: OneKind
  onClose(): void
  onSaved(settings: CodeSearchSettings): void
  onOld(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const kept = kind.settings
  // it looks at all of the default branch each time
  const isAll = isAlwaysAll(kind.search)
  const [typed, setTyped] = useState<Typed>({})
  const { first, fields, type, forget } = useUnsentFields(`searches.notes.${repository.id}.${kind.search}`, { notes: kept.notes })
  const [seen, setSeen] = useState(kept.notes)
  const areNotesTyped = fields.notes !== first.notes
  const notes = areNotesTyped ? fields.notes : kept.notes
  // somebody else wrote there too: nobody's words go away without being seen
  const isOverwritten = areNotesTyped && kept.notes !== seen && kept.notes !== notes
  const [isPressed, setPressed] = useState(false)
  const { busy, error, run } = useStep()
  const now = { ...bodyOf(kept), limit: String(kept.limitUsd), nightLimit: String(kept.nightLimitUsd), ...typed }
  const change = (next: Typed) => setTyped((last) => ({ ...last, ...next }))
  const zones = useMemo(() => timeZones(now.timeZone), [now.timeZone])
  const [limitUsd, nightLimitUsd] = [limitIn(now.limit), limitIn(now.nightLimit)]
  const branches = now.versionBranches.split(',').map((one) => one.trim()).filter(Boolean)
  const isBranchWrong = now.beforeVersion && (branches.length === 0 || branches.some((one) => /\s/.test(one)))
  const refusal = error === null ? null : searchRefusal(error)
  const branchProblem = (isPressed && isBranchWrong) || refusal?.key === 'web.searches.refused.versionBranches' ? t('web.searches.refused.versionBranches') : null
  const wrong = (usd: number | null) => (isPressed && usd === null ? limitWrong(t) : null)
  const isPlanned = now.atNight || now.eachMonth
  const save = () => {
    setPressed(true)
    if (limitUsd === null || nightLimitUsd === null || isBranchWrong) return
    const { atNight, eachMonth, beforeVersion, timeZone } = now
    run(async () => {
      try {
        const next = await client.call('codeSearches.settings', {
          params: { orgId, repositoryId: repository.id, search: kind.search },
          body: { atNight, eachMonth, beforeVersion, versionBranches: branches.join(', ') || kept.versionBranches, timeZone, limitUsd, nightLimitUsd, notes: notes.trim(), version: kept.version },
        })
        forget()
        onSaved(next)
      } catch (error) {
        // what somebody else said meanwhile is read, and what was typed here stays
        if (searchRefusal(error).isOld) onOld()
        throw error
      }
    })
  }
  return (
    <SettingsDialog
      name="search-settings" wide="lg" scrollBody busy={busy} title={t('web.searches.settings.title', { search: t(KIND_KEYS[kind.search].inRepository, { repository: shortName(repository.fullName) }) })} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t('web.searches.settings.save')}</PrimaryButton></>}
    >
      <SwitchLine name="night" label={t(isAll ? 'web.searches.settings.nightAll' : 'web.searches.settings.night')} hint={t(isAll ? 'web.searches.settings.nightAllHint' : 'web.searches.settings.nightHint')} checked={now.atNight} disabled={busy} onChange={(atNight) => change({ atNight })} />
      <SwitchLine name="month" label={t(isAll ? 'web.searches.settings.monthAll' : 'web.searches.settings.month')} hint={t('web.searches.settings.monthHint')} checked={now.eachMonth} disabled={busy} onChange={(eachMonth) => change({ eachMonth })} />
      {!isAll && <SwitchLine name="version" label={t('web.searches.settings.version')} hint={t('web.searches.settings.versionHint')} checked={now.beforeVersion} disabled={busy} onChange={(beforeVersion) => change({ beforeVersion })} />}
      {(isPlanned || now.beforeVersion) && (
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          {now.beforeVersion && (
            <Labelled id={`${id}-branches`} label={t('web.searches.settings.branches')} hint={t('web.searches.settings.branchesHint')} problem={branchProblem}>
              <input {...saidOf(`${id}-branches`, true, branchProblem)} type="text" dir="ltr" spellCheck={false} autoCapitalize="off" autoComplete="off" maxLength={L.branches} value={now.versionBranches} disabled={busy} onChange={({ target }) => change({ versionBranches: target.value })} className={`${FIELD} h-9 w-full`} data-version-branches="" />
            </Labelled>
          )}
          {isPlanned && (
            <Labelled id={`${id}-zone`} label={t('web.searches.settings.zone')} hint={t('web.searches.settings.zoneHint')}>
              <select id={`${id}-zone`} aria-describedby={`${id}-zone-hint`} value={now.timeZone} disabled={busy} onChange={({ target }) => change({ timeZone: target.value })} className={`${FIELD} h-9 w-full`} data-zone="">{zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}</select>
            </Labelled>
          )}
        </div>
      )}
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <MoneyField id={`${id}-limit`} label={t(isAll ? 'web.searches.settings.limitAll' : 'web.searches.settings.limit')} hint={t(isAll ? 'web.searches.settings.limitAllHint' : 'web.searches.settings.limitHint')} value={now.limit} disabled={busy} problem={wrong(limitUsd)} onChange={(limit) => change({ limit })} />
        <MoneyField id={`${id}-night`} label={t(isAll ? 'web.searches.settings.nightLimitAll' : 'web.searches.settings.nightLimit')} hint={t(isAll ? 'web.searches.settings.nightLimitAllHint' : 'web.searches.settings.nightLimitHint')} value={now.nightLimit} disabled={busy} problem={wrong(nightLimitUsd)} onChange={(nightLimit) => change({ nightLimit })} />
      </div>
      <Labelled id={`${id}-notes`} label={t('web.searches.settings.notes')} hint={t(NOTES_KEYS[kind.search].hint, { file: NOTES_FILE })} problem={refusal?.key === 'web.searches.refused.notes' ? t(refusal.key) : null}>
        <textarea id={`${id}-notes`} aria-describedby={`${id}-notes-hint`} rows={6} dir="auto" maxLength={L.notes} value={notes} readOnly={busy} placeholder={t(NOTES_KEYS[kind.search].example)} onChange={({ target }) => { if (!areNotesTyped) setSeen(kept.notes); type('notes', target.value) }} className={`${FIELD} w-full py-1.5`} data-notes="" />
      </Labelled>
      {isOverwritten && (
        <div role="alert" className="flex min-w-0 flex-col items-start gap-1 rounded-lg border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-notes-newer="">
          <p>{t('web.searches.settings.notesNewer')}</p>
          <p className="max-h-40 w-full overflow-y-auto whitespace-pre-wrap wrap-anywhere" dir="auto" tabIndex={0}>{kept.notes || t('web.searches.settings.notesEmpty')}</p>
          <button type="button" className={LINK} disabled={busy} onClick={() => type('notes', first.notes)} data-notes-take="">{t('web.searches.settings.notesTake')}</button>
        </div>
      )}
      {!branchProblem && refusal?.key !== 'web.searches.refused.notes' && <Refused error={error} />}
    </SettingsDialog>
  )
}
