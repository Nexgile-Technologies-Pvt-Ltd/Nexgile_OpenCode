/**
 * Setup-form parts of the PRV-01 catalog providers (provider-catalog.ts): the
 * "Get … API Key" link, Refresh models, and the Qwen Code and GCP Vertex AI
 * sections. ApiKeyInput owns the state; these only render it.
 */

import { useTranslation, Trans } from "react-i18next"
import { Loader2, RefreshCw, ExternalLink } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import {
  QWEN_CODE_DEFAULT_CREDENTIALS_PATH,
  VERTEX_REGIONS,
  type CatalogProvider,
  type VertexModelFamily,
} from "@config/provider-catalog"

function openExternal(url: string) {
  void window.electronAPI?.openUrl?.(url)
}

function ExternalLinkButton({ url, children }: { url: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => openExternal(url)}
      className="motion-press inline-flex h-control-sm items-center gap-1.5 rounded-md px-2.5 text-label-sm font-medium text-secondary ring-1 ring-inset ring-border hover:bg-fill-hover hover:text-foreground"
    >
      {children}
      <ExternalLink className="size-3 text-tertiary" />
    </button>
  )
}

function TextLink({ url, children }: { url: string; children?: React.ReactNode }) {
  return (
    <button type="button" onClick={() => openExternal(url)} className="text-accent underline-offset-2 hover:underline">
      {children}
    </button>
  )
}

/** Under the API key field: where the key is kept, and the provider's "Get … API Key" link. */
export function CatalogKeyHelp({ provider }: { provider: CatalogProvider }) {
  const { t } = useTranslation()
  if (provider.apiKey === 'none') return null
  const name = provider.keyName ?? provider.label
  return (
    <div className="space-y-2" data-testid="catalog-key-help">
      <p className="text-label-sm text-tertiary">{t("apiSetup.provider.apiKeyStorageNotice")}</p>
      {provider.getApiKey && (
        <ExternalLinkButton url={provider.getApiKey.url}>
          {provider.getApiKey.labelKey ? t(provider.getApiKey.labelKey) : t("apiSetup.provider.getApiKey", { name })}
        </ExternalLinkButton>
      )}
    </div>
  )
}

export type RefreshModelsState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success'; count: number }
  | { status: 'error'; message: string }

/** Refresh models for providers that list their models (LM Studio, LiteLLM, Requesty, Unbound, Poe). */
export function RefreshModelsControl({
  state,
  onRefresh,
  disabled,
}: {
  state: RefreshModelsState
  onRefresh: () => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-1.5" data-testid="refresh-models">
      <button
        type="button"
        onClick={onRefresh}
        disabled={disabled || state.status === 'loading'}
        className="motion-press inline-flex h-control-sm items-center gap-1.5 rounded-md px-2.5 text-label-sm font-medium text-secondary ring-1 ring-inset ring-border hover:bg-fill-hover hover:text-foreground disabled:opacity-50"
      >
        {state.status === 'loading'
          ? <Loader2 className="size-3 animate-spin" />
          : <RefreshCw className="size-3" />}
        {t("apiSetup.provider.refreshModels")}
      </button>
      {state.status === 'loading' && (
        <p className="text-label-sm text-tertiary">{t("apiSetup.provider.refreshModelsLoading")}</p>
      )}
      {state.status === 'success' && state.count > 0 && (
        <p className="text-label-sm text-tertiary">{t("apiSetup.provider.refreshModelsSuccess")}</p>
      )}
      {state.status === 'success' && state.count === 0 && (
        <p className="text-label-sm text-destructive" role="status">{t("apiSetup.provider.noModelsFound")}</p>
      )}
      {state.status === 'error' && (
        <p className="text-label-sm text-destructive" role="alert">
          {t("apiSetup.provider.refreshModelsError")} {state.message}
        </p>
      )}
    </div>
  )
}

/** LM Studio: what to start, as in the reference. */
export function LmStudioHelp() {
  return (
    <p className="text-label-sm text-tertiary">
      <Trans
        i18nKey="apiSetup.provider.lmStudioDescription"
        components={{
          a: <TextLink url="https://lmstudio.ai/docs" />,
          b: <strong />,
        }}
      />
    </p>
  )
}

/** Qwen Code: the OAuth credentials file the official Qwen client writes. */
export function QwenCodeFields({
  path,
  onPathChange,
  disabled,
}: {
  path: string
  onPathChange: (value: string) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-2" data-testid="qwen-code-fields">
      <Label htmlFor="qwen-oauth-path">{t("apiSetup.provider.qwenOauthPath")}</Label>
      <div className="field-surface rounded-md">
        <Input
          id="qwen-oauth-path"
          type="text"
          value={path}
          onChange={(e) => onPathChange(e.target.value)}
          onBlur={(e) => { if (!e.target.value.trim()) onPathChange(QWEN_CODE_DEFAULT_CREDENTIALS_PATH) }}
          placeholder={QWEN_CODE_DEFAULT_CREDENTIALS_PATH}
          className="border-0 bg-transparent shadow-none"
          disabled={disabled}
        />
      </div>
      <p className="text-label-sm text-tertiary">{t("apiSetup.provider.qwenOauthPathDescription")}</p>
      <p className="text-label-sm text-tertiary">{t("apiSetup.provider.qwenDescription")}</p>
      <p className="text-label-sm text-tertiary whitespace-pre-line">{t("apiSetup.provider.qwenSteps")}</p>
      <p className="text-label-sm text-warning">{t("apiSetup.provider.qwenDiscontinued")}</p>
      <ExternalLinkButton url="https://github.com/QwenLM/qwen-code/blob/main/README.md">
        {t("apiSetup.provider.qwenSetupInstructions")}
      </ExternalLinkButton>
    </div>
  )
}

export interface VertexFieldValues {
  family: VertexModelFamily
  credentialsJson: string
  keyFile: string
  projectId: string
  region: string
}

/** GCP Vertex AI: setup steps, credentials JSON or key file, project id, region, and which models. */
export function VertexFields({
  values,
  onChange,
  disabled,
  hasStoredCredentials,
}: {
  values: VertexFieldValues
  onChange: (patch: Partial<VertexFieldValues>) => void
  disabled?: boolean
  /** Editing a connection whose credentials JSON is already stored (left empty = keep it). */
  hasStoredCredentials?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4" data-testid="vertex-fields">
      <div className="rounded-md bg-foreground-2 p-3 text-label-sm text-tertiary space-y-1">
        <div>{t("apiSetup.provider.googleCloudSetup.title")}</div>
        <div><TextLink url="https://cloud.google.com/vertex-ai/generative-ai/docs/partner-models/use-claude#before_you_begin">{t("apiSetup.provider.googleCloudSetup.step1")}</TextLink></div>
        <div><TextLink url="https://cloud.google.com/docs/authentication/provide-credentials-adc#google-idp">{t("apiSetup.provider.googleCloudSetup.step2")}</TextLink></div>
        <div><TextLink url="https://developers.google.com/workspace/guides/create-credentials?hl=en#service-account">{t("apiSetup.provider.googleCloudSetup.step3")}</TextLink></div>
      </div>

      <div className="space-y-2">
        <Label>{t("apiSetup.provider.vertexModels")}</Label>
        <div className={cn("flex gap-0.5 rounded-md bg-fill-hover p-0.5 bg-foreground-2", disabled && "opacity-50 pointer-events-none")}>
          {([
            { value: 'claude' as const, label: t("apiSetup.provider.vertexClaude") },
            { value: 'gemini' as const, label: t("apiSetup.provider.vertexGemini") },
          ]).map(({ value, label }) => (
            <button
              key={value}
              type="button"
              disabled={disabled}
              onClick={() => onChange({ family: value })}
              aria-pressed={values.family === value}
              className={cn(
                "flex-1 rounded-sm py-1 text-label-sm font-medium transition-colors duration-micro ease-out-subtle hover:duration-instant",
                values.family === value ? "bg-raised text-foreground shadow-elev-1" : "text-secondary hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="vertex-credentials-json">{t("apiSetup.provider.googleCloudCredentials")}</Label>
        <Textarea
          id="vertex-credentials-json"
          value={values.credentialsJson}
          onChange={(e) => onChange({ credentialsJson: e.target.value })}
          placeholder={hasStoredCredentials ? t("apiSetup.provider.credentialsStored") : t("apiSetup.provider.credentialsJsonPlaceholder")}
          className="min-h-20 font-mono text-label-sm"
          disabled={disabled}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="vertex-key-file">{t("apiSetup.provider.googleCloudKeyFile")}</Label>
        <div className="field-surface rounded-md">
          <Input
            id="vertex-key-file"
            type="text"
            value={values.keyFile}
            onChange={(e) => onChange({ keyFile: e.target.value })}
            placeholder={t("apiSetup.provider.keyFilePathPlaceholder")}
            className="border-0 bg-transparent shadow-none"
            disabled={disabled}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="vertex-project-id">{t("apiSetup.provider.googleCloudProjectId")}</Label>
        <div className="field-surface rounded-md">
          <Input
            id="vertex-project-id"
            type="text"
            value={values.projectId}
            onChange={(e) => onChange({ projectId: e.target.value })}
            placeholder={t("apiSetup.provider.projectIdPlaceholder")}
            className="border-0 bg-transparent shadow-none"
            disabled={disabled}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="vertex-region">{t("apiSetup.provider.googleCloudRegion")}</Label>
        <Select value={values.region} onValueChange={(region) => onChange({ region })} disabled={disabled}>
          <SelectTrigger id="vertex-region" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-floating-menu max-h-72">
            {VERTEX_REGIONS.map(region => (
              <SelectItem key={region} value={region}>{region}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
