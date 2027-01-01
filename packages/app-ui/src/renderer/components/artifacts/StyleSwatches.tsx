/**
 * The Style row in the Make something new dialog for slides, designs and dashboards (ART-58, #295).
 *
 * "Auto" (the default) lets the agent choose a style from the subject; a swatch names one of the
 * twelve design styles, and the new chat's note asks the agent to keep it (`artifactStyle`,
 * `artifactQuickstartTurnNote`). It is a radio group: the arrow keys move between swatches, and
 * each swatch is named by its style. The agent picks the template itself, from the request.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import { DESIGN_STYLES, getDesignStyle, type DesignStyleId } from '@nexgile/shared/artifacts/design-styles'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import { cn } from '@/lib/utils'
import { useTheme } from '@/hooks/useTheme'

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
      <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(76px, 1fr))' }}>
        {options.map(option => {
          const style = option === 'auto' ? undefined : getDesignStyle(option)
          const c = style ? (isDark ? style.dark : style.light) : undefined
          const label = style ? style.name : t('artifacts.makeNew.styleAuto')
          return (
            <label
              key={option}
              className={cn(
                'group relative flex cursor-pointer flex-col gap-1 rounded-md border border-default p-1 text-label-sm text-secondary hover:bg-fill-hover',
                'has-[:checked]:border-accent has-[:checked]:bg-accent/10 has-[:checked]:font-medium has-[:checked]:text-foreground has-[:checked]:ring-1 has-[:checked]:ring-inset has-[:checked]:ring-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent',
              )}
              title={style ? `${style.name}: ${builtIn(style.mood)}` : autoLabel ?? t('artifacts.makeNew.styleAutoHint')}
              data-testid={`artifacts-style-${option}`}
            >
              <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} className="sr-only" />
              <span aria-hidden className="flex h-7 overflow-hidden rounded-sm border border-default" style={c ? { background: c.paper } : undefined}>
                {c ? (
                  <>
                    <span className="flex flex-1 items-center pl-1.5 text-[0.6875rem] font-semibold" style={{ color: c.ink, fontFamily: `"${style!.fonts.display}", sans-serif` }}>Aa</span>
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
