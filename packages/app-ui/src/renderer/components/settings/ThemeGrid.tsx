import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import { resolveTheme, resolveThemeRoleInput, type ThemeFile, type ThemeOverrides } from '@config/theme'
import { backgroundIsDark, deriveThemeRoles } from '@config/theme-roles'

export interface ColorThemeOption {
  value: string
  label: string
  theme?: ThemeFile
}

interface ThemeGridProps {
  options: ColorThemeOption[]
  value: string
  onValueChange: (value: string) => void
  mode: 'light' | 'dark'
  overrides?: ThemeOverrides | null
  loading: boolean
}

function previewColors(theme: ThemeFile | undefined, dark: boolean, overrides?: ThemeOverrides | null) {
  try {
    const resolved = resolveTheme(theme ?? null, overrides)
    const scenic = resolved.mode === 'scenic' && !!resolved.backgroundImage
    const input = resolveThemeRoleInput(resolved, dark || scenic)
    const { vars } = deriveThemeRoles(input, backgroundIsDark(input.background) ? 'dark' : 'light')
    return {
      navigator: vars['--surface-navigator'],
      text: vars['--text'],
      accent: vars['--accent-solid'],
    }
  } catch {
    return {
      navigator: 'var(--surface-navigator)',
      text: 'var(--text)',
      accent: 'var(--accent-solid)',
    }
  }
}

export function ThemeGrid({ options, value, onValueChange, mode, overrides, loading }: ThemeGridProps) {
  const { t } = useTranslation()
  const choices = useMemo(() => options.map(option => {
    const modes = option.theme?.supportedModes
    const darkOnly = modes?.length === 1 && modes[0] === 'dark'
    return { ...option, darkOnly, colors: previewColors(option.theme, mode === 'dark' || darkOnly, overrides) }
  }), [options, mode, overrides])

  return (
    <div
      role="group"
      aria-label={t('settings.appearance.colorTheme')}
      aria-busy={loading}
      className="grid min-w-0 gap-1.5 rounded-xl border border-border bg-raised p-1.5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))' }}
    >
      {choices.map(({ value: id, label, darkOnly, colors }) => {
        const selected = id === value
        return (
          <button
            key={id}
            type="button"
            aria-pressed={selected}
            onClick={() => onValueChange(id)}
            className={cn(
              'flex min-h-10 min-w-0 items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left text-label-sm font-medium text-foreground',
              'transition-colors duration-micro focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-solid',
              selected ? 'border-accent-solid bg-fill-selected' : 'border-border hover:bg-fill-hover'
            )}
          >
            <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
            {darkOnly && <span className="rounded-full bg-fill-hover px-2 py-0.5 text-xs font-normal text-secondary">{t('settings.appearance.dark')}</span>}
            {selected ? <Check aria-hidden className="size-4 shrink-0 text-accent-solid" strokeWidth={2.5} /> : !darkOnly && (
              <span aria-hidden className="flex shrink-0 items-center -space-x-1.5">
                {[colors.navigator, colors.text, colors.accent].map((color, index) => (
                  <span key={index} className="size-4 rounded-full border border-border ring-1 ring-raised" style={{ backgroundColor: color }} />
                ))}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
