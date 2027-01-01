/**
 * NewSpecDialog — the Specs panel's "+" (KR-66).
 *
 * Asks Feature or Bug (and for a feature, Requirements-First or Design-First with a High-Level
 * or Low-Level design), a name and a short description, then creates the spec folder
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
import { BUGFIX_AGENT_ID, QUICK_SPEC_AGENT_ID } from '@nexgile/shared/agents'
import { cn } from '@/lib/utils'
import type { SpecType } from '@nexgile/shared/specs/types'
import { SpecTypeToggle } from './SpecTypeToggle'
import { SpecFlowPicker, type FeatureSpecFlow } from './SpecFlowPicker'
import type { DesignLevel } from '@nexgile/shared/specs/flows'
import type { SpecNewVariant } from '@nexgile/shared/slash-commands'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

export interface NewSpecDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  /** Working directory of the project the spec goes into (the active session's) */
  workingDirectory?: string
  /** Name to start with (`/spec new <name>`, MSH-09) */
  initialName?: string
  /** `/spec new <name> <variant>`: the flow to start with (quick, bugfix, design-first, requirements-first) */
  initialVariant?: SpecNewVariant
  /** `/spec new <name> [variant] <what it is about>`: the description to start with */
  initialDescription?: string
}

/** The first prompt of a new spec's session: write its documents, one at a time. */
export function buildWriteSpecPrompt(
  t: (key: string, options?: Record<string, unknown>) => string,
  specName: string,
  type: SpecType,
  request: string,
  flow: FeatureSpecFlow = 'requirements-first',
  designLevel: DesignLevel = 'high-level',
): string {
  const mention = `[spec:${specName}]`
  // the prompt's sentence ends after the request, which often brings its own full stop
  request = request.replace(/[.。\s]+$/, '')
  if (type === 'bugfix') return t('specs.prompt.writeBugfix', { mention, request })
  if (flow === 'quick') return t('specs.prompt.writeQuick', { mention, request })
  if (flow === 'design-first') {
    const level = designLevel === 'low-level' ? t('specs.designLevel.lowLevel') : t('specs.designLevel.highLevel')
    return t('specs.prompt.writeFeatureDesignFirst', { mention, request, level })
  }
  return t('specs.prompt.writeFeature', { mention, request })
}

export function NewSpecDialog({ open, onOpenChange, workspaceId, workingDirectory, initialName, initialVariant, initialDescription }: NewSpecDialogProps) {
  const { t } = useTranslation()
  const startSpecSession = useStartSpecSession()
  const [type, setType] = React.useState<SpecType>('feature')
  const [flow, setFlow] = React.useState<FeatureSpecFlow>('requirements-first')
  const [designLevel, setDesignLevel] = React.useState<DesignLevel>('high-level')
  const [name, setName] = React.useState('')
  const [description, setDescription] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const nameRef = React.useRef<HTMLInputElement>(null)

  useRegisterModal(open, () => onOpenChange(false))

  React.useEffect(() => {
    if (!open) return
    setType(initialVariant === 'bugfix' ? 'bugfix' : 'feature')
    setFlow(initialVariant === 'quick' || initialVariant === 'design-first' ? initialVariant : 'requirements-first')
    setDesignLevel('high-level')
    setName(initialName ?? '')
    setDescription(initialDescription ?? '')
    setSubmitting(false)
    const timer = setTimeout(() => nameRef.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [open, initialName, initialVariant, initialDescription])

  const canSubmit = name.trim().length > 0 && !submitting

  const sameOpening = useSameOpening(open)
  const handleSubmit = async () => {
    if (!canSubmit) return
    setSubmitting(true)
    const isThisOne = sameOpening()
    try {
      const spec = await window.electronAPI.createSpec(workspaceId, {
        name: name.trim(),
        type,
        description: description.trim() || undefined,
        // Requirements-First or Design-First (E5-2); bug specs always use the bugfix flow
        ...(type === 'feature' ? { flow, ...(flow === 'design-first' ? { designLevel } : {}) } : {}),
        workingDirectory,
      })
      if (isThisOne()) onOpenChange(false)
      await startSpecSession({
        prompt: buildWriteSpecPrompt(t, spec.name, type, description.trim() || name.trim(), flow, designLevel),
        workingDirectory,
        // Bug specs are written by the Bug Fix agent (E5-5), Quick Specs by the Quick Spec agent (E5-6)
        ...(type === 'bugfix' ? { agentId: BUGFIX_AGENT_ID } : type === 'feature' && flow === 'quick' ? { agentId: QUICK_SPEC_AGENT_ID } : {}),
      })
    } catch (err) {
      toast.error(t('specs.createFailed'), {
        description: err instanceof Error ? err.message : undefined,
      })
      if (isThisOne()) setSubmitting(false)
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
          <SavingFields saving={submitting} className="space-y-3">
          <SpecTypeToggle value={type} onChange={setType} />
          {type === 'feature' && (
            <SpecFlowPicker flow={flow} designLevel={designLevel} onFlowChange={setFlow} onDesignLevelChange={setDesignLevel} />
          )}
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
          </SavingFields>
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
