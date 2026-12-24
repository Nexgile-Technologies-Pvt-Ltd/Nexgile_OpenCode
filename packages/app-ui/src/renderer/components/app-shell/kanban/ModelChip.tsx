import { getModelById } from '@config/models'
import { getProviderIcon, providerIconClass } from '@/lib/provider-icons'
import { cn } from '@/lib/utils'

interface ModelChipProps {
  /** Model id, e.g. 'claude-opus-4-7'. */
  model: string
  /** Show the short name ("Haiku") instead of the full display name ("Haiku 4.5"). */
  short?: boolean
  className?: string
}

/**
 * Read-only neutral chip: provider brand icon + model name. Reuses the centralized
 * model registry (`@config/models`) and provider icon map so it can't drift
 * from the real model metadata.
 */
export function ModelChip({ model, short = false, className }: ModelChipProps) {
  // A Pi backend's ids carry `pi/` ("pi/deepseek-v4-pro"): the name and the registry use the model's own id
  const id = model.startsWith('pi/') ? model.slice(3) : model
  // A model the registry knows: its name and brand icon. Any other: its id as written (as the chat's
  // own model line shows it) and the neutral dot, never another brand's icon
  const known = getModelById(id)
  const iconUrl = known ? getProviderIcon(known.provider) : null
  const label = known ? (short ? known.shortName : known.name) : id

  return (
    <span
      className={cn(
        'inline-flex h-5 min-w-0 items-center gap-1 rounded-xs bg-fill-hover px-1.5 text-label-sm text-secondary',
        className
      )}
    >
      {iconUrl ? (
        <img src={iconUrl} alt="" className={cn('size-3 shrink-0 rounded-[2px]', providerIconClass(iconUrl))} aria-hidden />
      ) : (
        <span className="size-1.5 shrink-0 rounded-full bg-current text-tertiary" aria-hidden />
      )}
      <span className="min-w-0 truncate">{label}</span>
    </span>
  )
}
