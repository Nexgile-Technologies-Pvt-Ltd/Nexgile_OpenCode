/** The tables of the library that a project could take and does not have yet (FLW-4). One is chosen, looked at, and taken. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROJECT_LIMITS, type StudioDecisionTableInfo } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { LINK, SaidHere } from '../changes/parts'
import { useFirstNew } from '../first-new'
import type { StudioClient } from '../home-store'
import { FIELD } from '../release/parts'
import { finds, ownerWords } from './library-words'
import { TakeDialog } from './TakeDialog'

const LINES = 50
const FEW = 8
const counted = (count: number) => ({ count, number: formatNumber(count) })

export interface ChooseDialogProps {
  client: StudioClient
  project: { id: string; title: string }
  others: readonly StudioDecisionTableInfo[]
  onClose(): void
  onTaken(table: StudioDecisionTableInfo, version: number): void
}

export function ChooseDialog({ client, project, others, onClose, onTaken }: ChooseDialogProps) {
  const { t } = useTranslation()
  const [words, setWords] = useState('')
  const [chosen, setChosen] = useState<StudioDecisionTableInfo | null>(null)
  const [most, setMost] = useMoreLines(LINES)
  const [list, goOn] = useFirstNew<HTMLUListElement>()
  if (chosen) return <TakeDialog client={client} project={project} table={chosen} mayTake onClose={() => setChosen(null)} onTaken={(version) => onTaken(chosen, version)} />
  const found = words.trim() === '' ? others : others.filter((table) => finds(words, table))
  const hidden = found.length - most
  return (
    <SettingsDialog name="choose-table" title={t('studio.tableLibrary.choose.title')} description={<p>{t('studio.tableLibrary.choose.about')}</p>} wide="lg" scrollBody onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>}>
      {others.length > FEW && <input type="search" dir="auto" aria-label={t('studio.tableLibrary.find')} placeholder={t('studio.tableLibrary.find')} maxLength={STUDIO_PROJECT_LIMITS.title} value={words} onChange={({ target }) => { setWords(target.value); setMost(LINES) }} className={`${FIELD} h-9 w-full text-label-sm max-sm:h-11`} data-find-table="" />}
      <SaidHere>{words.trim() !== '' && <p className="text-label-sm text-secondary" data-tables-found={found.length}>{t('studio.tableLibrary.list.found', { count: found.length, number: formatNumber(found.length), all: formatNumber(others.length) })}</p>}</SaidHere>
      <ul ref={list} role="list" className="flex min-w-0 flex-col divide-y divide-border" data-choose-tables={found.length}>
        {found.slice(0, most).map((table) => (
          <li key={table.id} className="relative flex min-w-0 flex-col gap-0.5 px-2 py-3 hover:bg-sunken focus-within:bg-accent-tint" data-choose-table={table.name}>
            <button type="button" onClick={() => setChosen(table)} dir="auto" className="text-start text-label font-semibold text-accent outline-none wrap-anywhere after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset">{written(table.title)}</button>
            {table.about !== '' && <span dir="auto" className="line-clamp-2 text-label-sm wrap-anywhere">{written(table.about)}</span>}
            <span className="text-label-sm text-secondary wrap-anywhere">{t('studio.tableLibrary.choose.row', { ...counted(table.rows), version: formatNumber(table.version!), owner: ownerWords(t, table) })}</span>
          </li>
        ))}
      </ul>
      {hidden > 0 && <button type="button" onClick={goOn(() => setMost(most + LINES))} className={`${LINK} min-h-8 self-start px-2`} data-choose-more="">{t('studio.tableLibrary.list.more', counted(Math.min(hidden, LINES)))}</button>}
    </SettingsDialog>
  )
}
