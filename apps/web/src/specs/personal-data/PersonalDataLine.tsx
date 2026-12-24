/**
 * DSI-6: what a knowledge file's row says about the personal data found in it, by what became of it: it waits for a
 * decision, it was stored before anyone looked, it was kept on purpose, its values were hidden, or it was refused.
 * Kinds and numbers only; the dialog (PersonalDataDialog.tsx) has the rest, for people who may change files.
 */
import { useTranslation } from 'react-i18next'
import { ShieldAlert, ShieldCheck } from 'lucide-react'
import type { KnowledgeFile, KnowledgePersonalDataState } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { isReadAgain } from '../knowledge/model'
import { foundWords } from './model'

const WORDS: Readonly<Record<KnowledgePersonalDataState, { manage: string; read: string }>> = {
  held: { manage: 'specs.personalData.file.held', read: 'specs.personalData.file.heldReader' },
  listed: { manage: 'specs.personalData.file.listed', read: 'specs.personalData.file.listedReader' },
  kept: { manage: 'specs.personalData.file.kept', read: 'specs.personalData.file.kept' },
  hidden: { manage: 'specs.personalData.file.hidden', read: 'specs.personalData.file.hidden' },
  refused: { manage: 'specs.personalData.file.refused', read: 'specs.personalData.file.refused' },
}

export interface PersonalDataLineProps {
  file: Pick<KnowledgeFile, 'name' | 'personalData'> & Partial<Pick<KnowledgeFile, 'source'>>
  canManage: boolean
  locale: string
  busy: boolean
  onDecide?(): void
}

export function PersonalDataLine({ file, canManage, locale, busy, onDecide }: PersonalDataLineProps) {
  const { t } = useTranslation()
  if (!file.personalData) return null
  const { state, found, kept, deleteAt } = file.personalData
  const open = state === 'held' || state === 'listed'
  const words = state === 'refused' && isReadAgain(file) ? 'specs.personalData.file.refusedAtSource' : state === 'hidden' && kept ? 'specs.personalData.file.partlyHidden' : WORDS[state][canManage ? 'manage' : 'read']
  const Icon = open || state === 'refused' ? ShieldAlert : ShieldCheck
  const Button = state === 'held' ? PrimaryButton : SecondaryButton
  return (
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2" data-personal-data-state={state}>
      <span className={`flex min-w-0 flex-1 basis-48 items-start gap-1.5 py-0.5 text-label-sm ${state === 'refused' ? 'text-destructive' : state === 'kept' || state === 'hidden' ? 'text-foreground/70' : ''}`}>
        <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${open ? 'text-info' : ''}`} />
        <span className="min-w-0 break-words" data-personal-data-words="">
          {t(words, { found: foundWords(t, found, locale), kept: foundWords(t, kept ?? [], locale), until: deleteAt ? formatDate(deleteAt, { locale }) : '' })}
        </span>
      </span>
      {open && canManage && onDecide && (
        <Button onClick={onDecide} disabled={busy} aria-haspopup="dialog" aria-label={t('specs.personalData.file.decideOf', { name: file.name })} data-personal-data-decide="">
          {t('specs.personalData.file.decide')}
        </Button>
      )}
    </div>
  )
}
