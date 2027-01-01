/**
 * A project and the organisation's lists of controls (SCP-7): **Use a list of the organisation**, which gives the project
 * answers, requirements and proofs of its own for it, and **Stop using it**, which takes those away for good.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DemandList, OrgControlLists } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { demandsProblem } from '../demands/model'
import type { DemandsClient } from '../demands/parts'
import { useOneAction } from '../hooks/useOneAction'

interface DialogProps {
  client: DemandsClient
  orgId: string
  projectId: string
  onClose(): void
}

export function UseListDialog({ client, orgId, projectId, used, onClose, onUsed }: DialogProps & { used: ReadonlySet<string>; onUsed(list: DemandList): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const [lists, setLists] = useState<OrgControlLists | null>(null)
  const [failed, setFailed] = useState<unknown>(null)
  const [round, setRound] = useState(0)
  const [chosen, setChosen] = useState<string | null>(null)
  const { busy, problem, run } = useOneAction(demandsProblem)
  useEffect(() => {
    let live = true
    setFailed(null)
    client.call('specs.controlLists.list', { params: { orgId } }).then(
      (value) => live && setLists(value),
      (error: unknown) => live && setFailed(error),
    )
    return () => {
      live = false
    }
  }, [client, orgId, round])
  const free = lists?.items.filter((l) => !used.has(l.list.id)) ?? []
  // one list is the choice already
  const listId = chosen ?? (free.length === 1 ? free[0]!.list.id : null)
  return (
    <SettingsDialog
      name="use-control-list"
      title={t('specs.controls.use.title')}
      description={<p>{t('specs.controls.use.intro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => {
        if (listId === null) return void document.querySelector<HTMLElement>('[data-settings-dialog="use-control-list"] input[type="radio"]')?.focus()
        void run(async () => onUsed(await client.call('specs.controlLists.use', { params: { orgId, projectId }, body: { listId } })))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || listId === null} aria-disabled={busy || listId === null} data-control-list-use="">{t(busy ? 'specs.demands.saving' : 'specs.controls.use.confirm')}</PrimaryButton>
        </>
      }
    >
      {lists === null && failed === null && <SkeletonRows rows={2} label={t('specs.demands.loading')} />}
      {lists === null && failed !== null && <SpecsProblemNotice problem={demandsProblem(failed)} onRetry={() => setRound((n) => n + 1)} />}
      {lists !== null && free.length === 0 && <p className="text-label-sm" data-control-lists-none="">{t(lists.items.length === 0 ? 'specs.controls.use.none' : 'specs.controls.use.all')}</p>}
      {free.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1.5 text-label-sm font-medium">{t('specs.controls.org.lists')}</legend>
          {free.map(({ list }) => (
            <label key={list.id} className="flex min-w-0 items-start gap-2 text-label-sm">
              <input type="radio" name={id} className="mt-0.5 shrink-0" checked={listId === list.id} disabled={busy} onChange={() => setChosen(list.id)} data-control-list-choice={list.id} />
              <span className="min-w-0 wrap-anywhere"><span dir="auto">{list.name}</span> <span className="text-foreground/70">{t('specs.controls.org.controls', { count: list.counts.listed })}</span></span>
            </label>
          ))}
        </fieldset>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

export function LeaveListDialog({ client, orgId, projectId, list, onClose, onLeft }: DialogProps & { list: Pick<DemandList, 'id' | 'name'>; onLeft(): void }) {
  const { t } = useTranslation()
  const { busy, problem, run } = useOneAction(demandsProblem)
  return (
    <SettingsDialog
      name="leave-control-list"
      title={t('specs.controls.use.leaveTitle', { name: list.name })}
      description={<p>{t('specs.controls.use.leaveIntro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() =>
        void run(async () => {
          await unlessGone(client.call('specs.controlLists.leave', { params: { orgId, projectId, listId: list.id } }))
          onLeft()
        })
      }
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-control-list-leave-confirm="">{t(busy ? 'specs.demands.delete.busy' : 'specs.controls.use.leave')}</DangerButton>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
