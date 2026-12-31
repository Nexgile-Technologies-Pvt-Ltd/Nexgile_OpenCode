/**
 * The Skill tab of a skill's page (SSK-1 step 4): its Category (where the skill is suggested) and its Description
 * (what the agent reads to decide whether the skill fits a request, at most 1,024 characters), read from the front
 * matter with `readSkillFrontMatter` and written with `setSkillFrontMatterFields`, so other keys, their order and
 * comments stay. The category is written when it is chosen, the description when it loses focus. Each write is one
 * edit of the shared document, a whole line at a time (`writeFrontMatterText`): the others see it, Ctrl+Z undoes it.
 * CWK-7: how hard its work is (Recommended, Strong or Quick) is a line of its own, `model_word`, and no line for Recommended.
 * The skill's name is its folder in a repository: it changes with Rename on the Skills tab, never here.
 *
 * Front matter that is not YAML, or too large or complex to edit, is said and stays as it is until the person presses
 * **Replace with new front matter**: the skill's name with the description and category that could be read (leniently,
 * as the desktop reads it), other keys and comments removed. The editor never lets the front matter be typed into, so
 * this is how such a skill is fixed in the browser. In Suggesting the fields are read only, and so they are for anyone
 * who may not edit the document.
 *
 * SSK-2.2: **Writing rules** says which kinds of writing the skill is tied to (its `rules` line; a writing-rules skill
 * without one is tied to its own kind, which the Skills list says), and **Change writing rules** opens a dialog with a
 * checkbox for each kind, whose Save writes the `rules` line (`setSkillFrontMatterRules`, `rules: []` for none). Before
 * the Specs agent writes a kind in an answer or a job, it reads every skill tied to it as it is now. Replace with new
 * front matter keeps the rules that could be read.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { frontMatterOfDoc } from '@nexgile/spec-editor'
import { SKILL_RULE_ACTIONS, type SkillRuleActionName } from '@nexgile/platform-client'
import { MAX_SKILL_DESCRIPTION_CHARS, readSkillFrontMatter, setSkillFrontMatterFields, setSkillFrontMatterModel, setSkillFrontMatterName, setSkillFrontMatterRules, SKILL_CATEGORIES, skillFrontMatterText, SkillFrontMatterInvalid, skillIssues, type SkillCategory, type SkillModelWord } from '@nexgile/spec-model/skills'
import { formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { platform } from '../../shell/platform'
import type { SpecDocumentContext } from '../editor/registries'
import { reportEditorProblem } from '../editor/report'
import { mayChooseModel } from '../model-words/model-words'
import { ModelWordPicker } from '../model-words/ModelWordPicker'
import { useModelWords } from '../model-words/use-model-words'
import { writeFrontMatterText } from '../product-docs/front-matter-guard'
import { ACCESS_KEYS, panelAccess } from '../product-docs/panel-model'
import { rulesInOrder, rulesToWrite, SKILL_CATEGORY_KEYS, SKILL_RULE_KEYS } from './skills-model'

/** The document's front matter text, read again after every change of the document (only the first node is read). */
function useFrontMatterText(editor: Editor | null): { raw: string | null; isOpen: boolean } {
  const [raw, setRaw] = useState<string | null>(() => (editor && !editor.isDestroyed ? frontMatterOfDoc(editor.state.doc) : null))
  // until the document has arrived the editor is empty and closed for writing: nothing is said about a text nobody has seen
  const [isOpen, setOpen] = useState(() => holdsText(editor))
  useEffect(() => {
    if (!editor) return
    const read = () => {
      if (editor.isDestroyed) return
      setRaw(frontMatterOfDoc(editor.state.doc))
      if (holdsText(editor)) setOpen(true)
    }
    read()
    editor.on('transaction', read)
    editor.on('update', read)
    return () => {
      editor.off('transaction', read)
      editor.off('update', read)
    }
  }, [editor])
  return { raw, isOpen }
}

function holdsText(editor: Editor | null): boolean {
  return editor !== null && !editor.isDestroyed && (editor.isEditable || !editor.isEmpty)
}

/**
 * SSK-2.2: what a skill without a `rules` line is tied to, as the Skills list says (a writing-rules skill: its own
 * kind; any other: none). Read only while `wanted`; none on a document shared with the person, or when the list fails.
 */
function useDefaultRules(ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId' | 'shared'>, wanted: boolean): readonly SkillRuleActionName[] {
  const [rules, setRules] = useState<readonly SkillRuleActionName[]>([])
  const { orgId, projectId, documentId, shared } = ctx
  useEffect(() => {
    setRules([])
    if (!wanted || shared) return
    let live = true
    platform
      .call('specs.skills.list', { params: { orgId, projectId } })
      .then((list) => {
        if (live) setRules(list.items.find((skill) => skill.id === documentId)?.rules ?? [])
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [wanted, shared, orgId, projectId, documentId])
  return rules
}

const FIELD = 'w-full rounded-md border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-70'

export function SkillPanel({ ctx }: { ctx: SpecDocumentContext }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const editor = ctx.editor
  const { raw, isOpen } = useFrontMatterText(editor)
  const markdown = raw === null ? '' : `---\n${raw}\n---\n`
  const fm = useMemo(() => readSkillFrontMatter(markdown), [markdown])
  const issues = useMemo(() => skillIssues(fm), [fm])
  const [description, setDescription] = useState(fm.description ?? '')
  const typing = useRef(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)

  // someone else's change (or an undo) shows at once, unless the person is typing the description
  useEffect(() => {
    if (!typing.current) setDescription(fm.description ?? '')
  }, [fm.description])

  const access = panelAccess(ctx.mode, ctx.allowed, ctx.locked ?? false)
  const editable = fm.problem === null
  // the words are of a project: a document that is only shared with the person has none for them
  const modelWords = useModelWords(platform, ctx.orgId, ctx.shared ? null : ctx.projectId, 'agent')
  const canEdit = access === 'edit' && editor !== null && editable

  // whether the change was written (a failure is said in the panel, and in the Writing rules dialog while it is open)
  const write = useCallback(
    (
      next:
        | { description: string; category: SkillCategory }
        | { name: string }
        | { rules: SkillRuleActionName[] }
        | { model: SkillModelWord | null }
        | { replace: { name: string; description: string; category: SkillCategory; rules: readonly SkillRuleActionName[] | null } },
    ): boolean => {
      if (!editor || editor.isDestroyed) return false
      if (!editor.isEditable) {
        setFailure('specs.productDocs.frontMatter.notReady')
        return false
      }
      try {
        const raw = frontMatterOfDoc(editor.state.doc)
        writeFrontMatterText(
          editor,
          'replace' in next
            ? skillFrontMatterText(next.replace)
            : 'name' in next
              ? setSkillFrontMatterName(raw, next.name)
              : 'rules' in next
                ? setSkillFrontMatterRules(raw, next.rules)
                : 'model' in next
                  ? setSkillFrontMatterModel(raw, next.model)
                  : setSkillFrontMatterFields(raw, next),
        )
        setFailure(null)
        return true
      } catch (error) {
        if (error instanceof SkillFrontMatterInvalid) {
          setFailure('specs.skills.panel.notEditable')
          return false
        }
        reportEditorProblem(error, 'panel', 'skill')
        setFailure('specs.productDocs.frontMatter.failed')
        return false
      }
    },
    [editor],
  )
  const defaults = useDefaultRules(ctx, editable && fm.rules === null)
  const rules: readonly SkillRuleActionName[] = fm.rules ?? defaults
  const byDefault = fm.rules === null && defaults.length > 0

  const chars = [...description].length
  const descriptionError = !isOpen ? null : issues.includes('description_required') ? t('specs.skills.checks.descriptionRequired') : issues.includes('description_too_long') ? t('specs.skills.checks.descriptionTooLong', { max: formatNumber(MAX_SKILL_DESCRIPTION_CHARS, { locale }) }) : null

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
                onClick={() => write({ replace: { name: (ctx.name ?? fm.name)!, description: fm.description ?? '', category: fm.category, rules: fm.rules } })}
                data-skill-replace=""
              >
                {t('specs.skills.panel.replace')}
              </SecondaryButton>
            </>
          )}
        </div>
      )}
      {isOpen && editable && ctx.name && fm.name !== ctx.name && (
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
          <p id={`${id}-category-hint`} className="text-foreground/65">{t(SKILL_CATEGORY_KEYS[fm.category].hint)}</p>
        </div>
        {mayChooseModel(modelWords) && (
          <div className="flex flex-col gap-1" data-skill-field="model">
            <ModelWordPicker
              id={`${id}-model`}
              value={fm.model ?? 'recommended'}
              words={modelWords}
              work={fm.category === 'general' || fm.category === 'knowledge' ? 'other' : 'build'}
              labelClass="font-medium"
              selectClass={`${FIELD} border-border`}
              hintClass="text-foreground/65"
              onChange={word => write({ model: word === 'recommended' ? null : word })}
            />
          </div>
        )}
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
          <p id={`${id}-description-hint`} className="text-foreground/65">{t('specs.skills.fields.descriptionHint')}</p>
          <p id={`${id}-description-count`} className={chars > MAX_SKILL_DESCRIPTION_CHARS ? 'text-destructive' : 'text-foreground/65'} data-skill-description-count={chars}>
            {t('specs.skills.fields.descriptionCount', { count: chars, chars: formatNumber(chars, { locale }), max: formatNumber(MAX_SKILL_DESCRIPTION_CHARS, { locale }) })}
          </p>
          {descriptionError && <p id={`${id}-description-error`} className="text-destructive" data-skill-issue={issues.find(i => i.startsWith('description'))}>{descriptionError}</p>}
        </div>
      </fieldset>
      <section aria-labelledby={`${id}-rules`} className="flex flex-col gap-1" data-skill-rules={rules.join(' ')} data-skill-rules-default={byDefault ? '' : undefined}>
        <h3 id={`${id}-rules`} className="font-medium">{t('specs.skills.rules.title')}</h3>
        <p className="text-foreground/65">{t('specs.skills.rules.hint')}</p>
        <p data-skill-rules-text="">
          {rules.length === 0
            ? t('specs.skills.rules.none')
            : t(byDefault ? 'specs.skills.rules.byDefault' : 'specs.skills.rules.tied', { kinds: formatList(rules.map(action => t(SKILL_RULE_KEYS[action].label)), { locale }) })}
        </p>
        {(fm.unknownRules?.length ?? 0) > 0 && (
          <p className="text-destructive" data-skill-issue="rules_unknown">{t('specs.skills.rules.unknown', { values: formatList(fm.unknownRules ?? [], { locale }) })}</p>
        )}
        {canEdit && (
          <SecondaryButton className="self-start" onClick={() => setRulesOpen(true)} data-skill-rules-open="">
            {t('specs.skills.rules.change')}
          </SecondaryButton>
        )}
      </section>
      {rulesOpen && canEdit && (
        <SkillRulesDialog
          current={rules}
          failure={failure}
          onClose={() => setRulesOpen(false)}
          onSave={next => {
            if (!rulesToWrite(next, rules, fm.unknownRules) || write({ rules: next })) setRulesOpen(false)
          }}
        />
      )}
    </section>
  )
}

/** SSK-2.2: the Writing rules dialog: a checkbox for each kind of writing; Save writes the chosen ones (none: `rules: []`). */
function SkillRulesDialog({ current, failure, onClose, onSave }: { current: readonly SkillRuleActionName[]; failure: string | null; onClose(): void; onSave(rules: SkillRuleActionName[]): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [chosen, setChosen] = useState<ReadonlySet<SkillRuleActionName>>(() => new Set(current))
  const toggle = (action: SkillRuleActionName, on: boolean) =>
    setChosen(before => {
      const next = new Set(before)
      if (on) next.add(action)
      else next.delete(action)
      return next
    })
  return (
    <SettingsDialog
      name="skill-rules"
      title={t('specs.skills.rules.dialogTitle')}
      description={t('specs.skills.rules.dialogIntro')}
      onClose={onClose}
      onSubmit={() => onSave(rulesInOrder(chosen))}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" data-skill-rules-save="">{t('specs.skills.rules.save')}</PrimaryButton>
        </>
      }
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.skills.rules.legend')}</legend>
        {SKILL_RULE_ACTIONS.map((action, i) => (
          <div key={action} className="flex items-start gap-2">
            <input
              type="checkbox"
              id={`${id}-${action}`}
              className="mt-1"
              autoFocus={i === 0}
              checked={chosen.has(action)}
              aria-describedby={`${id}-${action}-hint`}
              onChange={event => toggle(action, event.target.checked)}
              data-skill-rule={action}
            />
            <div className="flex flex-col">
              <label htmlFor={`${id}-${action}`} className="text-label-sm">{t(SKILL_RULE_KEYS[action].label)}</label>
              <span id={`${id}-${action}-hint`} className="text-label-sm text-foreground/65">{t(SKILL_RULE_KEYS[action].hint)}</span>
            </div>
          </div>
        ))}
      </fieldset>
      {failure && (
        <div data-skill-rules-failure={failure}>
          <Notice>{t(failure)}</Notice>
        </div>
      )}
    </SettingsDialog>
  )
}
