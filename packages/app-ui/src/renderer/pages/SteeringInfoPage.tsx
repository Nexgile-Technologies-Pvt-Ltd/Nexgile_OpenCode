/**
 * SteeringInfoPage — one steering file (E6-1).
 *
 * Shows where the file lives and its content, and lets the user change the
 * inclusion mode, file pattern (fileMatch) and description, edit the body, and
 * delete the file. The `#[[file:]]` / `#[[folder:]]` references in the body are
 * listed with whether each one resolves (E6-3). Saving writes the front matter and body back to the file. An agent, a pull
 * or a colleague who changes it meanwhile is not written over, and what was typed stays (`useMeanwhile`).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Building2, Compass, Globe, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Page, Info_Section, Info_Table, Info_Alert } from '@/components/info'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useRegisterModal } from '@/context/ModalContext'
import { getFileManagerName } from '@/lib/platform'
import { navigateFromHere, routes } from '@/lib/navigate'
import { STEERING_INCLUSIONS, useInclusionLabel } from '@/components/app-shell/SteeringListPanel'
import type { SteeringFile, SteeringFileInput, SteeringInclusion, SteeringScope } from '../../shared/types'
import { ChangedMeanwhile } from '@/components/ui/changed-meanwhile'
import { useMeanwhile } from '@/hooks/useMeanwhile'
import { unlessTypedOn } from '@/hooks/useTypedOn'
import { bothFields, isChangedMeanwhile } from '@/lib/meanwhile'
import { useRoleAllows } from '@/host'

interface SteeringInfoPageProps {
  workspaceId: string
  workingDirectory?: string | null
  scope: SteeringScope
  name: string
}

interface Draft {
  inclusion: SteeringInclusion
  pattern: string
  description: string
  body: string
  /** The rule as its file has it: what a save says that it began from. */
  stored?: SteeringFileInput
}

function draftOf(file: SteeringFile): Draft {
  return {
    inclusion: file.inclusion,
    pattern: (file.fileMatchPattern ?? []).join(', '),
    description: file.description ?? '',
    body: file.body,
    stored: { name: file.name, inclusion: file.inclusion, fileMatchPattern: file.fileMatchPattern, description: file.description, body: file.body },
  }
}

const NO_DRAFT: Draft = { inclusion: 'always', pattern: '', description: '', body: '' }

const patternsOf = (pattern: string): string[] => pattern.split(',').map(p => p.trim()).filter(Boolean)

/** What Save sends. */
function inputOf(name: string, draft: Draft): SteeringFileInput {
  return {
    name,
    inclusion: draft.inclusion,
    ...(draft.inclusion === 'fileMatch' ? { fileMatchPattern: patternsOf(draft.pattern) } : {}),
    ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
    body: draft.body,
  }
}

const bothDrafts = (begun: Draft, mine: Draft, theirs: Draft): Draft | null => bothFields(begun, mine, theirs, ['body'])

function sameDraft(a: Draft, b: Draft): boolean {
  return a.inclusion === b.inclusion && a.pattern.trim() === b.pattern.trim() && a.description.trim() === b.description.trim() && a.body.trim() === b.body.trim() // the file begins and ends its own way
}

/** The rule as lines, for "Show the difference". */
const ruleText = (draft: Draft, inclusionLabel: (inclusion: SteeringInclusion) => string): string =>
  [[inclusionLabel(draft.inclusion), draft.inclusion === 'fileMatch' ? draft.pattern : ''].filter(Boolean).join(': '), draft.description, '', draft.body].join('\n')

export default function SteeringInfoPage({ workspaceId, workingDirectory, scope, name }: SteeringInfoPageProps) {
  const { t } = useTranslation()
  const inclusionLabel = useInclusionLabel()
  // Every workspace is local (issue #7), so the files can always be opened here
  const canRevealLocally = true
  const [file, setFile] = React.useState<SteeringFile | null>(null)
  const [draft, setDraft] = React.useState<Draft | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  /** Somebody deleted the file while it was open: what was typed stays, and can be put back. */
  const [isGone, setGone] = React.useState(false)
  const [opening, setOpening] = React.useState(0)
  const meanwhile = useMeanwhile<Draft>({
    of: opening, now: file && !isGone ? draftOf(file) : null,
    draft: draft ?? NO_DRAFT, setDraft, same: sameDraft, merge: bothDrafts,
  })

  const dirty = !!file && !!draft && (isGone || !sameDraft(draft, draftOf(file)))
  const dirtyRef = React.useRef(dirty)
  dirtyRef.current = dirty

  const load = React.useCallback(async (initial: boolean) => {
    try {
      const loaded = await window.electronAPI.getSteering(workspaceId, workingDirectory ?? null, scope, name)
      if (loaded || initial || !dirtyRef.current) {
        setFile(loaded)
        setGone(false)
      } else {
        setGone(true)
      }
      if (initial || !loaded) setDraft(now => (loaded ? draftOf(loaded) : dirtyRef.current ? now : null))
      if (initial) setOpening(now => now + 1)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (initial) setLoading(false)
    }
  }, [workspaceId, workingDirectory, scope, name])

  React.useEffect(() => {
    setLoading(true)
    void load(true)
    const unsubscribe = window.electronAPI.onSteeringChanged?.((changedWorkspaceId) => {
      if (changedWorkspaceId === workspaceId) void load(false)
    })
    return () => unsubscribe?.()
  }, [load, workspaceId])

  const update = (patch: Partial<Draft>) => setDraft(d => (d ? { ...d, ...patch } : d))

  const missingPattern = draft?.inclusion === 'fileMatch' && !draft.pattern.trim()
  const missingDescription = draft?.inclusion === 'auto' && !draft.description.trim()

  const handleSave = async () => {
    if (!file || !draft || missingPattern || missingDescription) return
    setSaving(true)
    const ownSaved = meanwhile.sending()
    try {
      const input = inputOf(file.name, draft)
      const saved = meanwhile.begun
        ? await window.electronAPI.saveSteering(workspaceId, workingDirectory ?? null, scope, file.name, input, meanwhile.begun.stored)
        : await window.electronAPI.createSteering(workspaceId, workingDirectory ?? null, scope, input)
      setFile(saved)
      setGone(false)
      // What was typed since the press stays
      setDraft(unlessTypedOn<Draft | null>(draft, draftOf(saved)))
      ownSaved()
      toast.success(t('steering.saved', { name: saved.name }))
    } catch (err) {
      if (isChangedMeanwhile(err)) {
        toast.warning(t('changedMeanwhile.refused'))
        void load(false)
        return
      }
      toast.error(t('steering.saveFailed'), { description: err instanceof Error ? err.message : undefined })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!file) return
    const goFromHere = navigateFromHere()
    try {
      await window.electronAPI.deleteSteering(workspaceId, workingDirectory ?? null, scope, file.name)
      setConfirmDelete(false)
      toast.success(t('steering.deleted', { name: file.name }))
      goFromHere(routes.view.steering())
    } catch (err) {
      toast.error(t('steering.deleteFailed'), { description: err instanceof Error ? err.message : undefined })
    }
  }

  const handleReveal = async () => {
    if (!file || !canRevealLocally) return
    try {
      await window.electronAPI.showInFolder(file.path)
    } catch (err) {
      toast.error(t('toast.failedToReveal', { fileManager: getFileManagerName() }), {
        description: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const mayWrite = useRoleAllows('steering:save')
  const mayDelete = useRoleAllows('steering:delete')
  // Team steering (managed settings, #79) is set by the organization: read-only here.
  const isTeams = file?.scope === 'team'
  const readOnly = isTeams || !mayWrite

  return (
    <Info_Page
      loading={loading}
      error={error ?? undefined}
      empty={!file && !loading && !error ? t('steering.notFound') : undefined}
    >
      <Info_Page.Header
        actions={file && !isTeams && mayDelete ? (
          <Button variant="danger" size="sm" onClick={() => setConfirmDelete(true)} aria-label={t('steering.deleteFile')}>
            <Trash2 className="size-3.5" />
            {t('common.delete')}
          </Button>
        ) : undefined}
      />

      {file && draft && (
        <Info_Page.Content>
          <Info_Page.Hero
            avatar={
              <div className="flex size-full items-center justify-center bg-fill-hover text-secondary">
                {file.scope === 'team' ? <Building2 className="size-4" /> : file.scope === 'global' ? <Globe className="size-4" /> : <Compass className="size-4" />}
              </div>
            }
            title={file.name}
            tagline={file.description ?? inclusionLabel(file.inclusion)}
          />

          {isTeams && (
            <Info_Alert variant="info" data-testid="steering-team-readonly">
              <Info_Alert.Title>{t('steering.teamReadOnlyTitle')}</Info_Alert.Title>
              <Info_Alert.Description>{t('steering.teamReadOnlyDescription')}</Info_Alert.Description>
            </Info_Alert>
          )}
          {file.overridden && (
            <Info_Alert variant="warning">
              <Info_Alert.Title>{t('steering.overriddenTitle')}</Info_Alert.Title>
              <Info_Alert.Description>{t('steering.overriddenDescription')}</Info_Alert.Description>
            </Info_Alert>
          )}
          {file.frontMatterWarning && (
            <Info_Alert variant="warning">
              <Info_Alert.Description>{file.frontMatterWarning}</Info_Alert.Description>
            </Info_Alert>
          )}

          <Info_Section title={t('steering.settings')}>
            <Info_Table>
              <Info_Table.Row label={t('steering.field.scope')}>{t(`steering.scope.${file.scope}`)}</Info_Table.Row>
              <Info_Table.Row label={t('common.location')}>
                {file.managedInline ? (
                  <span className="font-mono text-mono-ui [overflow-wrap:anywhere]">{t('steering.teamInlineLocation')}</span>
                ) : (
                <button
                  onClick={handleReveal}
                  className="-my-1 cursor-pointer rounded-xs py-1 text-left font-mono text-mono-ui [overflow-wrap:anywhere] hover:underline"
                >
                  {file.path}
                </button>
                )}
              </Info_Table.Row>
              <Info_Table.Row label={t('steering.reference')}>
                <span className="font-mono text-mono-ui">#{file.name}</span>
              </Info_Table.Row>
              <Info_Table.Row label={t('steering.field.inclusion')}>
                <div className="flex flex-col gap-1">
                  <Select value={draft.inclusion} disabled={readOnly} onValueChange={(v) => update({ inclusion: v as SteeringInclusion })}>
                    <SelectTrigger aria-label={t('steering.field.inclusion')} className="w-full max-w-56"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {STEERING_INCLUSIONS.map(mode => (
                        <SelectItem key={mode} value={mode}>{inclusionLabel(mode)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span className="text-label-sm text-tertiary">{t(`steering.inclusionHelp.${draft.inclusion}`)}</span>
                </div>
              </Info_Table.Row>
              {draft.inclusion === 'fileMatch' && (
                <Info_Table.Row label={t('steering.field.pattern')}>
                  <Input
                    value={draft.pattern}
                    onChange={(e) => update({ pattern: e.target.value })}
                    placeholder="src/**/*.ts"
                    readOnly={readOnly}
                    aria-label={t('steering.field.pattern')}
                    aria-invalid={missingPattern || undefined}
                    aria-describedby={missingPattern ? 'steering-pattern-missing' : undefined}
                  />
                  {missingPattern && <p id="steering-pattern-missing" className="mt-1 text-label-sm text-destructive">{t('steering.patternMissing')}</p>}
                </Info_Table.Row>
              )}
              <Info_Table.Row label={t('steering.field.description')}>
                <Input
                  value={draft.description}
                  onChange={(e) => update({ description: e.target.value })}
                  placeholder={t('steering.descriptionPlaceholder')}
                  readOnly={readOnly}
                  aria-label={t('steering.field.description')}
                  aria-invalid={missingDescription || undefined}
                  aria-describedby={missingDescription ? 'steering-description-missing' : undefined}
                />
                {missingDescription && <p id="steering-description-missing" className="mt-1 text-label-sm text-destructive">{t('steering.descriptionMissing')}</p>}
              </Info_Table.Row>
            </Info_Table>
          </Info_Section>

          <Info_Section
            title={t('steering.field.content')}
            actions={readOnly ? undefined :
              <Button
                variant="primary"
                size="sm"
                onClick={handleSave}
                disabled={!dirty || saving || missingPattern || missingDescription || meanwhile.theirs !== null}
                aria-label={t('steering.saveFile')}
              >
                {t('common.save')}
              </Button>
            }
          >
            <div className="px-3.5 py-3">
              {!readOnly && !saving && <ChangedMeanwhile meanwhile={meanwhile} text={value => ruleText(value, inclusionLabel)} className="mb-3" />}
              <Textarea
                value={draft.body}
                onChange={(e) => update({ body: e.target.value })}
                rows={16}
                readOnly={readOnly}
                className="min-h-64 font-mono text-mono-ui"
                aria-label={t('steering.field.content')}
              />
              <p className="mt-1.5 text-label-sm text-tertiary">{t('steering.contentHelp')}</p>
            </div>
          </Info_Section>

          {file.references && file.references.length > 0 && (
            <Info_Section title={t('steering.fileReferences')}>
              <Info_Table>
                {file.references.map((ref, index) => (
                  <Info_Table.Row key={`${ref.kind}:${ref.target}:${index}`} label={t(`steering.referenceKind.${ref.kind}`)}>
                    <div className="flex min-w-0 items-center gap-2" data-steering-reference={ref.target}>
                      <span className="font-mono text-mono-ui [overflow-wrap:anywhere]">{ref.target}</span>
                      {ref.repository ? (
                        // RPO-1: its file is in another repository, not missing from this checkout
                        <span className="text-label-sm text-tertiary [overflow-wrap:anywhere]" data-steering-reference-repository={ref.repository}>
                          {t('steering.referenceOtherRepository', { repository: ref.repository })}
                        </span>
                      ) : (
                        <span className={ref.found && !ref.ignored && !ref.outside ? 'text-label-sm text-success' : 'text-label-sm text-destructive'}>
                          {!ref.found ? t('steering.referenceMissing') : ref.outside ? t('steering.referenceOutside') : ref.ignored ? t('steering.referenceIgnored') : t('steering.referenceFound')}
                        </span>
                      )}
                    </div>
                  </Info_Table.Row>
                ))}
              </Info_Table>
            </Info_Section>
          )}
        </Info_Page.Content>
      )}

      <DeleteSteeringDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        name={file?.name ?? name}
        onConfirm={handleDelete}
      />
    </Info_Page>
  )
}

function DeleteSteeringDialog({ open, onOpenChange, name, onConfirm }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  name: string
  onConfirm: () => void
}) {
  const { t } = useTranslation()
  useRegisterModal(open, () => onOpenChange(false))
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[400px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('steering.deleteConfirm', { name })}</DialogTitle>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
          <Button variant="danger-solid" onClick={onConfirm}>{t('common.delete')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
