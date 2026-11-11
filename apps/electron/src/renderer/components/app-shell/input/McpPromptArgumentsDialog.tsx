/**
 * McpPromptArgumentsDialog (MCP-08, #173): asks for an MCP prompt's arguments before it runs.
 *
 * Opens when a prompt with arguments is chosen in the `/` menu, and when a typed
 * `/mcp__<server>__<prompt>` is sent without a required argument (the draft stays in the
 * composer). One field per declared argument, with its description; Run stays off until
 * every required one has a value. Run sends the prompt: the host fetches its messages from
 * the server and they become the message the model reads.
 *
 * Mirrors the Coding Agent's argument check (`mcpPromptsNotice`), which keeps the message
 * and says what is missing; a desktop app can ask for the values directly.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Puzzle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { mcpPromptCommandName } from '@nexgile/shared/slash-commands/mcp-prompts'
import type { McpPromptGroup } from '@nexgile/shared/protocol'

export type McpPromptEntry = McpPromptGroup['prompts'][number]

export interface McpPromptArgumentsRequest {
  sourceSlug: string
  sourceName: string
  prompt: McpPromptEntry
  /** Values already typed after the command */
  values: Record<string, string>
}

export interface McpPromptArgumentsDialogProps {
  request: McpPromptArgumentsRequest | null
  onCancel: () => void
  onRun: (values: Record<string, string>) => void
}

export function McpPromptArgumentsDialog({ request, onCancel, onRun }: McpPromptArgumentsDialogProps) {
  const { t } = useTranslation()
  const [values, setValues] = React.useState<Record<string, string>>({})
  const idPrefix = React.useId()
  const firstEmptyRef = React.useRef<HTMLInputElement | null>(null)
  React.useEffect(() => {
    setValues(request?.values ?? {})
  }, [request])

  const specs = request?.prompt.arguments ?? []
  const missing = specs.filter(spec => spec.required && !values[spec.name]?.trim())
  const command = request ? `/${mcpPromptCommandName(request.sourceSlug, request.prompt.name)}` : ''

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    // React events cross portals: the composer's own form must not see this submit
    event.stopPropagation()
    if (!request || missing.length > 0) return
    const filled: Record<string, string> = {}
    for (const spec of specs) {
      const value = values[spec.name]?.trim()
      if (value) filled[spec.name] = value
    }
    onRun(filled)
  }

  return (
    <Dialog open={!!request} onOpenChange={(open) => { if (!open) onCancel() }}>
      <DialogContent
        className="sm:max-w-[480px]"
        data-testid="mcp-prompt-arguments-dialog"
        onOpenAutoFocus={(event) => {
          // The first argument still to fill; after the composer has placed its caret
          event.preventDefault()
          setTimeout(() => firstEmptyRef.current?.focus(), 30)
        }}
      >
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Puzzle className="size-4 text-secondary" aria-hidden />
              <span className="font-mono">{command}</span>
            </DialogTitle>
            <DialogDescription>
              {[request?.prompt.description ?? request?.prompt.title, request ? t('slash.mcpPrompt.fromServer', { server: request.sourceName }) : null].filter(Boolean).join(' · ')}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            {specs.map((spec) => {
              const id = `${idPrefix}-${spec.name}`
              const firstEmpty = spec === (specs.find(s => !request?.values[s.name]) ?? specs[0])
              return (
                <div key={spec.name} className="flex flex-col gap-1">
                  <label htmlFor={id} className="text-label-sm font-medium">
                    {spec.name}
                    {spec.required
                      ? <span className="ml-1 text-caption font-normal text-tertiary">{t('slash.mcpPrompt.required')}</span>
                      : <span className="ml-1 text-caption font-normal text-tertiary">{t('slash.mcpPrompt.optional')}</span>}
                  </label>
                  <Input
                    id={id}
                    value={values[spec.name] ?? ''}
                    onChange={(e) => setValues(current => ({ ...current, [spec.name]: e.target.value }))}
                    ref={firstEmpty ? firstEmptyRef : undefined}
                    aria-required={spec.required || undefined}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  {spec.description && <p className="m-0 text-caption text-tertiary">{spec.description}</p>}
                </div>
              )
            })}
          </div>
          {missing.length > 0 && (
            <p className="m-0 text-caption text-tertiary" data-testid="mcp-prompt-missing">
              {t('slash.mcpPrompt.missing', { arguments: missing.map(spec => spec.name).join(', ') })}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onCancel}>{t('slash.mcpPrompt.cancel')}</Button>
            <Button type="submit" disabled={missing.length > 0}>{t('slash.mcpPrompt.run')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
