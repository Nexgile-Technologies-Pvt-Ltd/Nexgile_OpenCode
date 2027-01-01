/** A change goes into another branch of the project in place of this one (END-2, docs/agents/improve.md): because only those who may release it change this one, or to test it there first. */
import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioBranch } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { useName } from '../branches/use-name'
import { Problem } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { FIELD, Labelled } from '../judges/parts'
import { useStep } from '../release/parts'
import { useKept } from '../tests/use-kept'
import { newBranchName } from './improve'
import { Refused } from './parts'
import type { Into } from './use-change'
import { takeProblem } from './words'

interface TakeIntoProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  onClose(): void
  /** It throws when the service says no. */
  onTake(into: Into, name: string): Promise<void>
}

export function TakeInto(props: TakeIntoProps) {
  const { t } = useTranslation()
  const { client, params: { orgId, projectId }, onClose } = props
  const list = useKept(useCallback((signal: AbortSignal) => client.call('studio.branches.list', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId]))
  if (list.value) return <Choose {...props} branches={list.value.branches} onAgain={list.again} />
  return (
    <SettingsDialog name="take-into" wide busy={false} title={t('studio.improve.into.title')} onClose={onClose} onSubmit={() => undefined} actions={<SecondaryButton onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>}>
      {list.error === null ? <LoadingRows label={t('studio.branches.reading')} /> : <Problem error={list.error} onRetry={list.again} />}
    </SettingsDialog>
  )
}

const NEW = 'new'

function Choose({ params: { projectId }, branches, onClose, onTake, onAgain }: TakeIntoProps & { branches: readonly StudioBranch[]; onAgain(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const others = useMemo(() => branches.filter((branch) => branch.id !== projectId && branch.mayChange), [branches, projectId])
  const here = branches.find((branch) => branch.id === projectId)
  const [chosen, setChosen] = useState(NEW)
  // it can go while the dialog is open
  const there = others.find((branch) => branch.id === chosen) ?? null
  const { name, setName, asked, props } = useName(useState(() => newBranchName(branches))[0], branches)
  // with what somebody else has changed meanwhile, the next press can go through
  const { busy, error, run } = useStep(onAgain, takeProblem)
  const submit = () => {
    if (busy !== null) return
    const typed = there ? there.name : asked()
    if (typed === null) return
    void run('take', () => onTake(there ? { branchId: there.id, version: there.version } : { name: typed }, typed))
  }
  return (
    <SettingsDialog
      name="take-into" wide busy={busy !== null} title={t('studio.improve.into.title')} description={<p>{t('studio.improve.into.about', { branch: here?.name ?? '' })}</p>} onClose={onClose} onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy !== null}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy !== null} data-take-there="">{t(busy ? 'studio.improve.taking' : 'studio.improve.into.press')}</PrimaryButton>
        </>
      }
    >
      <Labelled id={`${id}-branch`} label={t('studio.improve.into.branch')}>
        <select id={`${id}-branch`} value={there ? there.id : NEW} disabled={busy !== null} onChange={(event) => setChosen(event.target.value)} className={`${FIELD} select-long-label h-9 w-full truncate`} data-into-branch="">
          <option value={NEW}>{t('studio.improve.into.new')}</option>
          {others.map((branch) => <option key={branch.id} value={branch.id}>{t('studio.improve.into.there', { name: branch.name, version: formatNumber(branch.version) })}</option>)}
        </select>
      </Labelled>
      {!there && <TextField id={`${id}-name`} label={t('studio.branches.name.label')} hint={t('studio.branches.name.hint')} disabled={busy !== null} {...props} value={name} onChange={(event) => setName(event.target.value)} data-into-name="" />}
      <Refused error={error} problemOf={takeProblem} />
    </SettingsDialog>
  )
}
