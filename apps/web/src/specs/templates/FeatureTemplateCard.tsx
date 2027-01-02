/**
 * The template of a feature's page (DPH-2), in the Feature tab: what a new feature starts with, whoever makes it.
 *
 * It is written as the page it makes; the Markdown is one press away, for whoever prefers it and for a text that cannot
 * be shown as a page. Both write the same unsaved text. What a page made from it will not have (no section of
 * requirements, a placeholder that nothing fills in, a broken table) is said under it while it is written, and stops
 * nobody from saving. **Try it with a made-up feature** shows the page that this text makes, saved or not, and stores
 * nothing. **Take back our text** asks again first; in a project it brings the organisation's text back when there is one.
 */
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureTemplateProblem } from '@nexgile/spec-model/feature-template'
import { featureTemplateLanguage, featureTemplateProblems, madeUpFeaturePage } from '@nexgile/spec-model/feature-template'
import { PREFIX_PLACEHOLDER, TITLE_PLACEHOLDER } from '@nexgile/spec-model/template-render'
import { relativeTime } from '../../cloud/agents/relative-time'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SavedMeanwhile } from '../components/SavedMeanwhile'
import { pasteMarkdown } from '../markdown-paste'
import { SEGMENT, SEGMENT_INPUT } from './ScopePicker'
import { canBePage, TemplatePage } from './TemplatePage'
import type { OpenTemplate } from './use-template'

type View = 'page' | 'markdown'

/** What a new page will not have, as a sentence of its own: the key and its values. */
export function problemWords(problem: FeatureTemplateProblem): { key: string; values?: Record<string, string | number> } {
  switch (problem.kind) {
    case 'blank': return { key: 'specs.project.templates.feature.problem.blank' }
    case 'no_requirements': return { key: 'specs.project.templates.feature.problem.noRequirements' }
    case 'broken_table': return { key: 'specs.project.templates.feature.problem.brokenTable', values: { line: problem.line } }
    case 'unknown_placeholder': return { key: 'specs.project.templates.feature.problem.unknownPlaceholder', values: { line: problem.line, placeholder: problem.placeholder } }
    case 'fixed_id': return { key: 'specs.project.templates.feature.problem.fixedId', values: { line: problem.line, id: problem.id, prefixPlaceholder: PREFIX_PLACEHOLDER } }
  }
}

/** Where line `line` (1-based) of a text begins and ends. */
export function placeOfLine(text: string, line: number): [number, number] {
  const lines = text.split('\n')
  const start = Math.min(text.length, lines.slice(0, line - 1).reduce((sum, one) => sum + one.length + 1, 0))
  return [start, start + (lines[line - 1]?.length ?? 0)]
}

export function FeatureTemplateCard({ template }: { template: OpenTemplate }) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const { scope, draftKey, editable, detail, current, text, dirty, tooLong, limit, bytes, busy, problem, saved, confirmReset } = template
  const [chosen, setChosen] = useState<View>('page')
  const [trying, setTrying] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const preview = useRef<HTMLElement>(null)
  const takeBack = useRef<HTMLButtonElement>(null)
  /** The line that a problem names, once the Markdown is on the screen. */
  const [line, setLine] = useState<number | null>(null)
  // checked and shown a moment behind the typing: a long text never holds a key up
  const read = useDeferredValue(text)
  const problems = useMemo(() => (tooLong ? [] : featureTemplateProblems(read)), [read, tooLong])
  const paged = useMemo(() => canBePage(read), [read])
  const view: View = paged ? chosen : 'markdown'
  const language = useMemo(() => featureTemplateLanguage(current?.builtIn ?? ''), [current?.builtIn])
  const madeUp = useMemo(() => (trying && !tooLong ? madeUpFeaturePage(read, language) : null), [trying, tooLong, read, language])
  const conflict = problem?.key === 'specs.project.templates.changedMeanwhile'

  useEffect(() => {
    if (line === null || view !== 'markdown' || !box.current) return
    const [start, end] = placeOfLine(box.current.value, line)
    box.current.focus()
    box.current.setSelectionRange(start, end)
    // a selection does not scroll a text box
    box.current.scrollTop = Math.max(0, (box.current.scrollHeight / Math.max(1, box.current.value.split('\n').length)) * (line - 4))
    setLine(null)
  }, [line, view])

  useEffect(() => {
    if (trying) preview.current?.scrollIntoView({ block: 'nearest' })
  }, [trying])

  /** Take nothing back: the question goes, and the focus is where it was. */
  function keepIt() {
    template.setConfirmReset(false)
    requestAnimationFrame(() => takeBack.current?.focus())
  }

  if (detail.status === 'error') return <SpecsProblemNotice problem={detail.problem} onRetry={() => void template.loadDetail()} />
  const label = t('specs.project.templates.editorLabel', { name: t('specs.project.templates.type.feature') })
  const when = current?.updatedAt ? relativeTime(current.updatedAt, serverNow(), i18n.language || 'en') : null
  const state = !current ? '' : current.customised
    ? (when ? t('specs.project.templates.editedWhen', { when }) : t('specs.project.templates.editedState'))
    : t(current.fromOrganisation ? 'specs.project.templates.feature.stateOrg' : 'specs.project.templates.feature.stateOurs')
  const describedBy = `${id}-state ${id}-size${problems.length > 0 ? ` ${id}-problems` : ''}`
  const takeBackWords = t(current?.fromOrganisation ? 'specs.project.templates.feature.takeBackOrg' : 'specs.project.templates.feature.takeBack')

  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col rounded-xl border border-border bg-raised" data-feature-template="" data-template-editor="feature">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-4 sm:px-5">
        <h3 id={`${id}-title`} className="min-w-0 text-label-lg font-semibold tracking-tight">{t('specs.project.templates.feature.title')}</h3>
        {current && editable && !confirmReset && (
          <SecondaryButton ref={takeBack} onClick={() => template.setConfirmReset(true)} disabled={busy !== null || (!current.customised && !dirty)} data-template-reset="">{takeBackWords}</SecondaryButton>
        )}
        {current && editable && confirmReset && (
          <div className="flex w-full flex-col gap-2 rounded-md border border-border bg-sunken p-3" role="group" aria-labelledby={`${id}-take-back`} onKeyDown={event => { if (event.key === 'Escape' && busy === null) keepIt() }}>
            <p id={`${id}-take-back`} className="text-label-sm">{t('specs.project.templates.feature.takeBackHint')}</p>
            <div className="flex flex-wrap gap-2">
              <DangerButton autoFocus onClick={() => void template.reset()} disabled={busy !== null} data-template-reset-confirm="">
                {t(busy === 'reset' ? 'specs.project.templates.resetting' : 'specs.project.templates.feature.takeBackConfirm')}
              </DangerButton>
              <SecondaryButton onClick={keepIt} disabled={busy !== null}>{t('specs.project.templates.cancel')}</SecondaryButton>
            </div>
          </div>
        )}
      </header>
      {!current ? <div className="p-5"><SkeletonRows rows={8} /></div> : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pt-1 pb-3 sm:px-5">
            <p id={`${id}-state`} className="text-label-sm text-muted-foreground" data-template-state={current.customised ? 'customised' : current.fromOrganisation ? 'organisation' : 'built-in'}>
              {state}{dirty && <> <span className="rounded bg-info/10 px-1.5 text-foreground" data-template-unsaved="">{t('specs.project.templates.unsaved')}</span></>}
            </p>
            <fieldset className="min-w-0" data-template-view={view}>
              <legend className="sr-only">{t('specs.project.templates.feature.view.label')}</legend>
              <div data-specs-segments="compact" className="inline-flex border border-border bg-sunken">
                {(['page', 'markdown'] as const).map(one => (
                  <label key={one} className={SEGMENT}>
                    <input type="radio" name={`${id}-view`} value={one} checked={view === one} disabled={one === 'page' && !paged} onChange={() => setChosen(one)} className={SEGMENT_INPUT} data-template-view-option={one} />
                    {t(one === 'page' ? 'specs.project.templates.feature.view.page' : 'specs.project.templates.feature.view.markdown')}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          {!editable && <div className="px-4 pb-3 sm:px-5"><Notice tone="info">{who(scope === 'org' ? 'specs.project.templates.readOnlyOrg' : 'specs.project.templates.readOnly')}</Notice></div>}
          <div className="max-h-[min(44rem,70dvh)] min-w-0 overflow-y-auto border-y border-control [scrollbar-width:thin]" data-template-text-area="">
            {view === 'page' ? (
              <TemplatePage key={draftKey} markdown={text} onChange={editable ? template.edit : undefined} label={label} describedBy={describedBy} invalid={tooLong} />
            ) : (
              <textarea
                ref={box}
                rows={24}
                spellCheck={false}
                readOnly={!editable || busy === 'reset'}
                value={text}
                onChange={event => template.edit(event.target.value)}
                onPaste={pasteMarkdown}
                aria-label={label}
                aria-describedby={describedBy}
                aria-invalid={tooLong ? true : undefined}
                className="block w-full min-w-0 resize-none border-0 bg-background px-4 py-3 font-mono text-label-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-5"
                data-template-text=""
                data-keeps-itself=""
              />
            )}
          </div>
          <p className="px-4 pt-3 text-label-sm text-muted-foreground sm:px-5" data-template-placeholders="">{t('specs.project.templates.feature.hint', { titlePlaceholder: TITLE_PLACEHOLDER, prefixPlaceholder: PREFIX_PLACEHOLDER })}</p>
          <div aria-live="polite" id={`${id}-problems`} className="px-4 pt-3 empty:hidden sm:px-5" data-template-problems={problems.length}>
            {problems.length > 0 && (
              <div className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm">
                <p className="font-medium">{t('specs.project.templates.feature.problem.title')}</p>
                <ul className="mt-1 flex flex-col gap-1.5">
                  {problems.map((one, i) => {
                    const words = problemWords(one)
                    return (
                      <li key={`${one.kind}:${'line' in one ? one.line : ''}:${'placeholder' in one ? one.placeholder : 'id' in one ? one.id : ''}`} className="wrap-anywhere" data-template-problem={one.kind}>
                        <span id={`${id}-problem-${i}`}>{t(words.key, words.values)}</span>{' '}
                        {'line' in one && <button type="button" aria-describedby={`${id}-problem-${i}`} className="rounded-sm underline underline-offset-2" onClick={() => { setChosen('markdown'); setLine(one.line) }}>{t('specs.project.templates.feature.problem.show')}</button>}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </div>
          <div aria-live="polite" className="space-y-2 px-4 pt-3 empty:hidden sm:px-5">
            {saved === 'saved' && <Notice tone="info">{t(scope === 'org' ? 'specs.project.templates.feature.savedOrg' : 'specs.project.templates.feature.saved')}</Notice>}
            {saved === 'reset' && <Notice tone="info">{t(current.fromOrganisation ? 'specs.project.templates.feature.takenBackOrg' : 'specs.project.templates.feature.takenBack')}</Notice>}
            <SpecsProblemNotice problem={problem} {...(problem && !conflict && dirty ? { onRetry: () => void template.save(), sends: true } : {})} />
            {conflict && dirty && <SavedMeanwhile>{current.markdown}</SavedMeanwhile>}
          </div>
          <footer className="flex flex-wrap items-center gap-2 px-4 py-4 sm:px-5">
            {editable && (
              <PrimaryButton onClick={() => void template.save()} disabled={busy !== null || !dirty || tooLong} data-template-save="">
                {t(busy === 'save' ? 'specs.project.templates.saving' : 'specs.project.templates.feature.save')}
              </PrimaryButton>
            )}
            <SecondaryButton onClick={() => setTrying(now => !now)} disabled={tooLong} aria-expanded={madeUp !== null} aria-controls={`${id}-preview`} data-template-try="">
              {t(trying ? 'specs.project.templates.feature.tryClose' : 'specs.project.templates.feature.try')}
            </SecondaryButton>
            {editable && dirty && <SecondaryButton onClick={template.discard} disabled={busy !== null} data-template-discard="">{t('specs.project.templates.discard')}</SecondaryButton>}
            <p id={`${id}-size`} className={`ms-auto text-label-sm tabular-nums ${tooLong ? 'font-medium text-destructive' : 'text-muted-foreground'}`} data-template-size="">
              {tooLong
                ? t('specs.project.templates.tooLong', { kb: Math.round(limit / 1024) })
                : t('specs.project.templates.size', { kb: (Math.ceil(bytes / 102.4) / 10).toFixed(1), max: Math.round(limit / 1024) })}
            </p>
          </footer>
          {madeUp !== null && (
            <section ref={preview} id={`${id}-preview`} aria-labelledby={`${id}-preview-title`} className="min-w-0 scroll-mt-4 rounded-b-xl border-t border-border bg-sunken px-4 py-4 sm:px-5" data-template-preview="">
              <h4 id={`${id}-preview-title`} className="text-label font-semibold">{t('specs.project.templates.feature.previewTitle')}</h4>
              <p className="mb-3 text-label-sm text-muted-foreground">{t('specs.project.templates.feature.previewHint')}</p>
              <TemplatePage key={`${draftKey}:made-up`} markdown={madeUp} label={t('specs.project.templates.feature.previewTitle')} />
            </section>
          )}
        </>
      )}
    </section>
  )
}
