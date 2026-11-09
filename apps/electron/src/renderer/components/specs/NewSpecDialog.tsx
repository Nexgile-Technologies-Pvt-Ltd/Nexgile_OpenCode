/**
 * NewSpecDialog — the Specs panel's "+" (KR-66).
 *
 * Asks Feature or Bug, a name and a short description, then creates the spec folder
 * (`.nexgile/specs/<name>/` with its starter documents) and starts a new session with the
 * Spec agent whose first prompt asks it to write the spec's documents.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Bug, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { useRegisterModal } from '@/context/ModalContext'
import { useStartSpecSession } from '@/hooks/useStartSpecSession'
import { BUGFIX_AGENT_ID } from '@nexgile/shared/agents'
import { cn } from '@/lib/utils'
import type { SpecType } from '@nexgile/shared/specs/types'
import { SpecTypeToggle } from './SpecTypeToggle'

export interface NewSpecDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  /** Working directory of the project the spec goes into (the active session's) */
  workingDirectory?: string
}

/** The first prompt of a new spec's session: write its documents, one at a time. */
export function buildWriteSpecPrompt(
  t: (key: string, options?: Record<string, unknown>) => string,
  specName: string,
  type: SpecType,
  request: string,
): string {
  const mention = `[spec:${specName}]`
  return type === 'bugfix'
    ? t('specs.prompt.writeBugfix', { mention, request })
    : t('specs.prompt.writeFeature', { mention, request })
}

export function NewSpecDialog({ open, onOpenChange, workspaceId, workingDirectory }: NewSpecDialogProps) {
  const { t } = useTranslation()
  const startSpecSession = useStartSpecSession()
  const [type, setType] = React.useState<SpecType>('feature')
  const [name, setName] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const nameRef = React.useRef<HTMLInputElement>(null)

  useRegisterModal(open, () => onOpenChange(false))

  React.useEffect(() => {
    if (!open) return
    setType('feature')
    setName('')
    setDescription('')
    setSubmitting(false)
    const timer = setTimeout(() => nameRef.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [open])

  const canSubmit = name.trim().length > 0 && !submitting

  const handleSubmit = async () => {
    if (!canSubmit) return
    setSubmitting(true)
    try {
      const spec = await window.electronAPI.createSpec(workspaceId, {
        name: name.trim(),
        type,
        description: description.trim() || undefined,
        workingDirectory,
      })
      onOpenChange(false)
      await startSpecSession({
        prompt: buildWriteSpecPrompt(t, spec.name, type, description.trim() || name.trim()),
        workingDirectory,
        // Bug specs are written by the Bug Fix agent (E5-5)
        ...(type === 'bugfix' ? { agentId: BUGFIX_AGENT_ID } : {}),
      })
    } catch (err) {
      toast.error(t('specs.createFailed'), {
        description: err instanceof Error ? err.message : undefined,
      })
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{t('specs.newSpec')}</DialogTitle>
          <DialogDescription>{t('specs.newSpecDescription')}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            void handleSubmit()
          }}
        >
          <SpecTypeToggle value={type} onChange={setType} />
          <Input
            ref={nameRef}
            aria-label={t('specs.nameLabel')}
            placeholder={type === 'bugfix' ? t('specs.namePlaceholderBug') : t('specs.namePlaceholderFeature')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Textarea
            aria-label={t('specs.descriptionLabel')}
            placeholder={type === 'bugfix' ? t('specs.descriptionPlaceholderBug') : t('specs.descriptionPlaceholderFeature')}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="min-h-20"
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={!canSubmit}>
              {t('specs.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Small icon for a spec type (list rows, toggles). */
export function SpecTypeIcon({ type, className }: { type: SpecType; className?: string }) {
  return type === 'bugfix'
    ? <Bug className={cn('size-4 shrink-0', className)} aria-hidden />
    : <Sparkles className={cn('size-4 shrink-0', className)} aria-hidden />
}
