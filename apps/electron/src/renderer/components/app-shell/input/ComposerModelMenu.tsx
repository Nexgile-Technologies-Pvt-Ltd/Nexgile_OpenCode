import * as React from 'react'
import { useAllowedModels } from '@/hooks/useManagedSettings'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Check, ChevronDown, Image as ImageIcon, Sparkles } from 'lucide-react'
import { Spinner, Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import * as storage from '@/lib/local-storage'
import { cn } from '@/lib/utils'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuSub,
} from '@/components/ui/dropdown-menu'
import {
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
  StyledDropdownMenuSubTrigger,
  StyledDropdownMenuSubContent,
} from '@/components/ui/styled-dropdown'
import { ConnectionIcon } from '@/components/icons/ConnectionIcon'
import { ANTHROPIC_MODELS, getModelShortName, type ModelDefinition } from '@config/models'
import { isCompatProvider, modelSupportsImages, type LlmConnectionWithStatus } from '@config/llm-connections'
import { thinkingLevelsForModel, getThinkingLevelNameKey, recommendedThinkingLevel, type ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import { withContext1MEntries } from '@config/context-1m'
import { useExtendedContext } from '@/hooks/useExtendedContext'
import { AUTO_MODEL_ID, isAutoModel } from '@nexgile/shared/agent/model-router'
import { stripPiPrefixForDisplay } from './model-picker-helpers'
import { useModelVisionToggle, type ToggleModelVision } from './useModelVisionToggle'
import type { ModelPickerState } from './useModelPickerState'
import type { getContextDisplay, getContextDisplayLabels } from './context-display'
import { COMPOSER_CHIP } from './composer-styles'

const MENU_GROUP_LABEL = 'px-2 pt-2 pb-1 text-label-sm font-medium text-tertiary select-none'
const ITEM_NAME = 'text-label font-medium'
const ITEM_DESCRIPTION = 'text-label-sm text-tertiary'

interface ComposerModelMenuProps {
  /** What useModelPickerState worked out for `currentModel` on its connection (the host's call) */
  state: ModelPickerState
  /** Opened from outside (the project chat's `/model`, `/effort`); absent: it opens on its own */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  connectionUnavailable: boolean
  currentModel: string
  isEmptySession: boolean
  onModelChange: (model: string, connection?: string) => void
  onConnectionChange?: (connectionSlug: string) => void
  /** The host's vision toggle (the chat shares one with its image warning); absent: its own */
  onToggleVision?: ToggleModelVision
  thinkingLevel: ThinkingLevel
  onThinkingLevelChange?: (level: ThinkingLevel) => void
  contextDisplay: ReturnType<typeof getContextDisplay>
  contextLabels: ReturnType<typeof getContextDisplayLabels>
  isCompacting?: boolean
  /** The chip's test id (the project chat's chips; the chat's has none) */
  testId?: string
}

/** Per-model image-input toggle (pi_compat connections only). */
function VisionToggle({ visionOn, onToggle }: { visionOn: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const label = visionOn ? t('chat.modelPicker.supportsImagesOn') : t('chat.modelPicker.supportsImagesOff')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          aria-label={label}
          className="pointer-events-auto inline-flex cursor-pointer items-center justify-center rounded-sm p-1 opacity-100 hover:bg-fill-hover"
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onToggle()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              e.stopPropagation()
              onToggle()
            }
          }}
        >
          <ImageIcon className={cn('size-3.5', visionOn ? 'text-foreground' : 'text-tertiary')} />
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** Distinct model ids of a list: Auto is offered only when there is more than one to choose from. */
function countModels(models: Array<ModelDefinition | string>): number {
  return new Set(models.map(m => typeof m === 'string' ? m : m.id)).size
}

/** "Auto": the model is picked per request from the connection's models (agent/model-router.ts). */
function AutoModelItem({ selected, onSelect }: { selected: boolean; onSelect: () => void }) {
  const { t } = useTranslation()
  return (
    <>
      <StyledDropdownMenuItem onSelect={onSelect} className="flex cursor-pointer items-center justify-between py-1.5">
        <div className="text-left">
          <div className={cn(ITEM_NAME, 'flex items-center gap-1.5')}>
            <Sparkles className="size-3.5 shrink-0 text-tertiary" />
            {t('chat.modelPicker.auto')}
          </div>
          <div className={ITEM_DESCRIPTION}>{t('chat.modelPicker.autoDesc')}</div>
        </div>
        {selected && <Check className="ml-3 size-4 shrink-0 text-secondary" />}
      </StyledDropdownMenuItem>
      <StyledDropdownMenuSeparator className="my-1" />
    </>
  )
}

/**
 * Desktop model picker (mockup "Opus 5.5 ⌄" chip): the one model chip of the app. The chat's
 * box (FreeFormInput) and the project chat's (its coordinator, a thread before it starts) render
 * it with what `useModelPickerState` worked out: the four picker modes, vision toggles, thinking
 * level and context footer are the same everywhere.
 */
export function ComposerModelMenu({
  state,
  open: openProp,
  onOpenChange: onOpenChangeProp,
  connectionUnavailable,
  currentModel,
  isEmptySession,
  onModelChange,
  onConnectionChange,
  onToggleVision: onToggleVisionProp,
  thinkingLevel,
  onThinkingLevelChange,
  contextDisplay,
  contextLabels,
  isCompacting,
  testId,
}: ComposerModelMenuProps) {
  const {
    llmConnections,
    effectiveConnection,
    effectiveConnectionDetails,
    currentConnectionDetails,
    connectionsByProvider,
    connectionDefaultModel,
    pickerMode,
    currentModelDisplayName,
    availableModels,
    thinkingDisabled,
  } = state
  const ownVisionToggle = useModelVisionToggle()
  const onToggleVision = onToggleVisionProp ?? ownVisionToggle
  const [ownOpen, setOwnOpen] = React.useState(false)
  const open = openProp ?? ownOpen
  const onOpenChange = onOpenChangeProp ?? setOwnOpen
  const { t } = useTranslation()
  // Only models the organization allows (managed settings, issue #79)
  const allowedModels = useAllowedModels()
  // Minimal only for models that take it (PRV-04)
  const currentModelEntry = availableModels.find(m => (typeof m === 'string' ? m : m.id) === currentModel)
  const availableThinkingLevels = thinkingLevelsForModel(currentModelEntry ?? currentModel)
  // "Default" marks the model's recommended effort (COW-04)
  const recommendedLevel = recommendedThinkingLevel(currentModelEntry ?? currentModel)
  // The 1M context window entries (COW-04), offered while Extended Context (1M) is on
  const extendedContext = useExtendedContext()

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(
                COMPOSER_CHIP,
                // Truncates first when the toolbar runs out of room (FreeFormInput right group)
                'shrink gap-1 pl-2.5 pr-2',
                // Tooltip and menu triggers share this node, so its data-state is the tooltip's
                open && 'bg-fill-hover text-foreground',
                connectionUnavailable && 'text-destructive hover:text-destructive',
              )}
              data-testid={testId}
            >
              {connectionUnavailable ? (
                <>
                  <AlertCircle className="size-3.5 shrink-0 text-destructive" />
                  {t('common.unavailable')}
                </>
              ) : (
                <>
                  {effectiveConnectionDetails && llmConnections.length > 1 && storage.get(storage.KEYS.showConnectionIcons, true) && <ConnectionIcon connection={effectiveConnectionDetails} size={14} showTooltip />}
                  <span className="min-w-0 truncate">{currentModelDisplayName}</span>
                  {/* The thinking level next to the model ('Opus 5.5 · High'), when the model thinks */}
                  {!thinkingDisabled && thinkingLevel && (
                    <span className="shrink-0 text-tertiary">{t(getThinkingLevelNameKey(thinkingLevel))}</span>
                  )}
                  {pickerMode !== 'locked-single' && <ChevronDown className="size-3.5 shrink-0" />}
                </>
              )}
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top">
          {t('common.model')}
        </TooltipContent>
      </Tooltip>
      <StyledDropdownMenuContent side="top" align="end" sideOffset={8} className="min-w-[260px]">
        {/* Connection unavailable message */}
        {pickerMode === 'unavailable' ? (
          <div className="flex flex-col items-center justify-center px-4 py-6 text-center whitespace-normal">
            <AlertCircle className="mb-2 size-8 text-destructive" />
            <div className="mb-1 text-label font-medium">{t('chat.connectionUnavailable')}</div>
            <div className={ITEM_DESCRIPTION}>
              {t('chat.connectionUnavailableDescription')}
            </div>
          </div>
        ) : pickerMode === 'locked-single' && connectionDefaultModel ? (
          (() => {
            // Single-model pi_compat connection on a non-empty session (or
            // when there's only one connection, so no switcher to show).
            // Model row is disabled (locked to this session); vision toggle
            // remains interactive.
            const showVisionToggle =
              !!effectiveConnectionDetails && isCompatProvider(effectiveConnectionDetails.providerType)
            const visionOn = showVisionToggle && modelSupportsImages(effectiveConnectionDetails!, connectionDefaultModel)
            return (
              <StyledDropdownMenuItem
                disabled
                className="flex items-center justify-between py-1.5"
              >
                <div className="text-left">
                  <div className={ITEM_NAME}>{stripPiPrefixForDisplay(connectionDefaultModel)}</div>
                  <div className={ITEM_DESCRIPTION}>{t('chat.connectionDefault')}</div>
                </div>
                <div className="ml-3 flex shrink-0 items-center gap-1">
                  {showVisionToggle && effectiveConnectionDetails && (
                    <VisionToggle
                      visionOn={visionOn}
                      onToggle={() => onToggleVision(effectiveConnectionDetails.slug, connectionDefaultModel, !visionOn)}
                    />
                  )}
                  <Check className="size-4 text-secondary" />
                </div>
              </StyledDropdownMenuItem>
            )
          })()
        ) : pickerMode === 'switcher' ? (
          /* Hierarchical view: Provider → Connection → Models (empty session with multiple connections — lets the user switch BEFORE the first message locks the connection) */
          connectionsByProvider.map(([providerName, connections], index) => (
            <React.Fragment key={providerName}>
              {/* Provider group label */}
              <div className={MENU_GROUP_LABEL}>
                {providerName}
              </div>
              {connections.map((conn) => {
                const isCurrentConnection = effectiveConnection === conn.slug
                const isAuthenticated = conn.isAuthenticated
                return (
                  <DropdownMenuSub key={conn.slug}>
                    <StyledDropdownMenuSubTrigger
                      disabled={!isAuthenticated}
                      className={cn(
                        'flex items-center justify-between py-1.5',
                        isCurrentConnection && 'bg-fill-selected',
                        !isAuthenticated && 'text-disabled',
                      )}
                    >
                      <div className="flex-1 text-left">
                        <div className={cn(ITEM_NAME, 'flex items-center gap-1.5')}>
                          <ConnectionIcon connection={conn} size={14} />
                          {conn.name}
                          {isCurrentConnection && <Check className="size-3.5 text-secondary" />}
                        </div>
                        {!isAuthenticated && (
                          <div className={ITEM_DESCRIPTION}>{t('settings.ai.notAuthenticated')}</div>
                        )}
                      </div>
                    </StyledDropdownMenuSubTrigger>
                    {isAuthenticated && (
                      <StyledDropdownMenuSubContent className="min-w-[220px]">
                        {countModels(allowedModels.filter(conn.models || ANTHROPIC_MODELS)) > 1 && (
                          <AutoModelItem
                            selected={isCurrentConnection && isAutoModel(currentModel)}
                            onSelect={() => {
                              if (!isCurrentConnection && onConnectionChange) onConnectionChange(conn.slug)
                              onModelChange(AUTO_MODEL_ID, conn.slug)
                            }}
                          />
                        )}
                        {/* Show models for this connection - use provider-specific models as fallback; 1M entries after their model (COW-04) */}
                        {withContext1MEntries(allowedModels.filter(conn.models || ANTHROPIC_MODELS), conn, extendedContext).map((model) => {
                          const modelId = typeof model === 'string' ? model : model.id
                          const modelName = typeof model === 'string'
                            ? stripPiPrefixForDisplay(getModelShortName(model))
                            : (model.name ?? stripPiPrefixForDisplay(model.id))
                          const isSelectedModel = isCurrentConnection && currentModel === modelId
                          const entryDescriptionKey = typeof model !== 'string' && model.descriptionKey === 'chat.modelPicker.context1M' ? model.descriptionKey : undefined
                          const showVisionToggle = isCompatProvider(conn.providerType)
                          const visionOn = showVisionToggle && modelSupportsImages(conn, modelId)
                          return (
                            <StyledDropdownMenuItem
                              key={modelId}
                              onSelect={() => {
                                // If selecting a different connection, update both connection and model
                                if (!isCurrentConnection && onConnectionChange) {
                                  onConnectionChange(conn.slug)
                                }
                                // Always pass connection with model for proper persistence
                                onModelChange(modelId, conn.slug)
                              }}
                              className="flex cursor-pointer items-center justify-between"
                            >
                              <div className="text-left">
                                <div className={ITEM_NAME}>{modelName}</div>
                                {entryDescriptionKey && <div className={ITEM_DESCRIPTION}>{t(entryDescriptionKey)}</div>}
                              </div>
                              <div className="ml-3 flex shrink-0 items-center gap-1">
                                {showVisionToggle && (
                                  <VisionToggle
                                    visionOn={visionOn}
                                    onToggle={() => onToggleVision(conn.slug, modelId, !visionOn)}
                                  />
                                )}
                                {isSelectedModel && (
                                  <Check className="size-4 text-secondary" />
                                )}
                              </div>
                            </StyledDropdownMenuItem>
                          )
                        })}
                      </StyledDropdownMenuSubContent>
                    )}
                  </DropdownMenuSub>
                )
              })}
              {index < connectionsByProvider.length - 1 && (
                <StyledDropdownMenuSeparator className="my-1" />
              )}
            </React.Fragment>
          ))
        ) : (
          /* Flat model list (single connection or session started) */
          <>
            {/* Indicator showing which connection is being used */}
            {!isEmptySession && currentConnectionDetails && llmConnections.length > 1 && (
              <>
                <div className={MENU_GROUP_LABEL}>
                  <span>{t('chat.usingConnection', { name: currentConnectionDetails.name })}</span>
                </div>
                <StyledDropdownMenuSeparator className="my-1" />
              </>
            )}
            {countModels(availableModels) > 1 && (
              <AutoModelItem
                selected={isAutoModel(currentModel)}
                onSelect={() => onModelChange(AUTO_MODEL_ID, effectiveConnection)}
              />
            )}
            {/* Model options based on effective connection's provider type */}
            {availableModels.map((model) => {
              const modelId = typeof model === 'string' ? model : model.id
              const modelName = typeof model === 'string'
                ? stripPiPrefixForDisplay(getModelShortName(model))
                : (model.name ?? stripPiPrefixForDisplay(model.id))
              const isSelected = currentModel === modelId
              const descriptionKey = typeof model !== 'string' && 'descriptionKey' in model ? (model.descriptionKey as string) : undefined
              const description = descriptionKey ? t(descriptionKey) : (typeof model !== 'string' && 'description' in model ? (model.description as string) : '')
              const showVisionToggle =
                !!effectiveConnectionDetails && isCompatProvider(effectiveConnectionDetails.providerType)
              const visionOn = showVisionToggle && modelSupportsImages(effectiveConnectionDetails!, modelId)
              return (
                <StyledDropdownMenuItem
                  key={modelId}
                  onSelect={() => onModelChange(modelId, effectiveConnection)}
                  className="flex cursor-pointer items-center justify-between py-1.5"
                >
                  <div className="text-left">
                    <div className={ITEM_NAME}>{modelName}</div>
                    {description && (
                      <div className={ITEM_DESCRIPTION}>{description}</div>
                    )}
                  </div>
                  <div className="ml-3 flex shrink-0 items-center gap-1">
                    {showVisionToggle && effectiveConnectionDetails && (
                      <VisionToggle
                        visionOn={visionOn}
                        onToggle={() => onToggleVision(effectiveConnectionDetails.slug, modelId, !visionOn)}
                      />
                    )}
                    {isSelected && (
                      <Check className="size-4 text-secondary" />
                    )}
                  </div>
                </StyledDropdownMenuItem>
              )
            })}
          </>
        )}

        {/* Thinking level selector — only shown when thinking levels are available
            (Claude supports extended thinking, OpenAI backends may not) */}
        {availableThinkingLevels.length > 0 && (
          <>
            <StyledDropdownMenuSeparator className="my-1" />

            <DropdownMenuSub>
              <StyledDropdownMenuSubTrigger disabled={thinkingDisabled} className={cn('flex items-center justify-between py-1.5', thinkingDisabled && 'cursor-not-allowed')}>
                <div className="flex-1 text-left">
                  <div className={cn(ITEM_NAME, thinkingDisabled && 'text-disabled')}>{t(getThinkingLevelNameKey(thinkingLevel))}</div>
                  <div className={cn(ITEM_DESCRIPTION, thinkingDisabled && 'text-disabled')}>{thinkingDisabled ? t('thinking.notSupported') : t('thinking.extendedDesc')}</div>
                </div>
              </StyledDropdownMenuSubTrigger>
              {/* A card of its own width beside the menu: descriptions wrap (Extra's is long), so the
                  card never stretches across the window; the tick sits with the level's name. It keeps
                  12px clear of the window's 24px status bar instead of running to the window's edge. */}
              <StyledDropdownMenuSubContent
                sideOffset={6}
                collisionPadding={{ top: 12, right: 12, bottom: 36, left: 12 }}
                className="w-[300px] p-1.5 whitespace-normal"
              >
                {availableThinkingLevels.map(({ id, nameKey, descriptionKey }) => {
                  const isSelected = thinkingLevel === id
                  return (
                    <StyledDropdownMenuItem
                      key={id}
                      onSelect={() => onThinkingLevelChange?.(id)}
                      className="cursor-pointer items-start gap-3 px-2.5 py-1.5"
                    >
                      <div className="min-w-0 flex-1 text-left">
                        <div className={cn(ITEM_NAME, 'flex items-center gap-1.5 leading-5', isSelected && 'text-accent')}>
                          {t(nameKey)}
                          {id === recommendedLevel && (
                            <span data-testid="thinking-level-recommended" className="rounded-sm bg-fill-hover px-1.5 text-caption font-normal leading-4 text-tertiary">{t('thinking.recommended')}</span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[12px] leading-4 text-tertiary">{t(descriptionKey)}</div>
                      </div>
                      <Check className={cn('mt-0.5 size-4 shrink-0 text-accent', !isSelected && 'invisible')} aria-hidden="true" />
                    </StyledDropdownMenuItem>
                  )
                })}
              </StyledDropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        )}

        {/* Context usage footer - snapshot-aware occupancy, not cumulative billing. */}
        {contextDisplay.visible && (
          <>
            <StyledDropdownMenuSeparator className="my-1" />
            <div className="px-2 py-1.5 select-none">
              <div className="flex items-center justify-between gap-3 text-label-sm text-tertiary">
                <span>{contextLabels.window}</span>
                <span className="flex min-w-0 items-center gap-1.5 text-right tabular-nums">
                  {isCompacting && (
                    <Spinner className="h-3 w-3 shrink-0" />
                  )}
                  <span>{contextLabels.usage}</span>
                </span>
              </div>
              {(contextLabels.percent || contextLabels.qualifier) && (
                <div className="mt-0.5 text-caption font-normal text-tertiary">
                  {[contextLabels.percent, contextLabels.qualifier].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
          </>
        )}
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}
