/**
 * BIG-1: **Show what can go**: the features or the designs of a project that may not be needed any more, each with the reason, the
 * clearest first. Nothing is done here: a person opens each one, and joins, retires or deletes it on its page.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MAY_GO_REASONS, type MayGo, type MayGoList, type MayGoReason, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { designDocPath, featurePath } from '../paths'
import { specsProblem } from '../specs-errors'
import { nameProps } from '../../shell/display'
import type { RoomOf } from './RoomNotice'

const REASON_KEYS: Readonly<Record<MayGoReason, string>> = {
  empty: 'specs.room.mayGo.reason.empty',
  feature_gone: 'specs.room.mayGo.reason.featureGone',
  code_gone: 'specs.room.mayGo.reason.codeGone',
  same_title: 'specs.room.mayGo.reason.sameTitle',
  quiet: 'specs.room.mayGo.reason.quiet',
}

export interface MayGoDialogProps {
  of: RoomOf
  orgId: string
  orgSlug: string
  project: Pick<SpecProjectDetail, 'id' | 'key'>
  client: SpecsClient
  onClose(): void
}

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; list: MayGoList }

export function MayGoDialog({ of, orgId, orgSlug, project, client, onClose }: MayGoDialogProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ status: 'loading' })
  const read = useCallback(async () => {
    try {
      const list = await client.call('specs.room.mayGo', { params: { orgId, projectId: project.id }, query: { kind: of === 'features' ? 'feature' : 'system_design' } })
      setState({ status: 'ready', list })
    } catch (error) {
      setState({ status: 'error', error })
    }
  }, [client, orgId, project.id, of])
  useEffect(() => void read(), [read])
  const pathOf = (name: string) => (of === 'features' ? featurePath : designDocPath)(orgSlug, project.key, name)
  return (
    <SettingsDialog
      name="may-go"
      title={t('specs.room.mayGo.title')}
      wide="lg"
      scrollBody
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} data-may-go-close="">{t('specs.project.copy.close')}</SecondaryButton>}
    >
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.room.mayGo.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void read()} />}
      {state.status === 'ready' && <MayGoRows of={of} list={state.list} pathOf={pathOf} />}
    </SettingsDialog>
  )
}

/** What was found, apart from the request (unit tests render it with `react-dom/server`). */
export function MayGoRows({ of, list, pathOf }: { of: RoomOf; list: MayGoList; pathOf(name: string): string }) {
  const { t } = useTranslation()
  if (list.items.length === 0) return <p className="text-label-sm" data-may-go="0">{t(of === 'features' ? 'specs.room.mayGo.none.features' : 'specs.room.mayGo.none.designs')}</p>
  const groups = MAY_GO_REASONS.map((reason) => ({ reason, items: list.items.filter((i) => i.reason === reason) })).filter((g) => g.items.length > 0)
  return (
    <div className="flex min-w-0 flex-col gap-4 text-label-sm" data-may-go={list.count}>
      <p>{t(of === 'features' ? 'specs.room.mayGo.text.features' : 'specs.room.mayGo.text.designs')}</p>
      {list.count > list.items.length && <p className="text-foreground/70" data-may-go-first="">{t('specs.room.mayGo.first', { shown: formatNumber(list.items.length), all: formatNumber(list.count) })}</p>}
      {groups.map(({ reason, items }) => (
        <section key={reason} aria-label={t(REASON_KEYS[reason])} className="flex min-w-0 flex-col gap-1" data-may-go-reason={reason}>
          <h3 className="font-semibold">{t(REASON_KEYS[reason])} <span className="font-normal text-foreground/70">({formatNumber(items.length)})</span></h3>
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {items.map((item) => <Row key={item.id} item={item} pathOf={pathOf} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}

const LINK = 'font-medium underline-offset-2 hover:text-accent hover:underline wrap-anywhere'

function Row({ item, pathOf }: { item: MayGo; pathOf(name: string): string }) {
  const { t } = useTranslation()
  return (
    <li className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-2 py-1.5 pointer-coarse:py-3" data-may-go-row={item.name}>
      <span className="min-w-0">
        <ShellLink href={pathOf(item.name)} className={LINK}><span {...nameProps(item.title, 200)} /></ShellLink>
        {item.other && (
          <span className="text-foreground/70">
            {' '}{t('specs.room.mayGo.like')}{' '}
            <ShellLink href={pathOf(item.other.name)} className={LINK} data-may-go-other=""><span dir="auto">{item.other.name}</span></ShellLink>
          </span>
        )}
      </span>
      <span className="text-foreground/70">{t('specs.room.mayGo.changed', { date: formatDate(item.updatedAt) })}</span>
    </li>
  )
}
