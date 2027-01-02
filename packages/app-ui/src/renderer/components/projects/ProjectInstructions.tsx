/**
 * Instructions on a project's page (PRJ-02, issue #204): the standing text every new
 * session in the project receives in its system prompt. Stored as the project's
 * `details`.
 *
 * - At most 16,000 characters: the counter turns into a message saying how much to
 *   remove, and Save stays off (the storage layer refuses it too).
 * - Somebody else who saves meanwhile is not written over, and what was typed stays (`useMeanwhile`).
 * - While empty, **Start from the template** fills in five headings to complete.
 *
 * The limit, the template and the messages follow the Nexgile Coding Agent's
 * Instructions page.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { LayoutTemplate } from 'lucide-react'
import { toast } from 'sonner'
import {
  PROJECT_INSTRUCTIONS_MAX,
  buildInstructionsTemplate,
  instructionsOverBy,
} from '@nexgile/shared/projects/instructions'
import { Info_Section } from '@/components/info'
import { Button } from '@/components/ui/button'
import { ChangedMeanwhile } from '@/components/ui/changed-meanwhile'
import { Textarea } from '@/components/ui/textarea'
import { useMeanwhile } from '@/hooks/useMeanwhile'
import { bothTexts, isChangedMeanwhile } from '@/lib/meanwhile'
import { cn } from '@/lib/utils'

interface ProjectInstructionsSectionProps {
  workspaceId: string
  projectSlug: string
  /** The saved instructions (`details`). */
  saved: string
  readOnly?: boolean
}

const sameInstructions = (a: string, b: string): boolean => a.trim() === b.trim()

/** Strip Electron's "Error invoking remote method 'x': Error:" prefix. */
function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
}

export function ProjectInstructionsSection({ workspaceId, projectSlug, saved, readOnly }: ProjectInstructionsSectionProps) {
  const { t, i18n } = useTranslation()
  const id = React.useId()
  const [draft, setDraft] = React.useState(saved)
  const [saving, setSaving] = React.useState(false)
  // A colleague or a thread saves while somebody types: an untouched text follows, a typed one stays and is told
  const meanwhile = useMeanwhile({ of: projectSlug, now: saved, draft, setDraft, same: sameInstructions, merge: bothTexts })

  const over = instructionsOverBy(draft)
  const dirty = draft.trim() !== saved.trim()
  const number = (n: number) => n.toLocaleString(i18n.resolvedLanguage)

  const useTemplate = React.useCallback(() => {
    setDraft(buildInstructionsTemplate((part, kind) =>
      kind === 'heading'
        ? t(`projectInstructions.template.${part}`)
        : t(`projectInstructions.template.${part}Hint`)))
  }, [t])

  const save = React.useCallback(async () => {
    if (over > 0) return
    setSaving(true)
    const saved = meanwhile.sending()
    try {
      // An empty text is stored as no instructions (sent as one: what is undefined does not arrive, and the old ones would stay).
      await window.electronAPI.updateProject(workspaceId, projectSlug, { details: draft.trim() ? draft : '' }, { details: meanwhile.begun ?? '' })
      saved()
      toast.success(t('projectInstructions.saved'))
    } catch (err) {
      if (isChangedMeanwhile(err)) toast.warning(t('changedMeanwhile.refused'))
      else toast.error(t('projectInstructions.saveFailed', { error: cleanError(err) }))
    } finally {
      setSaving(false)
    }
  }, [over, workspaceId, projectSlug, draft, meanwhile, t])

  return (
    <Info_Section
      title={t('projectInstructions.title')}
      description={t('projectInstructions.hint')}
      actions={
        !readOnly && !draft.trim() ? (
          <Button size="md" variant="secondary" onClick={useTemplate} title={t('projectInstructions.templateHint')}>
            <LayoutTemplate className="size-3.5" />
            {t('projectInstructions.useTemplate')}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-2 px-3.5 py-3.5">
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={14}
          // Long text scrolls inside the box, so the count and the Save button stay in view.
          className="max-h-[50vh] overflow-y-auto"
          readOnly={readOnly}
          aria-label={t('projectInstructions.title')}
          aria-invalid={over > 0}
          aria-describedby={`${id}-count`}
          placeholder={t('projectInstructions.placeholder')}
        />
        {!readOnly && <ChangedMeanwhile meanwhile={meanwhile} text={text => text} filePath="instructions.md" />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            id={`${id}-count`}
            className={cn('text-label-sm tabular-nums', over > 0 ? 'text-destructive' : 'text-tertiary')}
            role={over > 0 ? 'alert' : undefined}
          >
            {over > 0
              ? t('projectInstructions.tooLong', { max: number(PROJECT_INSTRUCTIONS_MAX), over: number(over) })
              : t('projectInstructions.count', { count: number(draft.length), max: number(PROJECT_INSTRUCTIONS_MAX) })}
          </div>
          {!readOnly && (
            <div className="flex items-center gap-2">
              {dirty && (
                <Button variant="ghost" onClick={() => setDraft(saved)} disabled={saving}>
                  {t('common.cancel')}
                </Button>
              )}
              <Button variant="primary" onClick={() => { void save() }} disabled={saving || !dirty || over > 0 || meanwhile.theirs !== null}>
                {saving ? t('common.saving') : t('common.save')}
              </Button>
            </div>
          )}
        </div>
        <p className="text-label-sm text-tertiary">{t('projectInstructions.newSessionsOnly')}</p>
      </div>
    </Info_Section>
  )
}
