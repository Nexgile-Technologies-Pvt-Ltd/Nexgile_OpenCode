/** A page of a wiki as text, for whoever changes it. When somebody else changed the page meanwhile, both texts are there and nothing is written over by itself. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WIKI_LIMITS, type WikiPage } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useUnsentFields } from '../../studio/unsent'
import { CARD, FIELD, LABEL, LINK } from '../looks'
import { useStep } from '../use-step'
import { Refused } from './parts'
import { wikiRefusal } from './problems'

/** How a page is written, the same in every language. */
const EXAMPLES = { lines: '[[src/pay.ts:18-44]]', heading: '## …', picture: '```picture\nA -> B\n```' }

export interface WikiEditProps {
  /** What stands there now; it can become newer while somebody types. */
  page: WikiPage
  place: string
  onCancel(): void
  onSave(text: string, version: number): Promise<void>
  /** The page is read again. */
  onOld(): void
}

export function WikiEdit({ page, place, onCancel, onSave, onOld }: WikiEditProps) {
  const { t } = useTranslation()
  const id = useId()
  const [began] = useState({ version: page.version, text: page.text })
  const { fields, type, forget } = useUnsentFields(place, { text: began.text })
  const { text } = fields
  const [wasKept] = useState(text !== began.text)
  const [isPressed, setPressed] = useState(false)
  const { busy, error, run } = useStep()
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => area.current?.focus({ preventScroll: true }), [])
  const isNewer = page.version !== began.version && page.text !== began.text
  const problem = isPressed && text.trim() === '' ? t('web.wiki.refused.noText') : text.length > WIKI_LIMITS.pageChars ? t('web.wiki.edit.tooLong', { max: formatNumber(WIKI_LIMITS.pageChars), number: formatNumber(text.length) }) : null
  const save = () => {
    setPressed(true)
    if (text.trim() === '' || text.length > WIKI_LIMITS.pageChars) return area.current?.focus()
    if (text === page.text) {
      forget()
      return onCancel()
    }
    run(async () => {
      try {
        await onSave(text, page.version)
        forget()
      } catch (error) {
        if (wikiRefusal(error).isOld) onOld()
        throw error
      }
    })
  }
  return (
    <form
      className={`${CARD} flex flex-col gap-3 p-4 sm:p-5`} noValidate data-wiki-edit=""
      onSubmit={(event) => { event.preventDefault(); save() }}
      onKeyDown={(event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !busy) { event.preventDefault(); save() } }}
    >
      <h1 tabIndex={-1} dir="auto" className="text-title font-semibold wrap-anywhere outline-none">{t('web.wiki.edit.title', { page: written(page.title) })}</h1>
      <p className="text-label-sm text-secondary">{t('web.wiki.edit.about')}</p>
      {wasKept && !isNewer && text !== page.text && <Notice tone="info">{t('web.wiki.edit.kept')} <button type="button" className={LINK} onClick={() => type('text', began.text)} data-forget="">{t('web.wiki.edit.forget')}</button></Notice>}
      {isNewer && (
        <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-info/40 bg-info-tint px-3 py-2 text-label-sm" role="alert" data-newer="">
          <p>{t('web.wiki.edit.newer')}</p>
          <details>
            <summary className={`${LINK} inline-flex cursor-pointer`}>{t('web.wiki.edit.theirs')}</summary>
            <pre tabIndex={0} dir="auto" className="mt-1 max-h-72 overflow-auto rounded-md border border-border bg-background p-2 font-mono whitespace-pre-wrap wrap-anywhere">{written(page.text)}</pre>
          </details>
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className={LABEL}>{t('web.wiki.edit.label')}</label>
        <textarea
          ref={area} id={id} dir="auto" value={text} disabled={busy} data-keeps-itself="" aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${id}-problem` : `${id}-hint`}
          onChange={({ target }) => type('text', target.value)} className={`${FIELD} min-h-[max(20rem,calc(100dvh-26rem))] w-full resize-y py-2 font-mono leading-relaxed`}
        />
        {problem ? <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problem}</p> : <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('web.wiki.edit.hint')}</p>}
      </div>
      <details className="text-label-sm">
        <summary className={`${LINK} inline-flex cursor-pointer`}>{t('web.wiki.edit.how')}</summary>
        <ul className="mt-1 flex list-disc flex-col gap-1 ps-5 text-secondary">
          <li><code dir="ltr" className="font-mono">{EXAMPLES.lines}</code> {t('web.wiki.edit.howLines')}</li>
          <li><code dir="ltr" className="font-mono">{EXAMPLES.heading}</code> {t('web.wiki.edit.howHeading')}</li>
          <li><code dir="ltr" className="font-mono whitespace-pre-wrap">{EXAMPLES.picture}</code> {t('web.wiki.edit.howPicture')}</li>
        </ul>
      </details>
      <Refused error={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton disabled={busy} onClick={() => { forget(); onCancel() }} data-cancel="">{t('cloud.common.cancel')}</SecondaryButton>
        <PrimaryButton type="submit" disabled={busy} data-save="">{t(busy ? 'web.wiki.edit.saving' : isNewer ? 'web.wiki.edit.saveOver' : 'web.wiki.save')}</PrimaryButton>
      </div>
    </form>
  )
}
