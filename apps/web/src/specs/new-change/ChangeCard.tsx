/**
 * HLP-2: the one card with which the agent answers a new change: the page it would make, with its name, place, kind and template, and
 * why; or the page that is about it already. Nothing is made before the person presses. What they change is said in the same sentence.
 */
import { useId, useRef, useState } from 'react'
import { FilePlus2, FileText, Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AGENT_CHAT_LIMITS, SPEC_STARTER_TEMPLATES, type SpecStarterTemplate } from '@nexgile/platform-client'
import { CHANGE_KINDS, type ChangeKind } from '@nexgile/spec-model/new-change'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { PieceButton, usePiecePresses } from '../components/piece-actions'
import { SPECS_FIELD, SPECS_LABEL } from '../components/specs-styles'
import { SPEC_NAME_MAX } from '../new-spec-form'
import { agreedOf, cardSentence, isFeaturePage, isThere, samePath, standsUnderFeature, valuesOf, type AgreedChange, type CardValues, type ChangeProposal } from './change-card'

const KIND: Record<ChangeKind, string> = { feature: 'specs.newChange.kind.feature', small: 'specs.newChange.kind.small', bug: 'specs.newChange.kind.bug' }
export const TEMPLATE_NAME: Record<SpecStarterTemplate, string> = { data_migration: 'specs.migration.template.dataMigration', ai_feature: 'specs.ai.template.name' }

export interface ChangeCardProps {
  card: ChangeProposal
  /** The folders of the specification, each with the names from the top. */
  folders: readonly (readonly string[])[]
  /** The person began in this folder, which goes before the agent's choice. */
  startsIn?: readonly string[] | null
  /** The templates that are switched on. */
  templates: readonly SpecStarterTemplate[]
  /** Something else is on its way. */
  isLocked: boolean
  onAgree(change: AgreedChange | undefined): Promise<unknown>
}

export function ChangeCard({ card, folders, startsIn = null, templates, isLocked, onAgree }: ChangeCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const presses = usePiecePresses()
  const [values, setValues] = useState<CardValues>(() => valuesOf(card, startsIn))
  const [isOpen, setIsOpen] = useState(false)
  const name = useRef<HTMLInputElement>(null)
  const there = isThere(card)
  const isPage = isFeaturePage(card)
  const set = (change: Partial<CardValues>) => setValues((now) => ({ ...now, ...change }))
  const isNamed = /[\p{L}\p{N}]/u.test(values.title)
  // the agent may name a folder that is not there yet: it is made with the page
  const choices = [...folders, ...[card.folder ?? [], values.folder].filter((one, index, all) => one.length > 0 && !folders.some((folder) => samePath(folder, one)) && all.findIndex((other) => samePath(other, one)) === index)]
  const chosen = choices.findIndex((folder) => samePath(folder, values.folder))
  const offered = SPEC_STARTER_TEMPLATES.filter((one) => templates.includes(one) || values.template === one)
  const Icon = there ? FileText : FilePlus2
  return (
    <section aria-labelledby={`${id}-says`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-accent/30 bg-accent-tint p-4 text-start text-foreground" data-change-card={there ? 'existing' : 'new'}>
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-accent" />
        <div className="flex min-w-0 flex-col gap-1">
          <p id={`${id}-says`} className="text-label-lg font-semibold wrap-anywhere" data-change-says="">{cardSentence(card, t, values)}</p>
          <p className="text-label-sm wrap-anywhere text-secondary" data-change-why="">{card.change.why.slice(0, AGENT_CHAT_LIMITS.changeWhyChars)}</p>
          {!there && card.feature && <p className="text-label-sm wrap-anywhere text-secondary" data-change-feature={card.feature.id}>{t('specs.agent.chat.proposal.changesFeature', { feature: card.feature.title })}</p>}
          {!there && !isPage && values.kind !== 'bug' && values.template && <p className="text-label-sm text-secondary" data-change-template={values.template}>{t('specs.newChange.card.template', { template: t(TEMPLATE_NAME[values.template]) })}</p>}
        </div>
      </div>
      {isOpen && (
        <div className="grid min-w-0 gap-3 border-t border-accent/20 pt-3 sm:grid-cols-2" data-change-fields="">
          <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
            <label htmlFor={`${id}-name`} className={SPECS_LABEL}>{t('specs.project.newSpec.name')}</label>
            <input
              ref={name} id={`${id}-name`} value={values.title} maxLength={SPEC_NAME_MAX} autoComplete="off" dir="auto" className={SPECS_FIELD}
              aria-invalid={!isNamed || undefined} aria-describedby={isNamed ? undefined : `${id}-unnamed`} onChange={(event) => set({ title: event.target.value })}
            />
            {!isNamed && <p id={`${id}-unnamed`} className="text-label-sm text-destructive">{t('specs.project.newSpec.nameRequired')}</p>}
          </div>
          {!isPage && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-kind`} className={SPECS_LABEL}>{t('specs.newChange.card.kind')}</label>
              <select id={`${id}-kind`} value={values.kind} className={SPECS_FIELD} onChange={(event) => set({ kind: event.target.value as ChangeKind })}>
                {CHANGE_KINDS.map((kind) => <option key={kind} value={kind}>{t(KIND[kind])}</option>)}
              </select>
            </div>
          )}
          {choices.length > 0 && !standsUnderFeature(card) && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-folder`} className={SPECS_LABEL}>{t('specs.contents.newSpec.folder')}</label>
              <select id={`${id}-folder`} value={chosen} className={SPECS_FIELD} onChange={(event) => set({ folder: choices[Number(event.target.value)] ?? [] })}>
                <option value={-1}>{t('specs.contents.newSpec.none')}</option>
                {choices.map((folder, index) => <option key={folder.join('\n')} value={index}>{folder.join(' / ')}</option>)}
              </select>
            </div>
          )}
          {offered.length > 0 && !isPage && values.kind !== 'bug' && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-template`} className={SPECS_LABEL}>{t('specs.migration.template.label')}</label>
              <select id={`${id}-template`} value={values.template ?? ''} className={SPECS_FIELD} onChange={(event) => set({ template: (event.target.value || null) as SpecStarterTemplate | null })}>
                <option value="">{t('specs.migration.template.usual')}</option>
                {offered.map((one) => <option key={one} value={one}>{t(TEMPLATE_NAME[one])}</option>)}
              </select>
            </div>
          )}
        </div>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <PieceButton
          main size="usual" presses={presses} isLocked={isLocked || (!there && !isNamed)}
          action={{ label: t(there ? 'specs.newChange.card.agreeThere' : 'specs.newChange.card.agree'), onPress: () => onAgree(there ? undefined : agreedOf(card, values)) }}
        />
        {!there && !isOpen && (
          <button
            type="button" disabled={isLocked || presses.waiting !== null} aria-expanded={false} data-change-edit=""
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2.5 text-label font-medium text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 pointer-coarse:min-h-11 max-sm:min-h-11"
            onClick={() => {
              setIsOpen(true)
              focusSoon(() => name.current)
            }}
          >
            <Pencil aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.newChange.card.change')}
          </button>
        )}
      </div>
    </section>
  )
}
