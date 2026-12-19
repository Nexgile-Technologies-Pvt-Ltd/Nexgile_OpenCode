/**
 * The Skill tab of a skill's page (SSK-1 step 4): its Category (where the skill is suggested) and its Description
 * (what the agent reads to decide whether the skill fits a request, at most 1,024 characters), read from the front
 * matter with `readSkillFrontMatter` and written with `setSkillFrontMatterFields`, so other keys, their order and
 * comments stay. The category is written when it is chosen, the description when it loses focus. Each write is one
 * edit of the shared document, a whole line at a time (`writeFrontMatterText`): the others see it, Ctrl+Z undoes it.
 * The skill's name is its folder in a repository: it changes with Rename on the Skills tab, never here.
 *
 * Front matter that is not YAML, or too large or complex to edit, is said and stays as it is until the person presses
 * **Replace with new front matter**: the skill's name with the description and category that could be read (leniently,
 * as the desktop reads it), other keys and comments removed. The editor never lets the front matter be typed into, so
 * this is how such a skill is fixed in the browser. In Suggesting the fields are read only, and so they are for anyone
 * who may not edit the document.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { frontMatterOfDoc } from '@nexgile/spec-editor'
import { MAX_SKILL_DESCRIPTION_CHARS, readSkillFrontMatter, setSkillFrontMatterFields, setSkillFrontMatterName, SKILL_CATEGORIES, skillFrontMatterText, SkillFrontMatterInvalid, skillIssues, type SkillCategory } from '@nexgile/spec-model/skills'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import type { SpecDocumentContext } from '../editor/registries'
import { reportEditorProblem } from '../editor/report'
import { writeFrontMatterText } from '../product-docs/front-matter-guard'
import { ACCESS_KEYS, panelAccess } from '../product-docs/panel-model'
import { SKILL_CATEGORY_KEYS } from './skills-model'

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

export function SkillPanel({ ctx }: { ctx: SpecDocumentContext }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const editor = ctx.editor
  const raw = useFrontMatterText(editor)
  const markdown = raw === null ? '' : `---\n${raw}\n---\n`
  const fm = useMemo(() => readSkillFrontMatter(markdown), [markdown])
  const issues = useMemo(() => skillIssues(fm), [fm])
  const [description, setDescription] = useState(fm.description ?? '')
  const typing = useRef(false)
  const [failure, setFailure] = useState<string | null>(null)

  // someone else's change (or an undo) shows at once, unless the person is typing the description
  useEffect(() => {
    if (!typing.current) setDescription(fm.description ?? '')
  }, [fm.description])

  const access = panelAccess(ctx.mode, ctx.allowed, ctx.locked ?? false)
  const editable = fm.problem === null
  const canEdit = access === 'edit' && editor !== null && editable

  const write = useCallback(
    (next: { description: string; category: SkillCategory } | { name: string } | { replace: { name: string; description: string; category: SkillCategory } }) => {
      if (!editor || editor.isDestroyed) return
      if (!editor.isEditable) {
        setFailure('specs.productDocs.frontMatter.notReady')
        return
      }
      try {
        const raw = frontMatterOfDoc(editor.state.doc)
        writeFrontMatterText(editor, 'replace' in next ? skillFrontMatterText(next.replace) : 'name' in next ? setSkillFrontMatterName(raw, next.name) : setSkillFrontMatterFields(raw, next))
        setFailure(null)
      } catch (error) {
        if (error instanceof SkillFrontMatterInvalid) {
          setFailure('specs.skills.panel.notEditable')
          return
        }
        reportEditorProblem(error, 'panel', 'skill')
        setFailure('specs.productDocs.frontMatter.failed')
      }
    },
    [editor],
  )

  const chars = [...description].length
  const descriptionError = issues.includes('description_required') ? t('specs.skills.checks.descriptionRequired') : issues.includes('description_too_long') ? t('specs.skills.checks.descriptionTooLong', { max: formatNumber(MAX_SKILL_DESCRIPTION_CHARS, { locale }) }) : null

  return (
    <section className="flex flex-col gap-3 text-label-sm" data-skill-panel="" data-skill-panel-access={access} data-skill-panel-problem={fm.problem ?? ''}>
      <p className="text-foreground/70">{t('specs.skills.panel.intro')}</p>
      {access !== 'edit' && <p className="text-foreground/70" data-skill-panel-read-only={access}>{t(ACCESS_KEYS[access])}</p>}
      {!editable && (
        <div className="flex flex-col gap-2" data-skill-front-matter-problem={fm.problem ?? ''}>
          <Notice tone="info">{t('specs.skills.panel.notEditable')}</Notice>
          {access === 'edit' && editor && (ctx.name ?? fm.name) && (
            <>
              <p className="text-foreground/70">{t('specs.skills.panel.replaceHint')}</p>
              <SecondaryButton
                className="self-start"
                onClick={() => write({ replace: { name: (ctx.name ?? fm.name)!, description: fm.description ?? '', category: fm.category } })}
                data-skill-replace=""
              >
                {t('specs.skills.panel.replace')}
              </SecondaryButton>
            </>
          )}
        </div>
      )}
      {editable && ctx.name && fm.name !== ctx.name && (
        // a rename changes the skill's folder, not its text: the export writes the right name, and this writes it here
        <div className="flex flex-col items-start gap-2" data-skill-name-differs={fm.name ?? ''}>
          <Notice tone="info">{fm.name ? t('specs.skills.panel.nameDiffers', { written: fm.name, name: ctx.name }) : t('specs.skills.panel.nameMissing', { name: ctx.name })}</Notice>
          {canEdit && (
            <SecondaryButton onClick={() => write({ name: ctx.name! })} data-skill-write-name="">
              {t('specs.skills.panel.writeName')}
            </SecondaryButton>
          )}
        </div>
      )}
      {failure && (
        <div data-skill-panel-failure={failure}>
          <Notice>{t(failure)}</Notice>
        </div>
      )}
      <fieldset disabled={!canEdit} className="flex min-w-0 flex-col gap-3">
        <legend className="sr-only">{t('specs.skills.panel.title')}</legend>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-category`} className="font-medium">{t('specs.skills.fields.category')}</label>
          <select
            id={`${id}-category`}
            className={`${FIELD} ${fm.unknownCategory !== undefined ? 'border-destructive' : 'border-border'}`}
            value={fm.unknownCategory !== undefined ? '' : fm.category}
            aria-describedby={`${id}-category-hint`}
            aria-invalid={fm.unknownCategory !== undefined || undefined}
            onChange={event => write({ description, category: event.target.value as SkillCategory })}
            data-skill-field="category"
          >
            {fm.unknownCategory !== undefined && (
              <option value="" disabled>
                {t('specs.skills.panel.unknownCategory', { value: fm.unknownCategory })}
              </option>
            )}
            {SKILL_CATEGORIES.map(category => (
              <option key={category} value={category}>{t(SKILL_CATEGORY_KEYS[category].label)}</option>
            ))}
          </select>
          <p id={`${id}-category-hint`} className="text-foreground/60">{t(SKILL_CATEGORY_KEYS[fm.category].hint)}</p>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-description`} className="font-medium">{t('specs.skills.fields.description')}</label>
          <textarea
            id={`${id}-description`}
            rows={5}
            maxLength={MAX_SKILL_DESCRIPTION_CHARS * 2}
            className={`${FIELD} ${descriptionError ? 'border-destructive' : 'border-border'}`}
            value={description}
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={`${id}-description-hint ${id}-description-count${descriptionError ? ` ${id}-description-error` : ''}`}
            onChange={event => {
              typing.current = true
              setDescription(event.target.value)
            }}
            onBlur={() => {
              typing.current = false
              if (canEdit && description.replace(/\s+/g, ' ').trim() !== (fm.description ?? '')) write({ description, category: fm.unknownCategory !== undefined ? 'general' : fm.category })
            }}
            data-skill-field="description"
          />
          <p id={`${id}-description-hint`} className="text-foreground/60">{t('specs.skills.fields.descriptionHint')}</p>
          <p id={`${id}-description-count`} className={chars > MAX_SKILL_DESCRIPTION_CHARS ? 'text-destructive' : 'text-foreground/60'} data-skill-description-count={chars}>
            {t('specs.skills.fields.descriptionCount', { count: chars, chars: formatNumber(chars, { locale }), max: formatNumber(MAX_SKILL_DESCRIPTION_CHARS, { locale }) })}
          </p>
          {descriptionError && <p id={`${id}-description-error`} className="text-destructive" data-skill-issue={issues.find(i => i.startsWith('description'))}>{descriptionError}</p>}
        </div>
      </fieldset>
    </section>
  )
}
