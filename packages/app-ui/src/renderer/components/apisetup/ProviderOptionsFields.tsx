/**
 * Setup-form parts of the provider-specific options (PRV-02, provider-options.ts):
 * Bedrock (custom ARN, cross-region / global inference, service tier, VPC
 * endpoint, prompt caching, 1M context), OpenAI Compatible (custom headers, Host
 * header, reasoning), Ollama (num_ctx), OpenRouter provider routing, Mistral's
 * Codestral base URL and the Z.ai entrypoint. ApiKeyInput owns the state; these
 * only render it.
 */

import { useId, useState } from "react"
import { useTranslation } from "react-i18next"
import { ChevronRight, Plus, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { AnimatedCollapsibleContent } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  BEDROCK_SERVICE_TIERS,
  CODESTRAL_DEFAULT_BASE_URL,
  ZAI_ENTRYPOINTS,
  type BedrockServiceTier,
  type ZaiEntrypoint,
} from "@config/provider-options"

/** Where the Anthropic provider sends requests unless a custom base URL is set. */
const ANTHROPIC_DEFAULT_BASE_URL = 'https://api.anthropic.com'

function Checkbox({ checked, onChange, disabled, children, testId, title }: {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  children: React.ReactNode
  testId?: string
  title?: string
}) {
  return (
    <label className="flex items-center gap-2 text-label-sm text-secondary" title={title}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
        data-testid={testId}
      />
      {children}
    </label>
  )
}

function TextField({ id, value, onChange, placeholder, disabled, type = 'text', inputMode, testId, invalid }: {
  id: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  disabled?: boolean
  type?: string
  inputMode?: 'numeric'
  testId?: string
  invalid?: boolean
}) {
  return (
    <div className={invalid ? "field-surface rounded-md ring-1 ring-destructive/40" : "field-surface rounded-md"}>
      <Input
        id={id}
        type={type}
        inputMode={inputMode}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="border-0 bg-transparent shadow-none"
        disabled={disabled}
        data-testid={testId}
      />
    </div>
  )
}

// ============================================================
// Bedrock
// ============================================================

export interface BedrockOptionValues {
  useCustomArn: boolean
  customArn: string
  crossRegion: boolean
  globalInference: boolean
  serviceTier: BedrockServiceTier
  useVpcEndpoint: boolean
  vpcEndpoint: string
  promptCaching: boolean
  enable1MContext: boolean
}

const SERVICE_TIER_LABEL: Record<BedrockServiceTier, { label: string; description: string }> = {
  standard: { label: 'apiSetup.provider.awsServiceTierStandard', description: 'apiSetup.provider.awsServiceTierStandardDescription' },
  flex: { label: 'apiSetup.provider.awsServiceTierFlex', description: 'apiSetup.provider.awsServiceTierFlexDescription' },
  priority: { label: 'apiSetup.provider.awsServiceTierPriority', description: 'apiSetup.provider.awsServiceTierPriorityDescription' },
}

export function BedrockOptionsFields({
  values,
  onChange,
  disabled,
  arnError,
}: {
  values: BedrockOptionValues
  onChange: (patch: Partial<BedrockOptionValues>) => void
  disabled?: boolean
  /** Already worded message for an invalid ARN. */
  arnError?: string | null
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-3" data-testid="bedrock-options">
      {/* Custom ARN */}
      <div className="space-y-1.5">
        <Checkbox checked={values.useCustomArn} onChange={(useCustomArn) => onChange({ useCustomArn })} disabled={disabled} testId="bedrock-use-custom-arn">
          {t("apiSetup.provider.awsCustomArnUse")}
        </Checkbox>
        {values.useCustomArn && (
          <>
            <TextField
              id="bedrock-custom-arn"
              value={values.customArn}
              onChange={(customArn) => onChange({ customArn })}
              placeholder={t("apiSetup.provider.awsCustomArnPlaceholder")}
              disabled={disabled}
              testId="bedrock-custom-arn"
              invalid={!!arnError}
            />
            {arnError
              ? <p className="text-label-sm text-destructive" data-testid="bedrock-arn-error">{arnError}</p>
              : <p className="text-label-sm text-tertiary">{t("apiSetup.provider.awsCustomArnDesc")}</p>}
          </>
        )}
      </div>

      {/* Inference scope */}
      <Checkbox
        checked={values.crossRegion && !values.globalInference}
        onChange={(crossRegion) => onChange({ crossRegion, ...(crossRegion ? { globalInference: false } : {}) })}
        disabled={disabled || values.useCustomArn}
        testId="bedrock-cross-region"
      >
        {t("apiSetup.provider.awsCrossRegion")}
      </Checkbox>
      <Checkbox
        checked={values.globalInference}
        onChange={(globalInference) => onChange({ globalInference })}
        disabled={disabled || values.useCustomArn}
        testId="bedrock-global-inference"
      >
        {t("apiSetup.provider.awsGlobalInference")}
      </Checkbox>

      {/* Service tier */}
      <div className="space-y-1.5">
        <Label htmlFor="bedrock-service-tier" className="text-label-sm font-normal text-secondary">{t("apiSetup.provider.awsServiceTier")}</Label>
        <Select value={values.serviceTier} onValueChange={(v) => onChange({ serviceTier: v as BedrockServiceTier })} disabled={disabled}>
          <SelectTrigger id="bedrock-service-tier" className="w-full" aria-label={t("apiSetup.provider.awsServiceTier")} data-testid="bedrock-service-tier">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-floating-menu">
            {BEDROCK_SERVICE_TIERS.map(tier => (
              <SelectItem key={tier} value={tier}>{t(SERVICE_TIER_LABEL[tier].label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-label-sm text-tertiary">{t(SERVICE_TIER_LABEL[values.serviceTier].description)}</p>
      </div>

      {/* VPC endpoint */}
      <div className="space-y-1.5">
        <Checkbox checked={values.useVpcEndpoint} onChange={(useVpcEndpoint) => onChange({ useVpcEndpoint })} disabled={disabled} testId="bedrock-use-vpc">
          {t("apiSetup.provider.awsVpcEndpointUse")}
        </Checkbox>
        {values.useVpcEndpoint && (
          <>
            <TextField
              id="bedrock-vpc-endpoint"
              value={values.vpcEndpoint}
              onChange={(vpcEndpoint) => onChange({ vpcEndpoint })}
              placeholder={t("apiSetup.provider.awsVpcEndpointPlaceholder")}
              disabled={disabled}
              testId="bedrock-vpc-endpoint"
            />
            <p className="text-label-sm text-tertiary">
              {t("apiSetup.provider.awsVpcEndpointExamples")} https://vpce-xxx.bedrock-runtime.us-east-1.vpce.amazonaws.com
            </p>
          </>
        )}
      </div>

      {/* Prompt caching and 1M context */}
      <Checkbox
        checked={values.promptCaching}
        onChange={(promptCaching) => onChange({ promptCaching })}
        disabled={disabled}
        testId="bedrock-prompt-caching"
        title={t("apiSetup.provider.enablePromptCachingTitle")}
      >
        {t("apiSetup.provider.enablePromptCaching")}
      </Checkbox>
      <div className="space-y-1">
        <Checkbox checked={values.enable1MContext} onChange={(enable1MContext) => onChange({ enable1MContext })} disabled={disabled} testId="bedrock-1m-context">
          {t("apiSetup.provider.awsBedrock1MContextBetaLabel")}
        </Checkbox>
        <p className="pl-5 text-label-sm text-tertiary">{t("apiSetup.provider.awsBedrock1MContextBetaDescription")}</p>
      </div>
    </div>
  )
}

// ============================================================
// OpenAI Compatible
// ============================================================

export interface HeaderRow {
  name: string
  value: string
}

export interface OpenAiCompatibleValues {
  headers: HeaderRow[]
  useHostHeader: boolean
  hostHeader: string
  reasoning: boolean
}

export function OpenAiCompatibleOptionsFields({
  values,
  onChange,
  disabled,
  headerError,
}: {
  values: OpenAiCompatibleValues
  onChange: (patch: Partial<OpenAiCompatibleValues>) => void
  disabled?: boolean
  headerError?: string | null
}) {
  const { t } = useTranslation()
  // Few endpoints need these, so they sit under "Advanced options" and the provider form fits the
  // window. A connection that already uses one opens on them; a header error keeps them in view.
  const [open, setOpen] = useState(() => values.headers.length > 0 || values.useHostHeader || values.reasoning)
  const expanded = open || !!headerError
  const contentId = useId()
  const setRow = (index: number, patch: Partial<HeaderRow>) =>
    onChange({ headers: values.headers.map((row, i) => (i === index ? { ...row, ...patch } : row)) })
  return (
    <div data-testid="openai-compatible-options">
      <button
        type="button"
        onClick={() => setOpen(!expanded)}
        aria-expanded={expanded}
        aria-controls={contentId}
        className="-ml-1 inline-flex min-h-control-sm items-center gap-1 rounded-xs px-1 text-label-sm text-secondary transition-colors duration-micro ease-out-subtle hover:text-foreground hover:duration-instant"
        data-testid="openai-compatible-advanced"
      >
        <ChevronRight aria-hidden className={cn("size-3 transition-transform duration-micro ease-out-subtle", expanded && "rotate-90")} />
        {t("apiSetup.provider.advancedOptions")}
      </button>
      <AnimatedCollapsibleContent isOpen={expanded}>
        <div id={contentId} className="mt-2 space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-label-sm font-normal text-secondary">{t("apiSetup.provider.customHeaders")}</Label>
              <button
                type="button"
                onClick={() => onChange({ headers: [...values.headers, { name: '', value: '' }] })}
                disabled={disabled}
                className="motion-press flex size-6 items-center justify-center rounded-md text-tertiary hover:bg-fill-hover hover:text-foreground"
                aria-label={t("apiSetup.provider.customHeadersAdd")}
                title={t("apiSetup.provider.customHeadersAdd")}
                data-testid="custom-header-add"
              >
                <Plus className="size-3.5" />
              </button>
            </div>
            {values.headers.length === 0 ? (
              <p className="text-label-sm text-tertiary">{t("apiSetup.provider.noCustomHeaders")}</p>
            ) : (
              values.headers.map((row, index) => (
                <div key={index} className="flex items-center gap-1.5">
                  <div className="flex-1">
                    <TextField
                      id={`custom-header-name-${index}`}
                      value={row.name}
                      onChange={(name) => setRow(index, { name })}
                      placeholder={t("apiSetup.provider.headerName")}
                      disabled={disabled}
                      testId={`custom-header-name-${index}`}
                    />
                  </div>
                  <div className="flex-1">
                    <TextField
                      id={`custom-header-value-${index}`}
                      value={row.value}
                      onChange={(value) => setRow(index, { value })}
                      placeholder={t("apiSetup.provider.headerValue")}
                      disabled={disabled}
                      testId={`custom-header-value-${index}`}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => onChange({ headers: values.headers.filter((_, i) => i !== index) })}
                    disabled={disabled}
                    className="motion-press flex size-6 shrink-0 items-center justify-center rounded-md text-tertiary hover:bg-fill-hover hover:text-foreground"
                    aria-label={t("apiSetup.provider.removeHeader")}
                    title={t("apiSetup.provider.removeHeader")}
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ))
            )}
            {headerError && <p className="text-label-sm text-destructive">{headerError}</p>}
          </div>

          <div className="space-y-1.5">
            <Checkbox checked={values.useHostHeader} onChange={(useHostHeader) => onChange({ useHostHeader })} disabled={disabled} testId="use-host-header">
              {t("apiSetup.provider.useHostHeader")}
            </Checkbox>
            {values.useHostHeader && (
              <TextField
                id="host-header"
                value={values.hostHeader}
                onChange={(hostHeader) => onChange({ hostHeader })}
                placeholder={t("apiSetup.provider.hostHeaderPlaceholder")}
                disabled={disabled}
                testId="host-header"
              />
            )}
          </div>

          <div className="space-y-1">
            <Checkbox checked={values.reasoning} onChange={(reasoning) => onChange({ reasoning })} disabled={disabled} testId="use-reasoning">
              {t("apiSetup.provider.useReasoning")}
            </Checkbox>
            <p className="pl-5 text-label-sm text-tertiary">{t("apiSetup.provider.useReasoningDescription")}</p>
          </div>
        </div>
      </AnimatedCollapsibleContent>
    </div>
  )
}

// ============================================================
// Ollama
// ============================================================

export function OllamaNumCtxField({ value, onChange, disabled, error }: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  error?: string | null
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1.5" data-testid="ollama-options">
      <Label htmlFor="ollama-num-ctx" className="text-label-sm font-normal text-secondary">
        {t("apiSetup.provider.ollamaNumCtx")} <span className="text-tertiary">· {t("apiSetup.provider.optional")}</span>
      </Label>
      <TextField
        id="ollama-num-ctx"
        inputMode="numeric"
        value={value}
        onChange={onChange}
        placeholder="e.g. 32768"
        disabled={disabled}
        testId="ollama-num-ctx"
        invalid={!!error}
      />
      {error
        ? <p className="text-label-sm text-destructive">{error}</p>
        : <p className="text-label-sm text-tertiary">{t("apiSetup.provider.ollamaNumCtxHelp")}</p>}
    </div>
  )
}

// ============================================================
// OpenRouter
// ============================================================

export interface OpenRouterRoutingValues {
  order: string
  allowFallbacks: boolean
}

export function OpenRouterRoutingFields({ values, onChange, disabled }: {
  values: OpenRouterRoutingValues
  onChange: (patch: Partial<OpenRouterRoutingValues>) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1.5" data-testid="openrouter-routing">
      <Label htmlFor="openrouter-provider-order" className="text-label-sm font-normal text-secondary">
        {t("apiSetup.provider.openRouterRoutingTitle")} <span className="text-tertiary">· {t("apiSetup.provider.optional")}</span>
      </Label>
      <TextField
        id="openrouter-provider-order"
        value={values.order}
        onChange={(order) => onChange({ order })}
        placeholder={t("apiSetup.provider.openRouterRoutingPlaceholder")}
        disabled={disabled}
        testId="openrouter-provider-order"
      />
      <p className="text-label-sm text-tertiary">{t("apiSetup.provider.openRouterRoutingDescription")}</p>
      {values.order.trim() && (
        <Checkbox checked={values.allowFallbacks} onChange={(allowFallbacks) => onChange({ allowFallbacks })} disabled={disabled} testId="openrouter-allow-fallbacks">
          {t("apiSetup.provider.openRouterAllowFallbacks")}
        </Checkbox>
      )}
    </div>
  )
}

// ============================================================
// Mistral
// ============================================================

export function CodestralBaseUrlField({ value, onChange, disabled }: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1.5" data-testid="codestral-options">
      <Label htmlFor="codestral-base-url" className="text-label-sm font-normal text-secondary">{t("apiSetup.provider.codestralBaseUrl")}</Label>
      <TextField
        id="codestral-base-url"
        value={value}
        onChange={onChange}
        placeholder={CODESTRAL_DEFAULT_BASE_URL}
        disabled={disabled}
        testId="codestral-base-url"
      />
      <p className="text-label-sm text-tertiary">{t("apiSetup.provider.codestralBaseUrlDesc")}</p>
    </div>
  )
}

// ============================================================
// Anthropic
// ============================================================

export interface AnthropicOptionValues {
  useCustomBaseUrl: boolean
  baseUrl: string
  useAuthToken: boolean
}

/**
 * The Anthropic provider's options, as in the Coding Agent's Anthropic form: a custom
 * base URL (Anthropic's API behind a proxy or gateway) and sending the key as the
 * Authorization header instead of X-Api-Key.
 */
export function AnthropicOptionsFields({ values, onChange, disabled }: {
  values: AnthropicOptionValues
  onChange: (patch: Partial<AnthropicOptionValues>) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-2" data-testid="anthropic-options">
      <Checkbox
        checked={values.useCustomBaseUrl}
        onChange={(checked) => onChange({ useCustomBaseUrl: checked, ...(checked ? {} : { baseUrl: '' }) })}
        disabled={disabled}
        testId="anthropic-use-custom-base-url"
      >
        {t("apiSetup.provider.useCustomBaseUrl")}
      </Checkbox>
      {values.useCustomBaseUrl && (
        <TextField
          id="anthropic-base-url"
          value={values.baseUrl}
          onChange={(baseUrl) => onChange({ baseUrl })}
          placeholder={ANTHROPIC_DEFAULT_BASE_URL}
          disabled={disabled}
          testId="anthropic-base-url"
        />
      )}
      <Checkbox
        checked={values.useAuthToken}
        onChange={(useAuthToken) => onChange({ useAuthToken })}
        disabled={disabled}
        testId="anthropic-use-auth-token"
      >
        {t("apiSetup.provider.anthropicUseAuthToken")}
      </Checkbox>
    </div>
  )
}

// ============================================================
// Z.ai
// ============================================================

const ZAI_ENTRYPOINT_LABEL: Record<ZaiEntrypoint, string> = {
  international_coding: 'apiSetup.provider.zaiEntrypointInternationalCoding',
  international_api: 'apiSetup.provider.zaiEntrypointInternationalApi',
  china_coding: 'apiSetup.provider.zaiEntrypointChinaCoding',
  china_api: 'apiSetup.provider.zaiEntrypointChinaApi',
}

export function ZaiEntrypointField({ value, onChange, disabled }: {
  value: ZaiEntrypoint
  onChange: (value: ZaiEntrypoint) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1.5" data-testid="zai-entrypoint">
      <Label htmlFor="zai-entrypoint" className="text-label-sm font-normal text-secondary">{t("apiSetup.provider.zaiEntrypoint")}</Label>
      <Select value={value} onValueChange={(v) => onChange(v as ZaiEntrypoint)} disabled={disabled}>
        <SelectTrigger id="zai-entrypoint" className="w-full" aria-label={t("apiSetup.provider.zaiEntrypoint")} data-testid="zai-entrypoint-trigger">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="z-floating-menu">
          {ZAI_ENTRYPOINTS.map(entry => (
            <SelectItem key={entry.id} value={entry.id}>{t(ZAI_ENTRYPOINT_LABEL[entry.id])}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-label-sm text-tertiary">{t("apiSetup.provider.zaiEntrypointDescription")}</p>
    </div>
  )
}
