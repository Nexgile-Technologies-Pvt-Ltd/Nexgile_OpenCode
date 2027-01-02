/** One document: what an answer names as its source, its text, and the way to change or take it out. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Trash2 } from 'lucide-react'
import { classOfDocument, INFORMATION_CLASSES, type InformationClass, nameOfClass } from '@nexgile/agent-spec/classes'
import { partsOfDocument } from '@nexgile/agent-spec/documents'
import { DateSchema, filePath, PACKAGE_LIMITS, type PackageDocument } from '@nexgile/agent-spec/schema'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK, SCROLLS } from '../changes/parts'
import { ClassMark } from '../content-rules/ClassMark'
import { Choice } from '../content-rules/parts'
import { EditTools } from '../edit/EditNotes'
import type { Editing } from '../edit/use-editing'
import { CARD, PAGE_STACK, SECTION_TITLE } from '../layout'

/** So much is on the page at once. A document has up to 900,000 characters. */
const STEP = 50_000

/** `hasClasses`: the content rules can say something about classes of information here. */
export function DocumentPage({ document, hasClasses, editing, notes, factsHref, factsCount, listHref, codeHref, onGone }: { document: PackageDocument; hasClasses: boolean; editing: Editing | null; notes: ReactNode; factsHref: string; factsCount: number; listHref: string; codeHref(file: string): string; onGone(): void }) {
  const { t } = useTranslation()
  const { id, title, source, date, body } = document
  const file = filePath('documents', id)
  const [most, setMost] = useMoreLines(STEP)
  const { parts, notes: missing } = useMemo(() => partsOfDocument({ body }), [body])
  const counts = useMemo(() => (hasClasses || document.class !== undefined ? classOfDocument(document) : null), [document, hasClasses])
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const set = (field: 'title' | 'source' | 'date', value: string) => {
    const said = value.trim()
    if (said === (document[field] ?? '') || (field === 'title' && said === '')) return
    editing!.run({ do: 'setField', file, path: [field], ...(said !== '' && { value: said }) }, t('studio.documents.did.changed', { title: field === 'title' ? said : title }))
  }
  return (
    <div className={SCROLLS} data-keeps-place="page" data-open-document={id} data-ready="">
      <div className={PAGE_STACK}>
        <p><ShellLink href={listHref} className={`${LINK} inline-flex items-center gap-1.5 py-1`} data-documents-back=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('studio.documents.back')}</ShellLink></p>
        <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
          <h2 ref={heading} tabIndex={-1} dir="auto" className="min-w-0 flex-1 basis-72 text-title font-semibold outline-none wrap-anywhere">{title}</h2>
          {counts && <ClassMark of={counts} />}
          {editing && <EditTools editing={editing} />}
        </div>
        {notes}
        {editing && (
          <div className={CARD}>
            <Field key={`title-${title}`} id="document-title" label={t('studio.documents.add.name')} value={title} max={PACKAGE_LIMITS.title} locked={editing.isLocked} wrong={(text) => (text.trim() === '' ? t('studio.documents.one.noTitle') : null)} hint={t('studio.documents.add.nameHint')} onSet={(value) => set('title', value)} />
            <Field key={`source-${source}`} id="document-source" label={t('studio.documents.one.source')} value={source ?? ''} max={PACKAGE_LIMITS.value} locked={editing.isLocked} wrong={() => null} hint={t('studio.documents.one.sourceHint')} onSet={(value) => set('source', value)} />
            <Field key={`date-${date}`} id="document-date" type="date" label={t('studio.documents.one.date')} value={date ?? ''} max={10} locked={editing.isLocked} wrong={(text) => (text === '' || DateSchema.safeParse(text).success ? null : t('studio.documents.one.noDate'))} hint={t('studio.documents.one.dateHint')} onSet={(value) => set('date', value)} />
            {(hasClasses || document.class !== undefined) && (
              <div className="flex min-w-0 flex-col gap-1">
                <Choice<InformationClass | 'none'>
                  name="document-class" label={t('studio.documents.one.class')} value={document.class ?? 'none'} disabled={editing.isLocked} className="w-fit max-w-full"
                  options={[['none', t('studio.contentRules.classes.noClass')], ...INFORMATION_CLASSES.map((one) => [one, nameOfClass(one)] as const)]}
                  onChange={(one) => editing.run({ do: 'setField', file, path: ['class'], ...(one !== 'none' && { value: one }) }, t('studio.documents.did.changed', { title }))}
                />
                <p className="text-label-sm text-secondary">{t('studio.documents.one.classHint')}</p>
                {counts && counts !== document.class && <p className="text-label-sm font-medium" data-document-marked={counts}>{t('studio.documents.one.classMarked', { class: nameOfClass(counts) })}</p>}
              </div>
            )}
          </div>
        )}
        <section aria-labelledby="document-text" className={CARD}>
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
            <h3 id="document-text" className={`${SECTION_TITLE} flex-1 basis-24`}>{t('studio.documents.one.text')}</h3>
            <p className="text-label-sm text-secondary" data-document-parts={parts.length}>{t('studio.documents.one.parts', { count: parts.length, number: formatNumber(parts.length) })}</p>
            {(editing || factsCount > 0) && <ShellLink href={factsHref} className={LINK} data-document-facts="">{t('studio.facts.of', { count: factsCount, number: formatNumber(factsCount) })}</ShellLink>}
            <ShellLink href={codeHref(file)} className={LINK} data-document-code="">{t(editing ? 'studio.documents.one.edit' : 'studio.documents.one.code')}</ShellLink>
          </div>
          {parts.length === 0 && <p role="alert" className="text-label-sm text-destructive">{t('studio.documents.one.empty')}</p>}
          {missing.map((note) => <p key={note} className="text-label-sm text-secondary">{note}</p>)}
          <pre dir="auto" tabIndex={0} role="group" aria-labelledby="document-text" className={`max-h-[70dvh] min-w-0 overflow-auto rounded-md border border-border bg-sunken p-3 font-mono text-[0.8125rem] leading-6 whitespace-pre-wrap wrap-anywhere ${FOCUS}`} data-document-body="">{body.slice(0, most).toWellFormed()}</pre>
          {body.length > most && <SecondaryButton onClick={() => setMost(most + STEP)} className="w-fit" data-more-text="">{t('studio.documents.one.more', { shown: formatNumber(most), all: formatNumber(body.length) })}</SecondaryButton>}
        </section>
        {editing && (
          <SecondaryButton
            onClick={() => { if (editing.run({ do: 'removeThing', part: 'documents', id }, t('studio.documents.did.removed', { title }))) onGone() }}
            disabled={editing.isLocked} className="w-fit gap-1.5" data-remove-document=""
          >
            <Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('studio.documents.one.remove')}
          </SecondaryButton>
        )}
      </div>
    </div>
  )
}

/** A field that is taken over when the person leaves it or presses Enter, so that not every letter becomes a version. */
function Field({ id, label, value, max, type = 'text', locked, hint, wrong, onSet }: { id: string; label: string; value: string; max: number; type?: 'text' | 'date'; locked: boolean; hint: string; wrong(text: string): string | null; onSet(text: string): void }) {
  const [text, setText] = useState(value)
  const problem = wrong(text)
  const take = ({ currentTarget }: { currentTarget: HTMLInputElement }) => { if (!saysHalfDate(currentTarget) && problem === null) onSet(text) }
  return (
    <TextField
      id={id} type={type} label={label} dir="auto" value={text} maxLength={max} readOnly={locked} autoComplete="off" hint={hint} error={problem}
      onChange={({ target }) => setText(target.value)} onBlur={take} enterKeyHint="done" onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) take(event) }}
      className={type === 'date' ? 'w-fit' : ''}
    />
  )
}
