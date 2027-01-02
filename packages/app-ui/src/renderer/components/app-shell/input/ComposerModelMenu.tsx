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
import { ANTHROPIC_MODELS, type ModelDefinition } from '@config/models'
import { isPiProvider, modelSupportsImages, type LlmConnectionWithStatus } from '@config/llm-connections'
import { thinkingLevelsForModel, getThinkingLevelNameKey, recommendedThinkingLevel, type ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import { withContext1MEntries } from '@config/context-1m'
import { useExtendedContext } from '@/hooks/useExtendedContext'
import { AUTO_MODEL_ID, isAutoModel } from '@nexgile/shared/agent/model-router'
import { ModelOptionLabel } from './ModelOptionLabel'
import { stripPiPrefixForDisplay } from './model-picker-helpers'
import { useMayToggleVision, useModelVisionToggle, type ToggleModelVision } from './useModelVisionToggle'
import type { ModelPickerState } from './useModelPickerState'
import type { getContextDisplay, getContextDisplayLabels } from './context-display'
import { COMPOSER_CHIP } from './composer-styles'

const MENU_GROUP_LABEL = 'px-2 pt-2 pb-1 text-label-sm font-medium text-tertiary select-none'
const MODEL_CARD = 'min-w-0 w-[min(20rem,calc(100vw-1.5rem))] [&>:not([role=group])]:shrink-0'
const MODEL_CARD_INSETS = { top: 48, right: 8, bottom: 32, left: 8 }
const ITEM_NAME = 'text-label font-medium'
const ITEM_DESCRIPTION = 'text-label-sm text-tertiary'

export interface ComposerModelMenuProps {
  /** What useModelPickerState worked out for `currentModel` on its connection (the host's call) */
  state: ModelPickerState
  /** Opened from outside (the project chat's `/model`, `/effort`); absent: it opens on its own */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  connectionUnavailable: boolean
  /** A started Claude chat cannot switch accounts while a reply runs (its host says when) */
  disableAccountSwitch?: boolean
  currentModel: string
  isEmptySession: boolean
  onModelChange: (model: string, connection?: string) => void
  onConnectionChange?: (connectionSlug: string, switchAccount?: boolean) => void
  /** The host's vision toggle (the chat shares one with its image warning); absent: its own */
  onToggleVision?: ToggleModelVision
  thinkingLevel: ThinkingLevel
  onThinkingLevelChange?: (level: ThinkingLevel) => void
  /** The context-usage footer; left out when not given (Crafty's short sessions). */
  contextDisplay?: ReturnType<typeof getContextDisplay>
  contextLabels?: ReturnType<typeof getContextDisplayLabels>
  isCompacting?: boolean
  /** A reply is running: a chat that started cannot move to another provider meanwhile */
  isProcessing?: boolean
  /** The chip's test id (the project chat's chips; the chat's has none) */
  testId?: string
  /**
   * Radix's modal menu blocks pointer events outside it. Crafty's click-through window passes
   * false: there, a blocked panel reads as the pointer leaving it, and the next click falls through
   * to the app underneath.
   */
  modal?: boolean
  /** Restyles the trigger chip (Crafty's quieter, smaller one). */
  triggerClassName?: string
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
  disableAccountSwitch,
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
  isProcessing = false,
  testId,
  modal,
  triggerClassName,
}: ComposerModelMenuProps) {
  const {
    llmConnections,
    effectiveConnection,
    effectiveConnectionDetails,
    currentConnectionDetails,
    accountSwitchTargets,
    connectionsByProvider,
    connectionDefaultModel,
    pickerMode,
    currentModelDisplayName,
    availableModels,
    thinkingDisabled,
  } = state
  const ownVisionToggle = useModelVisionToggle()
  const onToggleVision = onToggleVisionProp ?? ownVisionToggle
  const mayToggleVision = useMayToggleVision()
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
  // A chat that started can move to another provider's model, keeping its conversation: the
  // other connections, under its own models (the server refuses what cannot move, as these say)
  const otherConnections = !isEmptySession && !connectionUnavailable && effectiveConnectionDetails
    ? llmConnections.filter(conn => conn.slug !== effectiveConnection)
    : []

  /** The other connections, each with its models a click away; those it cannot move to say why. */
  function renderOtherProviders() {
    if (otherConnections.length === 0 || !effectiveConnectionDetails) return null
    return (
      <div data-testid="model-menu-other-providers">
        <StyledDropdownMenuSeparator className="my-1" />
        <div className={MENU_GROUP_LABEL}>{t('chat.modelPicker.otherProviders')}</div>
        {otherConnections.map((conn) => {
          // Only between Pi connections: the Claude SDK engine keeps a conversation no other can take
          const otherEngine = !(isPiProvider(effectiveConnectionDetails.providerType) && isPiProvider(conn.providerType))
          const why = !conn.isAuthenticated
            ? t('settings.ai.notAuthenticated')
            : otherEngine
              ? t('chat.modelPicker.otherEngine')
              : isProcessing
                ? t('chat.modelPicker.switchAfterReply')
                : null
          const models = allowedModels.filter(conn.models || ANTHROPIC_MODELS)
          return (
            <DropdownMenuSub key={conn.slug}>
              <StyledDropdownMenuSubTrigger
                disabled={!!why}
                className={cn('flex items-center justify-between py-1.5', why && 'text-disabled')}
                data-testid={`model-menu-provider-${conn.slug}`}
              >
                <div className="flex-1 text-left">
                  <div className={cn(ITEM_NAME, 'flex items-center gap-1.5')}>
                    <ConnectionIcon connection={conn} size={14} />
                    {conn.name}
                  </div>
                  {why && <div className={cn(ITEM_DESCRIPTION, 'whitespace-normal')}>{why}</div>}
                </div>
              </StyledDropdownMenuSubTrigger>
              {!why && (
                <StyledDropdownMenuSubContent className={MODEL_CARD} collisionPadding={MODEL_CARD_INSETS}>
                  {renderModelList(withContext1MEntries(models, conn, extendedContext), conn, conn.slug, countModels(models) > 1)}
                </StyledDropdownMenuSubContent>
              )}
            </DropdownMenuSub>
          )
        })}
      </div>
    )
  }

  function renderModelList(models: Array<string | ModelDefinition>, connection: LlmConnectionWithStatus | null, slug: string | undefined, showAuto = countModels(models) > 1) {
    const active = slug === effectiveConnection
    return (
      <>
        {showAuto && (
          <AutoModelItem selected={active && isAutoModel(currentModel)} onSelect={() => onModelChange(AUTO_MODEL_ID, slug)} />
        )}
        {models.length === 0 && allowedModels.restricted && (
          <p className={cn(ITEM_DESCRIPTION, 'px-2 py-1.5 whitespace-normal')} data-testid="model-menu-none-allowed">{t('chat.modelPicker.noneAllowed')}</p>
        )}
        <div role="group" aria-label={t('common.model')} className={cn('overflow-y-auto overscroll-contain', models.length > 0 && 'min-h-row-menu')}>
          {models.map(model => {
            const id = typeof model === 'string' ? model : model.id
            const showVision = connection && mayToggleVision(connection)
            const visionOn = !!showVision && modelSupportsImages(connection, id)
            return (
              <StyledDropdownMenuItem key={id} onSelect={() => onModelChange(id, slug)} className="cursor-pointer justify-between">
                <ModelOptionLabel model={model} />
                <span className="flex shrink-0 items-center gap-1">
                  {showVision && (
                    <VisionToggle visionOn={visionOn} onToggle={() => onToggleVision(connection.slug, id, !visionOn)} />
                  )}
                  {active && currentModel === id && <Check className="size-4 text-secondary" />}
                </span>
              </StyledDropdownMenuItem>
            )
          })}
        </div>
      </>
    )
  }

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange} modal={modal}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(
                COMPOSER_CHIP,
                // Truncates first when the toolbar runs out of room (FreeFormInput right group)
                'shrink gap-1 pl-2.5 pr-2',
                triggerClassName,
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
                  <span className="min-w-0 truncate" data-cut-ok="">{currentModelDisplayName}</span>
                  {/* The thinking level next to the model ('Opus 5.5 · High'), when the model thinks */}
                  {!thinkingDisabled && thinkingLevel && (
                    <span className="shrink-0 text-tertiary">{t(getThinkingLevelNameKey(thinkingLevel))}</span>
                  )}
                  {(pickerMode !== 'locked-single' || otherConnections.length > 0) && <ChevronDown className="size-3.5 shrink-0" />}
                </>
              )}
            </button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top">
          {t('common.model')}
        </TooltipContent>
      </Tooltip>
      <StyledDropdownMenuContent side="top" align="end" sideOffset={4} collisionPadding={MODEL_CARD_INSETS}
        className={pickerMode === 'flat' ? MODEL_CARD : 'min-w-[260px] [&>*]:shrink-0'}>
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
              !!effectiveConnectionDetails && mayToggleVision(effectiveConnectionDetails)
            const visionOn = showVisionToggle && modelSupportsImages(effectiveConnectionDetails!, connectionDefaultModel)
            return (
              <>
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
              {renderOtherProviders()}
              </>
            )
          })()
        ) : pickerMode === 'switcher' ? (
          /* Hierarchical view: Provider → Connection → Models (empty session with multiple connections — lets the user switch BEFORE the first message locks the connection) */
          connectionsByProvider.map(([providerName, connections], index) => (
            <div key={providerName}>
              {/* Provider group label */}
              <div className={cn(MENU_GROUP_LABEL, 'sticky top-0 z-10 bg-floating')}>
                {providerName}
              </div>
              {connections.map((conn) => {
                const isCurrentConnection = effectiveConnection === conn.slug
                const isAuthenticated = conn.isAuthenticated
                const models = allowedModels.filter(conn.models || ANTHROPIC_MODELS)
                return (
                  <DropdownMenuSub key={conn.slug}>
                    <StyledDropdownMenuSubTrigger
                      disabled={!isAuthenticated}
                      className={cn(
                        'flex items-center justify-between py-1.5',
                        isCurrentConnection && 'bg-fill-selected',
                        !isAuthenticated && 'text-disabled',
                      )}
                      data-testid={`model-menu-connection-${conn.slug}`}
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
                      <StyledDropdownMenuSubContent className={MODEL_CARD} collisionPadding={MODEL_CARD_INSETS}>
                        {renderModelList(withContext1MEntries(models, conn, extendedContext), conn, conn.slug, countModels(models) > 1)}
                      </StyledDropdownMenuSubContent>
                    )}
                  </DropdownMenuSub>
                )
              })}
              {index < connectionsByProvider.length - 1 && (
                <StyledDropdownMenuSeparator className="my-1" />
              )}
            </div>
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
                {onConnectionChange && accountSwitchTargets.length > 0 && (
                  <DropdownMenuSub>
                    <StyledDropdownMenuSubTrigger disabled={disableAccountSwitch} className="min-h-6">
                      {t('chat.modelPicker.switchAccount')}
                    </StyledDropdownMenuSubTrigger>
                    <StyledDropdownMenuSubContent className="min-w-[220px]">
                      {accountSwitchTargets.map(conn => (
                        <StyledDropdownMenuItem
                          key={conn.slug}
                          className="min-h-6 gap-2"
                          onSelect={() => onConnectionChange(conn.slug, true)}
                        >
                          <ConnectionIcon connection={conn} size={14} />
                          <span className="truncate">{conn.name}</span>
                        </StyledDropdownMenuItem>
                      ))}
                    </StyledDropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
                <StyledDropdownMenuSeparator className="my-1" />
              </>
            )}
            {renderModelList(availableModels, effectiveConnectionDetails, effectiveConnection)}
            {renderOtherProviders()}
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
                        <div className="mt-0.5 text-[0.75rem] leading-4 text-tertiary">{t(descriptionKey)}</div>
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
        {contextDisplay?.visible && contextLabels && (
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
