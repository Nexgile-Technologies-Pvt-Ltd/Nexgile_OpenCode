/**
 * Templates and styles in the gallery (ART-58, #295).
 *
 * - `ArtifactTemplatesRow`: the gallery's **Templates** section. It can be folded, and whether it is
 *   folded is remembered. It has a category filter and a card for each designed template (ART-53),
 *   with a picture of the page, its name, what it is for and its style.
 * - A card opens `TemplateStartDialog`: "What should it be about?", a **Style** row ("Auto" or one
 *   of the twelve styles), and **Start**. Start opens a chat that names the template and the style
 *   (`artifactTemplate`, `artifactStyle`), so the agent reads that template first
 *   (`artifactQuickstartTurnNote`).
 * - `StyleSwatches`: the Style row, shared with the Make something new dialog for slides, designs
 *   and dashboards. It is a radio group: the arrow keys move between swatches, and each swatch is
 *   named by its style.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Sparkles } from 'lucide-react'
import { DESIGN_STYLES, getDesignStyle, type DesignStyleId } from '@nexgile/shared/artifacts/design-styles'
import { DESIGN_TEMPLATES, DESIGN_TEMPLATE_CATEGORIES, type DesignTemplate, type DesignTemplateCategory } from '@nexgile/shared/artifacts/design-templates'
import { navigate, routes } from '@/lib/navigate'
import * as storage from '@/lib/local-storage'
import { cn } from '@/lib/utils'
import { useTheme } from '@/hooks/useTheme'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

/** Each template's picture (light, 640 × 400), written by rendering the template once. */
const THUMBS = import.meta.glob('../../assets/template-thumbs/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const thumbOf = (id: string): string | undefined => THUMBS[`../../assets/template-thumbs/${id}.webp`]

/** The Style row's value: `auto` lets the agent choose from the subject. */
export type StyleChoice = 'auto' | DesignStyleId

/** The style a choice sends, if any. */
export const styleParam = (choice: StyleChoice): DesignStyleId | undefined => (choice === 'auto' ? undefined : choice)

/** The Style row: Auto, then a swatch for each design style (paper, accent and second accent, in the app's theme). */
export function StyleSwatches({ value, onChange, autoLabel }: { value: StyleChoice; onChange: (value: StyleChoice) => void; autoLabel?: string }) {
  const { t } = useTranslation()
  const { isDark } = useTheme()
  const name = React.useId()
  const options: StyleChoice[] = ['auto', ...DESIGN_STYLES.map(s => s.id)]
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0" data-testid="artifacts-style-swatches">
      <legend className="mb-1.5 p-0 text-label font-medium">{t('artifacts.makeNew.style')}</legend>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-1.5">
        {options.map(option => {
          const style = option === 'auto' ? undefined : getDesignStyle(option)
          const c = style ? (isDark ? style.dark : style.light) : undefined
          const label = style ? style.name : t('artifacts.makeNew.styleAuto')
          return (
            <label
              key={option}
              className={cn(
                'group relative flex cursor-pointer flex-col gap-1 rounded-md border border-default p-1 text-label-sm text-secondary hover:bg-fill-hover',
                'has-[:checked]:border-accent has-[:checked]:bg-accent/10 has-[:checked]:font-medium has-[:checked]:text-foreground has-[:checked]:shadow-[inset_0_0_0_1px_var(--accent)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent',
              )}
              title={style ? `${style.name}: ${style.mood}` : autoLabel ?? t('artifacts.makeNew.styleAutoHint')}
              data-testid={`artifacts-style-${option}`}
            >
              <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} className="sr-only" />
              <span aria-hidden className="flex h-7 overflow-hidden rounded-sm border border-default" style={c ? { background: c.paper } : undefined}>
                {c ? (
                  <>
                    <span className="flex flex-1 items-center pl-1.5 text-[11px] font-semibold" style={{ color: c.ink, fontFamily: `"${style!.fonts.display}", sans-serif` }}>Aa</span>
                    <span className="w-2.5" style={{ background: c.accent }} />
                    <span className="w-1.5" style={{ background: c.accent2 }} />
                  </>
                ) : (
                  <span className="flex flex-1 items-center justify-center bg-sunken text-secondary"><Sparkles className="size-3.5" /></span>
                )}
              </span>
              <span className="truncate text-center">{label}</span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

/** The categories that have templates, in the catalog's order. */
const CATEGORIES = DESIGN_TEMPLATE_CATEGORIES.filter(c => DESIGN_TEMPLATES.some(t => t.category === c.id))

/** The gallery's Templates section: a category filter and a card per template. */
export function ArtifactTemplatesRow({ projectId, className }: { projectId?: string; className?: string }) {
  const { t } = useTranslation()
  const [collapsed, setCollapsed] = React.useState(() => storage.get<boolean>(storage.KEYS.artifactsTemplatesCollapsed, false))
  const [category, setCategory] = React.useState<DesignTemplateCategory | 'all'>('all')
  const [picked, setPicked] = React.useState<DesignTemplate | null>(null)
  const { isDark } = useTheme()
  const listId = React.useId()
  const toggle = () => {
    setCollapsed(value => {
      storage.set(storage.KEYS.artifactsTemplatesCollapsed, !value)
      return !value
    })
  }
  const shown = DESIGN_TEMPLATES.filter(template => category === 'all' || template.category === category)
  return (
    <section className={cn('flex min-w-0 flex-col gap-2', className)} aria-labelledby={`${listId}-heading`} data-testid="artifacts-templates">
      <div className="flex min-w-0 items-center gap-2">
        <h2 id={`${listId}-heading`} className="m-0 shrink-0">
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!collapsed}
            aria-controls={listId}
            className="-ml-1 inline-flex items-center gap-1 rounded-sm px-1 text-label-sm font-medium text-secondary outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent"
            data-testid="artifacts-templates-toggle"
          >
            {t('artifacts.templates.title')}
            <ChevronDown aria-hidden className={cn('size-3.5 transition-transform', collapsed && '-rotate-90')} />
          </button>
        </h2>
        {!collapsed && (
          <div role="group" aria-label={t('artifacts.templates.categories')} className="flex min-w-0 gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {[{ id: 'all' as const, label: t('artifacts.templates.all') }, ...CATEGORIES.map(c => ({ id: c.id, label: t(`artifacts.templates.category.${c.id}`) }))].map(c => (
              <button
                key={c.id}
                type="button"
                aria-pressed={category === c.id}
                onClick={() => setCategory(c.id)}
                className="shrink-0 rounded-full border border-default px-2 py-0.5 text-label-sm text-secondary outline-none hover:bg-fill-hover aria-pressed:border-accent aria-pressed:bg-accent/10 aria-pressed:text-foreground focus-visible:ring-2 focus-visible:ring-accent"
                data-testid={`artifacts-templates-category-${c.id}`}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {!collapsed && (
        <ul id={listId} className="m-0 flex list-none gap-2.5 overflow-x-auto p-0 pb-1.5" data-testid="artifacts-templates-cards">
          {shown.map(template => {
            const style = getDesignStyle(template.style)!
            const thumb = thumbOf(template.id)
            return (
              <li key={template.id} className="w-52 shrink-0">
                <button
                  type="button"
                  onClick={() => setPicked(template)}
                  className="group flex h-full w-full flex-col overflow-hidden rounded-lg border border-default bg-background text-left outline-none transition-colors hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent"
                  aria-label={t('artifacts.templates.open', { name: template.name, useFor: template.useFor })}
                  data-testid={`artifacts-template-${template.id}`}
                >
                  <span className="block aspect-[16/10] w-full overflow-hidden border-b border-default bg-sunken">
                    {thumb && <img src={thumb} alt="" loading="lazy" draggable={false} className="block size-full object-cover object-top transition-transform group-hover:scale-[1.02]" />}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5 p-2">
                    <span className="truncate text-label font-medium text-foreground">{template.name}</span>
                    <span className="line-clamp-2 text-label-sm text-tertiary">{template.useFor}</span>
                    <span className="mt-1 inline-flex items-center gap-1.5 text-label-sm text-secondary">
                      <span aria-hidden className="size-2.5 rounded-full" style={{ background: (isDark ? style.dark : style.light).accent }} />
                      {style.name}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {picked && <TemplateStartDialog key={picked.id} template={picked} projectId={projectId} onClose={() => setPicked(null)} />}
    </section>
  )
}

/** A template card's sheet: what it should be about, its style, Start. */
function TemplateStartDialog({ template, projectId, onClose }: { template: DesignTemplate; projectId?: string; onClose: () => void }) {
  const { t } = useTranslation()
  const [prompt, setPrompt] = React.useState('')
  const [style, setStyle] = React.useState<StyleChoice>('auto')
  const thumb = thumbOf(template.id)
  const start = () => {
    const input = prompt.trim()
    if (!input) return
    onClose()
    const chosen = styleParam(style)
    navigate(routes.action.newSession({
      input,
      send: true,
      artifactType: 'html',
      artifactTemplate: template.id,
      ...(chosen ? { artifactStyle: chosen } : {}),
      ...(projectId ? { project: projectId } : {}),
    }))
  }
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className="sm:max-w-xl" data-testid="artifacts-template-dialog" data-template={template.id}>
        <DialogHeader>
          <DialogTitle>{template.name}</DialogTitle>
          <DialogDescription>{t('artifacts.templates.dialogDescription', { useFor: template.useFor })}</DialogDescription>
        </DialogHeader>
        <form
          className="flex min-w-0 flex-col gap-3"
          onSubmit={event => {
            event.preventDefault()
            start()
          }}
        >
          {thumb && <img src={thumb} alt="" className="block h-40 w-full rounded-md border border-default object-cover object-top" />}
          <label className="flex flex-col gap-1.5">
            <span className="text-label font-medium">{t('artifacts.makeNew.aboutLabel')}</span>
            <Textarea
              autoFocus
              rows={3}
              value={prompt}
              onChange={event => setPrompt(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                  event.preventDefault()
                  start()
                }
              }}
              placeholder={t('artifacts.templates.placeholder')}
              data-testid="artifacts-template-prompt"
            />
          </label>
          <StyleSwatches value={style} onChange={setStyle} autoLabel={t('artifacts.templates.styleAutoHint', { style: getDesignStyle(template.style)!.name })} />
          <DialogFooter className="mt-1">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={!prompt.trim()} data-testid="artifacts-template-start">
              {t('artifacts.makeNew.start')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
