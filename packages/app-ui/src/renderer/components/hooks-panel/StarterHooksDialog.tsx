/**
 * StarterHooksDialog — the starter hook gallery (E7-6, KR-93).
 *
 * Lists ready-made hooks by category (security scan, translation sync, test
 * coverage, Figma check, …). "Add" writes the starter as a hook file in the
 * workspace or the global hook folder, through the same save as the hook form;
 * a starter already added there shows "Added" and opens its hook instead. Each
 * card can show the hook file it adds.
 */

import * as React from 'react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Check, Plus } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useRegisterModal } from '@/context/ModalContext'
import { navigate, routes } from '@/lib/navigate'
import { hostIsWindows } from '@/lib/platform'
import {
  STARTER_HOOK_CATEGORIES,
  STARTER_HOOKS,
  starterHookDefinition,
  type StarterHook,
} from '@nexgile/shared/hooks/gallery'
import type { HookFileScope } from '@nexgile/shared/hooks/types'
import { useHooksList } from './useHooksList'
import { hookActionTypeName, hookEventLabel, hookMatcherText } from './hook-format'

export interface StarterHooksDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workspaceId: string
  workingDirectory?: string
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err)
}

export function StarterHooksDialog({ open, onOpenChange, workspaceId, workingDirectory }: StarterHooksDialogProps) {
  const { t } = useTranslation()
  useRegisterModal(open, () => onOpenChange(false))
  const [scope, setScope] = useState<HookFileScope>('project')
  const [adding, setAdding] = useState<string | null>(null)
  const [shown, setShown] = useState<string | null>(null)
  const { data, reload } = useHooksList(open ? workspaceId : null, workingDirectory)
  // Hook commands run where the host runs commands (the runner in the web app, WEB-12): its shell spelling
  const platform = hostIsWindows ? 'win32' : 'posix'

  const added = useMemo(
    () => new Set((data?.hooks ?? []).filter(h => h.scope === scope).map(h => h.id)),
    [data, scope],
  )

  const openHook = (id: string) => {
    onOpenChange(false)
    navigate(routes.view.hooks(scope, id))
  }

  const add = async (starter: StarterHook) => {
    if (adding) return
    setAdding(starter.id)
    try {
      const saved = await window.electronAPI.saveHook(
        workspaceId,
        { scope, id: starter.id, hook: starterHookDefinition(starter, platform), createOnly: true },
        workingDirectory,
      )
      await reload()
      toast.success(t('hooks.gallery.addedToast', { name: saved.hook.name }), {
        action: { label: t('hooks.gallery.open'), onClick: () => navigate(routes.view.hooks(saved.scope, saved.id)) },
      })
    } catch (err) {
      toast.error(t('hooks.gallery.addFailed'), { description: errorText(err) })
    } finally {
      setAdding(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{t('hooks.gallery.title')}</DialogTitle>
          <DialogDescription>{t('hooks.gallery.description')}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <label htmlFor="starter-hooks-location" className="text-label-sm font-medium text-secondary">{t('hooks.form.location')}</label>
          <Select value={scope} onValueChange={(v) => setScope(v as HookFileScope)}>
            <SelectTrigger id="starter-hooks-location" aria-label={t('hooks.form.location')} className="w-auto min-w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="z-floating-menu">
              <SelectItem value="project">{t('hooks.form.locationWorkspace')}</SelectItem>
              <SelectItem value="global">{t('hooks.form.locationGlobal')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <ScrollArea className="max-h-[60vh] -mx-1 px-1">
          <div className="space-y-4 pb-1">
            {STARTER_HOOK_CATEGORIES.map(category => {
              const starters = STARTER_HOOKS.filter(s => s.category === category)
              if (starters.length === 0) return null
              const label = t(`hooks.gallery.category.${category}`)
              return (
                <section key={category} aria-label={label}>
                  <h3 className="pb-1.5 text-label-sm font-semibold text-secondary">{label}</h3>
                  <ul className="space-y-2">
                    {starters.map(starter => {
                      const name = t(`hooks.gallery.starter.${starter.id}.name`, { defaultValue: starter.hook.name })
                      const isAdded = added.has(starter.id)
                      const definition = starterHookDefinition(starter, platform)
                      const matcher = hookMatcherText(definition.matcher)
                      return (
                        <li key={starter.id} aria-label={name} className="rounded-md bg-raised p-3 shadow-elev-1">
                          <div className="flex items-start gap-3">
                            <div className="min-w-0 flex-1">
                              <p className="text-label font-medium text-foreground">{name}</p>
                              <p className="mt-0.5 text-label-sm text-secondary">
                                {t(`hooks.gallery.starter.${starter.id}.description`, { defaultValue: starter.hook.description ?? '' })}
                              </p>
                              <p className="mt-1 text-label-sm text-tertiary">
                                {[
                                  hookEventLabel(definition.trigger),
                                  hookActionTypeName(definition.action.type),
                                  definition.confirm ? t('hooks.detail.confirmYes') : null,
                                ].filter(Boolean).join(' · ')}
                              </p>
                              {matcher && <p className="mt-0.5 truncate font-mono text-[0.71875rem] text-tertiary" title={matcher}>{matcher}</p>}
                              {starter.requires && (
                                <p className="mt-1 text-label-sm text-secondary">
                                  {t('hooks.gallery.requires', { what: t(`hooks.gallery.starter.${starter.id}.requires`, { defaultValue: starter.requires }) })}
                                </p>
                              )}
                              <button
                                type="button"
                                className="mt-1 text-label-sm text-accent hover:underline"
                                aria-expanded={shown === starter.id}
                                onClick={() => setShown(shown === starter.id ? null : starter.id)}
                              >
                                {shown === starter.id ? t('hooks.gallery.hideFile') : t('hooks.gallery.showFile')}
                              </button>
                              {shown === starter.id && (
                                <pre className="mt-1.5 max-h-48 overflow-auto rounded-sm bg-background p-2 font-mono text-[0.6875rem] leading-[1rem] text-secondary whitespace-pre-wrap break-words select-text">
                                  {data?.starterHooksJson?.[starter.id]
                                    ? `// hooks.json\n${JSON.stringify(data.starterHooksJson[starter.id], null, 2)}`
                                    : JSON.stringify({ version: 1, ...definition }, null, 2)}
                                </pre>
                              )}
                            </div>
                            {isAdded ? (
                              <Button size="sm" variant="ghost" onClick={() => openHook(starter.id)} aria-label={t('hooks.gallery.addedLabel', { name })}>
                                <Check />
                                {t('hooks.gallery.added')}
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={adding !== null || !data}
                                onClick={() => void add(starter)}
                                aria-label={t('hooks.gallery.addLabel', { name })}
                              >
                                <Plus />
                                {t('hooks.gallery.add')}
                              </Button>
                            )}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )
            })}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}
