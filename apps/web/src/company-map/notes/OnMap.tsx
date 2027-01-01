/**
 * What became of a note or a term in the company map (CMP-6), beside the note and the term themselves. One whose entry counts shows the text of the entry, and this says where it is changed.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { OnCompanyMap } from '@nexgile/platform-client'
import { LINK } from '../../cloud/looks'
import { ShellLink } from '../../shell/ShellLink'
import { entryPath } from '../paths'

/** `word/active-customer` */
const keyIn = (entry: string): { kind: string; id: string } => { const at = entry.indexOf('/'); return { kind: entry.slice(0, at), id: entry.slice(at + 1) } }

/** The link to an entry of the map, by its name. */
export function EntryLink({ orgSlug, entry, children }: { orgSlug: string; entry: string; children: ReactNode }) {
  return <ShellLink href={entryPath(orgSlug, keyIn(entry))} dir="auto" className={`${LINK} wrap-anywhere`} data-open-entry={entry}>{children}</ShellLink>
}

export function OnMap({ map: { state, entry, title, text, responsible }, orgSlug }: { map: OnCompanyMap; orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <p className="text-label-sm text-secondary wrap-anywhere" data-on-map={state}>
      {t(`companyMap.onMap.${state}`)}{state === 'differs' && text !== null && <> <q dir="auto" className="text-foreground">{text}</q></>}
      {state === 'taken_over' && responsible !== null && <> {t('companyMap.onMap.responsible', { name: responsible })}</>}
      {' '}<EntryLink orgSlug={orgSlug} entry={entry}>{title ?? t('companyMap.onMap.open')}</EntryLink>
    </p>
  )
}

/** In the form, where its text would be changed. */
export function InMapNotice({ map: { entry, title }, orgSlug, id }: { map: OnCompanyMap; orgSlug: string; id?: string }) {
  const { t } = useTranslation()
  return <p id={id} className="text-label-sm text-secondary wrap-anywhere" data-in-map="">{t('companyMap.onMap.changeThere')} <EntryLink orgSlug={orgSlug} entry={entry}>{title ?? t('companyMap.onMap.open')}</EntryLink></p>
}
