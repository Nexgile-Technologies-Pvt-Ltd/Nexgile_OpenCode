/**
 * The Front matter tab of a product or steering document (SPC-08 step 3): Inclusion, File patterns (required for
 * File match), Description (required for Auto) and Name, read with FND-06's `parseSteeringContent` (what the desktop
 * reads once the document is exported) and written with `setFrontMatterFields`, so keys the panel does not know,
 * their order and comments stay. Inclusion is written when it is chosen, the other fields when they lose focus (or
 * Enter in Name). Each write is one edit of the shared document, a whole line at a time (`writeFrontMatterFields`):
 * the others see it, Ctrl+Z undoes it.
 *
 * Front matter over 16 KB, or with an alias chain, is "too large or complex to edit here" and stays as it is unless
 * the person replaces it with the four fields. An inclusion that is none of the four (`Manual`, or two people's
 * choices merged into `manualuto` when one of them was offline) is said under Inclusion, which then shows no mode
 * chosen, so choosing any, Always too, writes it. In Suggesting the fields are read only (front matter takes no
 * suggestion marks), and so they are for anyone who may not edit the document.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { frontMatterFieldIssues, FrontMatterNotEditable, frontMatterOfDoc, readFrontMatter } from '@nexgile/spec-editor'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import type { SpecDocumentContext } from '../editor/registries'
import { reportEditorProblem } from '../editor/report'
import { writeFrontMatterFields } from './front-matter-guard'
import { ACCESS_KEYS, draftOf, FIELD_MAX_CHARS, fieldsOfDraft, INCLUSION_KEYS, INCLUSIONS, ISSUE_KEYS, mergeDraft, panelAccess, PROBLEM_KEYS, type FrontMatterDraft, type FrontMatterDraftField } from './panel-model'

/** The document's front matter text, read again after every change of the document (only the first node is read). */
function useFrontMatterText(editor: Editor | null): string | null {
  const [raw, setRaw] = useState<string | null>(() => (editor && !editor.isDestroyed ? frontMatterOfDoc(editor.state.doc) : null))
  useEffect(() => {
    if (!editor) return
    const read = () => {
      if (!editor.isDestroyed) setRaw(frontMatterOfDoc(editor.state.doc))
    }
    read()
    editor.on('transaction', read)
    return () => {
      editor.off('transaction', read)
    }
  }, [editor])
  return raw
}

const FIELD = 'w-full rounded-md border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-70'

export function FrontMatterPanel({ ctx }: { ctx: SpecDocumentContext }) {
  const { t } = useTranslation()
  const id = useId()
  const editor = ctx.editor
  const raw = useFrontMatterText(editor)
  const state = useMemo(() => readFrontMatter(raw), [raw])
  const issues = useMemo(() => frontMatterFieldIssues(state.fields), [state])
  const [draft, setDraft] = useState<FrontMatterDraft>(() => draftOf(state.fields))
  const busy = useRef(new Set<FrontMatterDraftField>())
  const [failure, setFailure] = useState<string | null>(null)

  // someone else's change (or an undo) shows at once, except in a field the person is typing in
  useEffect(() => {
    setDraft(current => mergeDraft(current, state.fields, busy.current))
  }, [state])

  const access = panelAccess(ctx.mode, ctx.allowed, false)
  const canEdit = access === 'edit' && editor !== null && state.problem === null

  const write = useCallback(
    (next: FrontMatterDraft, options: { replace?: boolean } = {}) => {
      if (!editor || editor.isDestroyed) return
      if (!editor.isEditable) {
        setFailure('specs.productDocs.frontMatter.notReady')
        return
      }
      try {
        writeFrontMatterFields(editor, fieldsOfDraft(next), options)
        setFailure(null)
      } catch (error) {
        if (error instanceof FrontMatterNotEditable) {
          setFailure(PROBLEM_KEYS[error.problem])
          return
        }
        reportEditorProblem(error, 'panel', 'front-matter')
        setFailure('specs.productDocs.frontMatter.failed')
      }
    },
    [editor],
  )

  const change = (field: FrontMatterDraftField, value: string) => {
    busy.current.add(field)
    setDraft(current => ({ ...current, [field]: value }))
  }
  const leave = (field: FrontMatterDraftField) => {
    busy.current.delete(field)
    if (canEdit) write(draft)
  }

  // what is written, when it is none of the four modes (the desktop reads Always)
  const unknownInclusion = state.problem === null ? state.unknownInclusion : undefined
  const issueOf = (issue: keyof typeof ISSUE_KEYS) => (issues.includes(issue) ? t(ISSUE_KEYS[issue]) : null)
  const patternsError = issueOf('patterns_required')
  const descriptionError = issueOf('description_required')
  const nameError = issueOf('invalid_name')

  return (
    <section className="flex flex-col gap-3 text-label-sm" data-front-matter-panel="" data-front-matter-access={access} data-front-matter-problem={state.problem ?? ''}>
      <p className="text-foreground/70">{t('specs.productDocs.frontMatter.intro')}</p>
      {access !== 'edit' && <p className="text-foreground/70" data-front-matter-read-only={access}>{t(ACCESS_KEYS[access])}</p>}
      {state.problem && (
        <div className="flex flex-col gap-2" data-front-matter-too-complex={state.problem}>
          <Notice tone="info">{t(PROBLEM_KEYS[state.problem])}</Notice>
          {access === 'edit' && editor && (
            <>
              <p className="text-foreground/70">{t('specs.productDocs.frontMatter.replaceHint')}</p>
              <SecondaryButton className="h-8 self-start px-2 text-label-sm" onClick={() => write(draft, { replace: true })} data-front-matter-replace="">
                {t('specs.productDocs.frontMatter.replace')}
              </SecondaryButton>
            </>
          )}
        </div>
      )}
      {failure && (
        <div data-front-matter-failure={failure}>
          <Notice>{t(failure)}</Notice>
        </div>
      )}
      <fieldset disabled={!canEdit} className="flex min-w-0 flex-col gap-3">
        <legend className="sr-only">{t('specs.productDocs.frontMatter.title')}</legend>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-inclusion`} className="font-medium">{t('specs.productDocs.frontMatter.inclusion.label')}</label>
          <select
            id={`${id}-inclusion`}
            className={`${FIELD} ${unknownInclusion !== undefined ? 'border-destructive' : 'border-border'}`}
            value={unknownInclusion !== undefined ? '' : draft.inclusion}
            aria-describedby={unknownInclusion !== undefined ? `${id}-inclusion-unknown ${id}-inclusion-hint` : `${id}-inclusion-hint`}
            aria-invalid={unknownInclusion !== undefined || undefined}
            onChange={event => {
              const next = { ...draft, inclusion: event.target.value as FrontMatterDraft['inclusion'] }
              setDraft(next)
              write(next)
            }}
            data-front-matter-field="inclusion"
          >
            {unknownInclusion !== undefined && (
              <option value="" disabled>
                {t('specs.productDocs.frontMatter.inclusion.unknown', { value: unknownInclusion })}
              </option>
            )}
            {INCLUSIONS.map(inclusion => (
              <option key={inclusion} value={inclusion}>{t(INCLUSION_KEYS[inclusion].label)}</option>
            ))}
          </select>
          {unknownInclusion !== undefined && (
            <p id={`${id}-inclusion-unknown`} className="text-destructive" data-front-matter-issue="unknown_inclusion">
              {t('specs.productDocs.frontMatter.errors.unknownInclusion', { value: unknownInclusion })}
            </p>
          )}
          <p id={`${id}-inclusion-hint`} className="text-foreground/65">{t(INCLUSION_KEYS[draft.inclusion].hint)}</p>
        </div>
        {draft.inclusion === 'fileMatch' && (
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-patterns`} className="font-medium">{t('specs.productDocs.frontMatter.patterns.label')}</label>
            <textarea
              id={`${id}-patterns`}
              rows={3}
              maxLength={FIELD_MAX_CHARS.patterns}
              spellCheck={false}
              className={`${FIELD} font-mono ${patternsError ? 'border-destructive' : 'border-border'}`}
              value={draft.patterns}
              aria-invalid={patternsError ? true : undefined}
              aria-describedby={`${id}-patterns-hint${patternsError ? ` ${id}-patterns-error` : ''}`}
              onChange={event => change('patterns', event.target.value)}
              onBlur={() => leave('patterns')}
              data-front-matter-field="patterns"
            />
            <p id={`${id}-patterns-hint`} className="text-foreground/65">{t('specs.productDocs.frontMatter.patterns.hint')}</p>
            {patternsError && <p id={`${id}-patterns-error`} className="text-destructive" data-front-matter-issue="patterns_required">{patternsError}</p>}
          </div>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-description`} className="font-medium">{t('specs.productDocs.frontMatter.description.label')}</label>
          <textarea
            id={`${id}-description`}
            rows={3}
            maxLength={FIELD_MAX_CHARS.description}
            className={`${FIELD} ${descriptionError ? 'border-destructive' : 'border-border'}`}
            value={draft.description}
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={`${id}-description-hint${descriptionError ? ` ${id}-description-error` : ''}`}
            onChange={event => change('description', event.target.value)}
            onBlur={() => leave('description')}
            data-front-matter-field="description"
          />
          <p id={`${id}-description-hint`} className="text-foreground/65">{t('specs.productDocs.frontMatter.description.hint')}</p>
          {descriptionError && <p id={`${id}-description-error`} className="text-destructive" data-front-matter-issue="description_required">{descriptionError}</p>}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-name`} className="font-medium">{t('specs.productDocs.frontMatter.name.label')}</label>
          <input
            id={`${id}-name`}
            maxLength={FIELD_MAX_CHARS.name}
            spellCheck={false}
            className={`${FIELD} font-mono ${nameError ? 'border-destructive' : 'border-border'}`}
            value={draft.name}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={`${id}-name-hint${nameError ? ` ${id}-name-error` : ''}`}
            onChange={event => change('name', event.target.value)}
            onBlur={() => leave('name')}
            enterKeyHint="done"
            onKeyDown={event => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              leave('name')
            }}
            data-front-matter-field="name"
          />
          <p id={`${id}-name-hint`} className="text-foreground/65">{t('specs.productDocs.frontMatter.name.hint')}</p>
          {nameError && <p id={`${id}-name-error`} className="text-destructive" data-front-matter-issue="invalid_name">{nameError}</p>}
        </div>
      </fieldset>
      {state.warning && !state.problem && <p className="text-foreground/70" data-front-matter-warning="">{t('specs.productDocs.frontMatter.readLeniently')}</p>}
    </section>
  )
}
