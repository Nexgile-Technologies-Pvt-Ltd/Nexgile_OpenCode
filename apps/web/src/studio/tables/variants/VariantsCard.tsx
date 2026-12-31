/** The variants of a decision table in a list (STP-2): the basis first, and of each variant how much is different in it. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, TriangleAlert } from 'lucide-react'
import type { TableDraft } from '@nexgile/agent-spec/tables'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../../shell/ShellLink'
import { FOCUS } from '../../changes/parts'
import { FIELD } from '../../tests/parts'
import type { Part } from './edits'
import { countWords, isFound } from './words'

/** From so many on, somebody looks for one by its name. */
const MOST_AT_ONCE = 12

/** What the list says about one part beside its name. */
export interface PartNews {
  /** Cells and names that keep the table from being saved. */
  wrong: number
  /** What the check found in it as a whole table. */
  things: number
  /** Own values under which the basis has changed. */
  held: number
}

export interface VariantsCardProps {
  draft: TableDraft
  part: Part
  newsOf(part: Part): PartNews
  hrefOf(part: Part): string
  mayEdit: boolean
  onChoice(): void
  onCompare(): void
}

export function VariantsCard({ draft, part, newsOf, hrefOf, mayEdit, onChoice, onCompare }: VariantsCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState('')
  const { of = [], whenNone = 'basis' } = draft.variants ?? {}
  const found = of.filter((one) => isFound(one, words))
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-variants={of.length}>
      <h3 id={`${id}-title`} tabIndex={-1} className="text-label font-semibold outline-none">{t('studio.tables.variants.title')}</h3>
      {of.length > MOST_AT_ONCE && (
        <input type="search" dir="auto" autoComplete="off" aria-label={t('studio.tables.variants.find')} placeholder={t('studio.tables.variants.find')} value={words} onChange={({ target }) => setWords(target.value)} className={`${FIELD} h-9 w-full`} data-find-variant="" />
      )}
      <ul role="list" className="-mx-2 flex max-h-[26rem] min-w-0 flex-col gap-0.5 overflow-y-auto p-0.5">
        {words.trim() === '' && <Entry href={hrefOf(null)} isShown={part === null} title={t('studio.tables.variants.basis')} says={t('studio.tables.rows', { count: draft.rows.length })} news={newsOf(null)} name="basis" />}
        {found.map((one) => <Entry key={one.id} href={hrefOf(one.id)} isShown={part === one.id} title={one.title.trim() || one.id} says={countWords(t, one)} news={newsOf(one.id)} name={one.id} />)}
      </ul>
      <p role="status" className="text-secondary empty:hidden">{found.length === 0 ? t('studio.tables.variants.noneFound') : ''}</p>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-secondary" data-when-none={whenNone}>
        {t(whenNone === 'refuse' ? 'studio.tables.variants.refuses' : 'studio.tables.variants.basisHolds')}
        {mayEdit && <button type="button" onClick={onChoice} aria-label={t('studio.tables.variants.choice.title')} className={`rounded-sm font-medium text-accent underline-offset-2 hover:underline ${FOCUS}`} data-change-when-none="">{t('studio.tables.variants.change')}</button>}
      </p>
      <SecondaryButton onClick={onCompare} className="self-start" data-compare-variants="">{t('studio.tables.variants.compare.open')}</SecondaryButton>
    </section>
  )
}

function Entry({ href, isShown, title, says, news, name }: { href: string; isShown: boolean; title: string; says: string; news: PartNews; name: string }) {
  const { t } = useTranslation()
  const { wrong, things, held } = news
  return (
    <li>
      <ShellLink href={href} aria-current={isShown ? 'true' : undefined} className={`flex min-h-9 min-w-0 flex-wrap items-center gap-x-3 rounded-lg px-2 py-1.5 ${FOCUS} ${isShown ? 'bg-accent-tint' : 'hover:bg-fill-hover'}`} data-variant={name}>
        <span dir="auto" className="min-w-0 flex-1 basis-24 font-semibold wrap-anywhere">{title}</span>
        <span className="ms-auto text-end text-secondary">{says}</span>
        {(wrong > 0 || things > 0 || held > 0) && (
          <span className="flex w-full flex-wrap gap-x-3 gap-y-0.5">
            {wrong > 0 && <span className="inline-flex items-center gap-1 text-destructive" data-variant-wrong={wrong}><TriangleAlert aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.tables.variants.wrong', { count: wrong })}</span>}
            {wrong === 0 && things > 0 && <span className="inline-flex items-center gap-1 text-foreground" data-variant-things={things}><TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-info" />{t('studio.tables.wrong', { count: things })}</span>}
            {held > 0 && <span className="inline-flex items-center gap-1 text-foreground" data-variant-held={held}><Eye aria-hidden="true" className="size-3.5 shrink-0 text-info" />{t('studio.tables.variants.toLook', { count: held })}</span>}
          </span>
        )}
      </ShellLink>
    </li>
  )
}
