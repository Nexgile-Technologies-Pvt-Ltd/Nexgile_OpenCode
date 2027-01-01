/** What people call an entry, what they mean by it and what they also say, changed where it stands (GRF-2). */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { change, type Content, kindOf } from '@nexgile/agent-ontology/edit'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ReadingStatus } from './parts'
import { cleaned, INPUT, Labelled, textOf, WordsField, itemsOf, withField } from '../../../studio/ontology/questions/form-parts'
import { FIELD } from '../../../studio/ontology/parts'
import { isGroup, keepUnsent, unsentOf } from '../../../studio/unsent'
import type { Desk } from './desk'
import { useKnown } from './use-known'
import { ClosedNote } from './parts'

/** These have a field for what people also say. An object has it where its questions are, and there it stands in the form. */
const HAS_ALSO: ReadonlySet<string> = new Set(['number', 'word'])
const isContent = (kept: unknown): kept is Content => isGroup(kept)

export function NameForm({ desk, entry: key, place, onDone }: { desk: Desk; entry: string; place: string; onDone(): void }) {
  const { t } = useTranslation()
  const known = useKnown(desk, [key])
  const field = useRef<HTMLInputElement>(null)
  const text = desk.getSnapshot().now.get(key)
  const [typed, setTyped] = useState<Content | null>(() => unsentOf(place, isContent))
  const [lacks, setLacks] = useState(false)
  const isThere = known.isThere && text !== undefined
  useEffect(() => { if (isThere) { field.current?.focus(); field.current?.select() } }, [isThere])
  if (!isThere) return <ReadingStatus known={known} />
  const now = { ...text.content, ...typed }
  const write = (name: string, value: unknown): void => { const next = { ...typed, [name]: value }; setTyped(next); setLacks(false); keepUnsent(place, next) }
  const close = (): void => { keepUnsent(place, null); onDone() }
  const isClosed = desk.of(key)?.more === true
  const save = (): void => {
    if (textOf(now.title).trim() === '') { setLacks(true); field.current?.focus(); return }
    const next = cleaned(Object.entries(typed ?? {}).reduce<Record<string, unknown>>((content, [name, value]) => withField(content, name, value === '' || (Array.isArray(value) && value.length === 0) ? undefined : value), { ...text.content }))
    if (JSON.stringify(next) !== JSON.stringify(text.content)) desk.step((map, id) => change(map, key, { content: next }, id))
    close()
  }
  return (
    <form
      noValidate className="flex min-w-0 flex-1 flex-col gap-3" data-name-form={key} onSubmit={(event) => { event.preventDefault(); save() }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }}
    >
      {isClosed && <ClosedNote />}
      <Labelled label={t('companyMap.write.title')}>
        {(ids) => <input {...ids} ref={field} type="text" dir="auto" maxLength={200} value={textOf(now.title)} disabled={isClosed} aria-required="true" aria-invalid={lacks || undefined} onChange={({ target }) => write('title', target.value)} className={INPUT} data-name-title="" />}
      </Labelled>
      <Labelled label={t('companyMap.write.description')}>
        {(ids) => <textarea {...ids} dir="auto" rows={3} maxLength={4_000} value={textOf(now.description)} disabled={isClosed} onChange={({ target }) => write('description', target.value)} className={`${FIELD} py-1.5`} data-name-description="" />}
      </Labelled>
      {HAS_ALSO.has(kindOf(key)) && <WordsField name="also" label={t('companyMap.graph.beside.also')} value={itemsOf(now.also)} disabled={isClosed} onChange={(words) => write('also', words)} />}
      <div role="alert" className="text-label-sm text-destructive empty:hidden">{lacks && t('companyMap.write.lacksTitle')}</div>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={isClosed} data-name-save="">{t('companyMap.graph.edit.take')}</PrimaryButton>
        <SecondaryButton onClick={close}>{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}
