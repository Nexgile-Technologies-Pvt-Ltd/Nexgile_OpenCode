/**
 * GRN-9: the project's writing standard for requirements documents, at the top of the Templates tab of its settings.
 * Every project member reads it; project admins and owners change it (`project.manage`):
 *
 * - **Requirement IDs**: numbered (`Requirement 3`, criteria `3.1`), as before, or stable (`REQ-CHK-003`, criteria
 *   `AC-CHK-003.1`): an ID that never changes, and a new requirement takes the next free number.
 * - **Language** (LNG-3): what new specs and system design documents start in and the agent writes them in. A document
 *   that says or shows its own language keeps it.
 * - **Sections**: a Terminology section before the requirements, and a Behaviour and rules section after them.
 *
 * - **Sources** (TRC-7): whether every requirement needs a source; a requirement without one is then a warning.
 *
 * New specs' requirements and the agent's Draft and Refine follow it; documents already written keep their IDs and
 * sections, and a project's own requirements template is used as it is. Saving reloads the built-in requirements
 * template on the tab (`onSaved`), which follows the standard, and tells this tab's Insert requirement and checks.
 *
 * Save and Discard turn themselves off once nothing is left to save; when one of them had the focus, the focus goes to
 * Save if it is on again (a failed save) or else to the chosen ID style, so a keyboard user stays in the section.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { REQUIREMENT_ID_STYLES, SPEC_LANGUAGES, type SpecProjectDetail, type WritingStandard } from '@nexgile/platform-client'
import { EARS_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { LOCKED, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { saveSettings } from '../../settings/merge-settings'
import { useFlag } from '../../shell/flags'
import { useStable } from '../../shell/use-stable'
import { rememberStandard } from '../checks/id-style'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { BothChanged } from '../components/SavedMeanwhile'
import { fieldsOfBoth, withTheirs } from '../edit-version'
import { useAnswerOrder } from '../hooks/answer-order'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { projectAllows } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'

type Loaded = { status: 'loading' } | { status: 'ready'; value: WritingStandard } | { status: 'error'; problem: SpecsProblem }

const ID_STYLE_KEYS: Record<WritingStandard['requirementIds'], { label: string; hint: string }> = {
  numbered: { label: 'specs.project.writingStandard.ids.numbered', hint: 'specs.project.writingStandard.ids.numberedHint' },
  stable: { label: 'specs.project.writingStandard.ids.stable', hint: 'specs.project.writingStandard.ids.stableHint' },
}

const SECTION_KEYS = {
  terminology: { label: 'specs.project.writingStandard.sections.terminology', hint: 'specs.project.writingStandard.sections.terminologyHint' },
  behaviourRules: { label: 'specs.project.writingStandard.sections.behaviourRules', hint: 'specs.project.writingStandard.sections.behaviourRulesHint' },
} as const

export function sameStandard(a: WritingStandard, b: WritingStandard): boolean {
  return a.requirementIds === b.requirementIds && a.terminology === b.terminology && a.behaviourRules === b.behaviourRules && a.language === b.language && (a.sourceRequired === true) === (b.sourceRequired === true)
}

export function WritingStandardSettings({
  orgId,
  project,
  client,
  onSaved,
  onNotAllowed: tellNotAllowed,
}: {
  orgId: string
  project: Pick<SpecProjectDetail, 'id' | 'allowed'>
  client: SpecsClient
  onSaved?(standard: WritingStandard): void
  onNotAllowed(): void
}) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const editable = projectAllows(project, 'project.manage')
  const sourcesOn = useFlag('specs.requirement_sources', orgId)
  const coverageOn = useFlag('specs.source_coverage', orgId) && sourcesOn
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const order = useAnswerOrder()
  /** Unsaved choices; null while they are the saved ones. */
  const [draft, setDraft] = useState<WritingStandard | null>(null)
  /** This person and somebody else chose another language since. */
  const [bothLanguages, setBothLanguages] = useState(false)
  const [busy, setBusy] = useState(false)
  useUnsavedSettings(draft !== null && !busy)
  const onNotAllowed = useStable(tellNotAllowed)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [saved, setSaved] = useState(false)
  const sectionRef = useRef<HTMLElement>(null)
  const saveRef = useRef<HTMLButtonElement>(null)
  /** Set when Save or Discard had the focus and turned off: once the controls are on again, the focus comes back. */
  const [refocus, setRefocus] = useState(false)

  useEffect(() => {
    if (!refocus || busy) return
    setRefocus(false)
    // a button that is locked keeps the focus, and counts as lost
    if (!isFocusLost()) return
    const target = saveRef.current?.matches(LOCKED) === false ? saveRef.current : sectionRef.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')
    target?.focus()
  }, [refocus, busy])

  const failed = useCallback(
    (error: unknown) => {
      const found = specsProblem(error)
      if (found.notAllowed) onNotAllowed()
      return found
    },
    [onNotAllowed],
  )

  const load = useCallback(async () => {
    const counts = order.ask()
    setLoaded({ status: 'loading' })
    try {
      const value = await client.call('specs.writingStandard.get', { params: { orgId, projectId: project.id } })
      if (counts()) setLoaded({ status: 'ready', value })
    } catch (error) {
      const problem = failed(error)
      setLoaded((now) => (now.status === 'ready' ? now : { status: 'error', problem }))
    }
  }, [client, failed, order, orgId, project.id])

  useEffect(() => {
    void load()
  }, [load])

  /** Somebody else saved it: it is shown, with what this person chose and has not saved. */
  const follow = async () => {
    const counts = order.ask()
    try {
      const now = await client.call('specs.writingStandard.get', { params: { orgId, projectId: project.id } })
      if (!counts()) return
      setLoaded({ status: 'ready', value: now })
      rememberStandard(project.id, now)
      if (draft && loaded.status === 'ready' && fieldsOfBoth(loaded.value, now, draft).includes('language')) setBothLanguages(true)
      setDraft((mine) => {
        if (mine === null || loaded.status !== 'ready') return mine
        const both = { ...now, ...withTheirs(loaded.value, now, mine) }
        return sameStandard(both, now) ? null : both
      })
      if (loaded.status === 'ready' && !sameStandard(loaded.value, now)) onSaved?.(now)
    } catch {
      // what is on the screen stays
    }
  }
  useChangedSettings(orgId, project.id, ['specs.writing_standard.updated'], () => void follow())

  if (loaded.status === 'loading') return <SkeletonRows rows={3} />
  if (loaded.status === 'error') return <SpecsProblemNotice problem={loaded.problem} onRetry={() => void load()} />

  const { value } = loaded
  const current = draft ?? value
  const dirty = !sameStandard(current, value)

  function change(next: Partial<WritingStandard>) {
    const wanted = { ...current, ...next }
    setDraft(sameStandard(wanted, value) ? null : wanted)
    if (wanted.language === value.language) setBothLanguages(false)
    setSaved(false)
    setProblem(null)
  }

  const focusInSection = () => document.activeElement !== null && sectionRef.current?.contains(document.activeElement) === true

  async function save() {
    if (busy || !dirty) return
    const body = current
    const hadFocus = focusInSection()
    setBusy(true)
    setProblem(null)
    setSaved(false)
    try {
      const answer = await saveSettings(body, value, (standard, expected) => client.call('specs.writingStandard.put', { params: { orgId, projectId: project.id }, body: { ...standard, expected } }))
      order.changed()
      setLoaded({ status: 'ready', value: answer })
      rememberStandard(project.id, answer)
      // a choice changed while the save ran stays unsaved
      setBothLanguages(false)
      setDraft((now) => (now === null || sameStandard(now, body) || sameStandard(now, answer) ? null : now))
      setSaved(true)
      onSaved?.(answer)
    } catch (error) {
      setProblem(failed(error))
    } finally {
      setBusy(false)
      if (hadFocus) setRefocus(true)
    }
  }

  const disabled = !editable || busy
  return (
    <section ref={sectionRef} aria-labelledby={`${id}-title`} className={`${PROJECT_SETTINGS_SECTION} grid gap-4 @2xl:grid-cols-2`} data-writing-standard="" data-writing-standard-ids={loaded.value.requirementIds} data-writing-standard-language={loaded.value.language}>
      <div className="col-span-full flex flex-col gap-1">
        <h3 id={`${id}-title`} className="text-label font-semibold">{t('specs.project.writingStandard.title')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.project.writingStandard.description')}</p>
      </div>
      {!editable && <div className="col-span-full"><Notice tone="info">{who('specs.project.writingStandard.readOnly')}</Notice></div>}
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={disabled}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.project.writingStandard.ids.label')}</legend>
        {REQUIREMENT_ID_STYLES.map((style) => (
          <label key={style} className="flex items-start gap-2 rounded-lg border border-border bg-raised p-2.5 text-label-sm has-[:checked]:border-accent has-[:checked]:bg-accent-tint">
            <input
              type="radio"
              name={`${id}-ids`}
              value={style}
              checked={current.requirementIds === style}
              onChange={() => change({ requirementIds: style })}
              aria-describedby={`${id}-ids-${style}`}
              className="mt-0.5 size-4 shrink-0 accent-accent-solid"
              data-writing-standard-id-style={style}
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{t(ID_STYLE_KEYS[style].label)}</span>
              <span id={`${id}-ids-${style}`} className="text-foreground/70">{t(ID_STYLE_KEYS[style].hint)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={disabled}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.project.writingStandard.sections.label')}</legend>
        {(['terminology', 'behaviourRules'] as const).map((key) => (
          <label key={key} className="flex items-start gap-2 rounded-lg border border-border bg-raised p-2.5 text-label-sm has-[:checked]:border-accent has-[:checked]:bg-accent-tint">
            <input
              type="checkbox"
              checked={current[key]}
              onChange={(event) => change({ [key]: event.target.checked })}
              aria-describedby={`${id}-section-${key}`}
              className="mt-0.5 size-4 shrink-0 accent-accent-solid"
              data-writing-standard-section={key}
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{t(SECTION_KEYS[key].label)}</span>
              <span id={`${id}-section-${key}`} className="text-foreground/70">{t(SECTION_KEYS[key].hint)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {coverageOn && (
        <fieldset className="col-span-full flex min-w-0 flex-col gap-2" disabled={disabled}>
          <legend className="mb-1 text-label-sm font-medium">{t('specs.project.writingStandard.sources.label')}</legend>
          <label className="flex items-start gap-2 rounded-lg border border-border bg-raised p-2.5 text-label-sm has-[:checked]:border-accent has-[:checked]:bg-accent-tint">
            <input
              type="checkbox"
              checked={current.sourceRequired === true}
              onChange={(event) => change({ sourceRequired: event.target.checked })}
              aria-describedby={`${id}-source-required`}
              className="mt-0.5 size-4 shrink-0 accent-accent-solid"
              data-writing-standard-source-required=""
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{t('specs.project.writingStandard.sources.required')}</span>
              <span id={`${id}-source-required`} className="text-foreground/70">{t('specs.project.writingStandard.sources.requiredHint')}</span>
            </span>
          </label>
        </fieldset>
      )}
      <fieldset className="col-span-full flex min-w-0 flex-col gap-2" disabled={disabled} aria-describedby={`${id}-language-hint`}>
        <legend className="mb-1 text-label-sm font-medium">{t('specs.project.writingStandard.language.label')}</legend>
        <div className="grid gap-2 @sm:grid-cols-3">
          {SPEC_LANGUAGES.map((language) => (
            <label key={language} className="flex items-center gap-2 rounded-lg border border-border bg-raised p-2.5 text-label-sm has-[:checked]:border-accent has-[:checked]:bg-accent-tint">
              <input
                type="radio"
                name={`${id}-language`}
                value={language}
                checked={current.language === language}
                onChange={() => change({ language })}
                className="size-4 shrink-0 accent-accent-solid"
                data-writing-standard-language-choice={language}
              />
              <span lang={language} className="font-medium">{EARS_LANGUAGES[language].name}</span>
            </label>
          ))}
        </div>
        {bothLanguages && draft && draft.language !== value.language && <BothChanged fields={[[t('specs.project.writingStandard.language.label'), EARS_LANGUAGES[value.language].name]]} />}
        <p id={`${id}-language-hint`} className="text-label-sm text-foreground/70">{t('specs.project.writingStandard.language.hint')}</p>
      </fieldset>
      <div className="col-span-full empty:-mt-4" aria-live="polite">
        {saved && <Notice tone="info">{t('specs.project.writingStandard.saved')}</Notice>}
        <SpecsProblemNotice problem={problem} />
      </div>
      {editable && (
        <div className="col-span-full flex flex-wrap gap-2">
          <PrimaryButton ref={saveRef} onClick={() => void save()} disabled={busy || !dirty} data-writing-standard-save="">
            {busy ? t('specs.project.writingStandard.saving') : t('specs.project.writingStandard.save')}
          </PrimaryButton>
          <SecondaryButton
            onClick={() => {
              if (focusInSection()) setRefocus(true)
              setDraft(null)
              setBothLanguages(false)
              setProblem(null)
            }}
            disabled={busy || !dirty}
            data-writing-standard-discard=""
          >
            {t('specs.project.writingStandard.discard')}
          </SecondaryButton>
        </div>
      )}
    </section>
  )
}
