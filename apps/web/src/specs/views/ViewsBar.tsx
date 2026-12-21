/**
 * The views bar (SPC-11 step 2): the built-in views, the person's own views and the project's shared views (with their
 * owner, "Former member" once they left), and **Save view**, **Save changes** and **Delete view**. Sharing needs the
 * right to edit work items; a person without it sees why the box is off. An outdated view says so with **Fix view**.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { VIEW_LIMITS, type SavedView } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { SpecsProblem } from '../specs-errors'
import { viewGroups } from './model/saved-views'

export interface ViewsBarProps {
  builtIns: ReadonlyArray<{ id: string; label: string }>
  /** null while they load. */
  views: readonly SavedView[] | null
  /** The open view's id (a built-in's name or a saved view's id). */
  openId: string
  /** The open saved view, if one is open. */
  open: SavedView | null
  changed: boolean
  outdated: boolean
  /** Project views may be shared ("My work"'s may not); `canShare`: the person may share. */
  shareable: boolean
  canShare: boolean
  busy: boolean
  problem: SpecsProblem | null
  onOpen(id: string): void
  onSaveAs(name: string, shared: boolean): Promise<boolean>
  onSaveChanges(): void
  onDelete(): Promise<boolean>
  onFix(): void
}

export function ViewsBar(props: ViewsBarProps) {
  const { t } = useTranslation()
  const id = useId()
  const [dialog, setDialog] = useState<'save' | 'delete' | null>(null)
  const [name, setName] = useState('')
  const [shared, setShared] = useState(false)
  const groups = viewGroups(props.views ?? [])
  const owner = (v: SavedView) => (v.ownerFormer || !v.ownerName ? t('specs.workItems.formerMember') : v.ownerName)
  const known = props.builtIns.some((b) => b.id === props.openId) || (props.views ?? []).some((v) => v.id === props.openId)
  return (
    <div className="flex min-w-0 max-w-full flex-col gap-2" data-views-bar="">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-view`} className="text-label-sm font-medium">{t('specs.views.view')}</label>
        <select id={`${id}-view`} className="h-9 min-w-0 max-w-full rounded-md border border-border bg-background px-2.5 text-label-sm" value={known ? props.openId : ''} onChange={(e) => props.onOpen(e.target.value)} data-view-select="">
          {!known && <option value="">{t('specs.views.custom')}</option>}
          <optgroup label={t('specs.views.builtIn')}>
            {props.builtIns.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </optgroup>
          {groups.personal.length > 0 && (
            <optgroup label={t('specs.views.yourViews')}>
              {groups.personal.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </optgroup>
          )}
          {groups.shared.length > 0 && (
            <optgroup label={t('specs.views.sharedViews')}>
              {groups.shared.map((v) => <option key={v.id} value={v.id}>{t('specs.views.sharedBy', { name: v.name, owner: owner(v) })}</option>)}
            </optgroup>
          )}
        </select>
        <SecondaryButton className="h-9 !px-2.5 text-label-sm" onClick={() => { setName(''); setShared(false); setDialog('save') }} disabled={props.busy} data-view-save-as="">{t('specs.views.saveAs')}</SecondaryButton>
        {props.open?.canEdit && props.changed && <PrimaryButton className="h-9 !px-2.5 text-label-sm" onClick={props.onSaveChanges} disabled={props.busy} data-view-save="">{t('specs.views.saveChanges')}</PrimaryButton>}
        {props.open?.canEdit && <DangerButton className="h-9 !px-2.5 text-label-sm" onClick={() => setDialog('delete')} disabled={props.busy} data-view-delete="">{t('specs.views.delete')}</DangerButton>}
      </div>
      {props.outdated && (
        <div className="flex flex-wrap items-center gap-2" data-view-outdated="">
          <Notice tone="info">{t('specs.views.errors.viewOutdated')}</Notice>
          {props.open?.canEdit && <SecondaryButton onClick={props.onFix} disabled={props.busy} data-view-fix="">{t('specs.views.fixView')}</SecondaryButton>}
        </div>
      )}
      {props.problem && !dialog && <Notice>{t(props.problem.key, props.problem.values)}</Notice>}
      {dialog === 'save' && (
        <SettingsDialog
          title={t('specs.views.saveTitle')}
          name="save-view"
          busy={props.busy}
          onClose={() => setDialog(null)}
          onSubmit={() => {
            if (!name.trim()) return
            void props.onSaveAs(name.trim(), shared).then((ok) => ok && setDialog(null))
          }}
          actions={
            <>
              <SecondaryButton onClick={() => setDialog(null)} disabled={props.busy}>{t('specs.views.cancel')}</SecondaryButton>
              <PrimaryButton type="submit" disabled={props.busy || !name.trim()} data-view-save-submit="">{t('specs.views.save')}</PrimaryButton>
            </>
          }
        >
          <TextField id={`${id}-name`} label={t('specs.views.name')} value={name} maxLength={VIEW_LIMITS.nameChars} onChange={(e) => setName(e.target.value)} required autoFocus data-view-name="" />
          {props.shareable && (
            <div className="flex flex-col gap-1">
              <label className="flex items-center gap-2 text-label-sm">
                <input type="checkbox" className="size-4" checked={shared} disabled={!props.canShare} onChange={(e) => setShared(e.target.checked)} aria-describedby={`${id}-share-hint`} data-view-shared="" />
                {t('specs.views.share')}
              </label>
              <p id={`${id}-share-hint`} className="text-label-sm text-foreground/70">{props.canShare ? t('specs.views.shareHint') : t('specs.views.shareNotAllowed')}</p>
            </div>
          )}
          {props.problem && <Notice>{t(props.problem.key, props.problem.values)}</Notice>}
        </SettingsDialog>
      )}
      {dialog === 'delete' && props.open && (
        <SettingsDialog
          title={t('specs.views.deleteTitle', { name: props.open.name })}
          description={props.open.shared ? t('specs.views.deleteShared') : t('specs.views.deletePersonal')}
          name="delete-view"
          busy={props.busy}
          onClose={() => setDialog(null)}
          onSubmit={() => void props.onDelete().then((ok) => ok && setDialog(null))}
          actions={
            <>
              <SecondaryButton onClick={() => setDialog(null)} disabled={props.busy}>{t('specs.views.cancel')}</SecondaryButton>
              <DangerButton type="submit" disabled={props.busy} data-view-delete-confirm="">{t('specs.views.delete')}</DangerButton>
            </>
          }
        />
      )}
    </div>
  )
}
