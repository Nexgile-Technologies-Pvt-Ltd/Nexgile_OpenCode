/**
 * What the newest version of a table would change in a project, before anybody takes it there (FLW-4): the difference, the steps that use it,
 * the tests that would not pass any more, what the check would find, and what becomes of the project's own changes.
 */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioDecisionTableEffect, StudioDecisionTableInfo, StudioSaved } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { Problem, Reading } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { Differences } from './Differences'
import { libraryProblem, ruleOf } from './library-words'
import { Refused } from './parts'
import { Rows } from './Rows'
import { useTakeInto } from './use-project-library'

/** Lines of one kind that the dialog shows. The rest is counted. */
const MOST = 8
const counted = (count: number) => ({ count, number: formatNumber(count) })

function Lines({ name, title, lines, more = 0 }: { name: string; title: string; lines: readonly string[]; more?: number }) {
  const { t } = useTranslation()
  const hidden = Math.max(0, lines.length - MOST) + more
  return (
    <div className="flex min-w-0 flex-col gap-1" data-effect={name}>
      <p className="text-label-sm font-medium">{title}</p>
      {lines.length > 0 && (
        <ul role="list" className="ms-4 list-disc text-label-sm">
          {lines.slice(0, MOST).map((line, index) => <li key={index} dir="auto" className="wrap-anywhere">{line}</li>)}
          {hidden > 0 && <li>{t('studio.asFile.more', counted(hidden))}</li>}
        </ul>
      )}
    </div>
  )
}

function Effect({ of }: { of: StudioDecisionTableEffect }) {
  const { t } = useTranslation()
  const { uses, tests, findings, more } = of
  const place = ({ title, step }: StudioDecisionTableEffect['uses'][number]) => (step === null ? written(title) : t('studio.tableLibrary.effect.step', { step: written(step), workflow: written(title) }))
  return (
    <>
      <Lines name="uses" title={uses.length > 0 ? t('studio.tableLibrary.effect.uses', counted(uses.length)) : t('studio.tableLibrary.effect.noUses')} lines={uses.map(place)} />
      {tests.count > 0 && (
        tests.failed > 0
          ? <Lines name="tests" title={t('studio.tableLibrary.effect.testsFail', { ...counted(tests.failed), all: formatNumber(tests.count) })} lines={tests.fail.map(({ title }) => written(title))} more={tests.failed - tests.fail.length} />
          : <Lines name="tests" title={t('studio.tableLibrary.effect.testsPass', counted(tests.count))} lines={[]} />
      )}
      {findings.length > 0 && <Lines name="findings" title={t('studio.tableLibrary.effect.findings', counted(findings.length + more))} lines={findings.map(({ file, message }) => t('studio.tableLibrary.effect.finding', { file: written(file), message: written(message) }))} more={more} />}
    </>
  )
}

export interface TakeDialogProps {
  client: StudioClient
  project: { id: string; title: string }
  table: Pick<StudioDecisionTableInfo, 'id' | 'title'>
  mayTake: boolean
  onClose(): void
  onTaken(saved: StudioSaved, version: number): void
}

export function TakeDialog({ client, project, table, mayTake, onClose, onTaken }: TakeDialogProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const params = { orgId, projectId: project.id }
  const { value: effect, error, reading, again } = useRead(useCallback((signal: AbortSignal) => client.call('studio.decisionTables.effect', { params: { orgId, projectId: project.id, tableId: table.id } }, { signal }), [client, orgId, project.id, table.id]))
  /** What holds where both changed the same place. Nothing is chosen for the person. */
  const [holds, setHolds] = useState<'keep' | 'replace' | null>(null)
  const [isMissing, setMissing] = useState(false)
  const { busy, error: refused, take } = useTakeInto(client, params, onTaken)
  const asks = effect?.own === 'conflict'
  const send = () => {
    if (!effect) return
    setMissing(asks && holds === null)
    if (asks && holds === null) return
    take({ id: table.id, title: table.title, version: effect.version }, asks ? holds! : effect.own === 'other' ? 'replace' : 'ask', again)
  }
  const version = formatNumber(effect?.version ?? 0)
  const isSame = effect?.before != null && JSON.stringify(effect.before) === JSON.stringify(effect.after)
  return (
    <SettingsDialog
      name="take-table" title={effect ? t(mayTake ? 'studio.tableLibrary.take.title' : 'studio.tableLibrary.take.titleToRead', { name: written(table.title), version }) : written(table.title)} wide="lg" scrollBody busy={busy} onClose={onClose} onSubmit={send}
      description={<p>{t('studio.tableLibrary.take.into', { project: written(project.title) })}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t(mayTake ? 'common.cancel' : 'common.close')}</SecondaryButton>
          {mayTake && <PrimaryButton type="submit" disabled={busy || !effect || isSame} data-take-version={effect?.version}>{t(busy ? 'studio.tableLibrary.take.taking' : effect ? 'studio.tableLibrary.take.button' : 'studio.tableLibrary.take.buttonWaits', { version })}</PrimaryButton>}
        </>
      }
    >
      {!effect && error === null && <Reading text={t('studio.tableLibrary.effect.reading')} />}
      {error !== null && (libraryProblem(t, error).isRefusal ? <Refused error={error} /> : <Problem error={error} reading={reading} onRetry={again} />)}
      {effect && (
        <div className="flex min-w-0 flex-col gap-4" data-table-effect={effect.own}>
          {effect.own === 'other' && <p className="text-label-sm" data-effect-own="other">{t('studio.tableLibrary.effect.other')}</p>}
          {effect.before ? <Differences before={ruleOf(effect.before)} after={ruleOf(effect.after)} /> : <Rows rule={ruleOf(effect.after)} />}
          {effect.own === 'joined' && <p className="text-label-sm" data-effect-own="joined">{t('studio.tableLibrary.effect.joined')}</p>}
          {asks && (
            <fieldset className="flex min-w-0 flex-col gap-1.5" disabled={busy} aria-describedby={isMissing ? `${id}-missing` : undefined} data-effect-own="conflict">
              <legend className="mb-1 text-label-sm font-medium">{t('studio.tableLibrary.effect.conflict')}</legend>
              {(['keep', 'replace'] as const).map((one) => (
                <label key={one} className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm">
                  <input type="radio" name={`${id}-holds`} value={one} checked={holds === one} onChange={() => { setHolds(one); setMissing(false) }} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-effect-holds={one} />{t(one === 'keep' ? 'studio.tableLibrary.effect.keep' : 'studio.tableLibrary.effect.replace')}
                </label>
              ))}
              {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive" data-effect-missing="">{t('studio.tableLibrary.effect.choose')}</p>}
            </fieldset>
          )}
          <Effect of={effect} />
          {effect.approveAgain && !isSame && <p className="text-label-sm text-secondary" data-effect-approve="">{t(effect.before ? 'studio.tableLibrary.effect.approveAgain' : 'studio.tableLibrary.effect.approve')}</p>}
        </div>
      )}
      <Refused error={refused} />
    </SettingsDialog>
  )
}
