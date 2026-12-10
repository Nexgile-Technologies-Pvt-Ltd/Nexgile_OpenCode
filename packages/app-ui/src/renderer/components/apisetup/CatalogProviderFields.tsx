/**
 * Setup-form parts of the PRV-01 catalog providers (provider-catalog.ts): the
 * "Get … API Key" link, Refresh models, and the Qwen Code, GCP Vertex AI and
 * Microsoft Foundry sections. ApiKeyInput owns the state; these only render it.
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
  type FoundryAuthMethod,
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
  /** Claude only: "Enable 1M context window (Beta)" */
  enable1MContext: boolean
}

/** GCP Vertex AI: setup steps, credentials JSON or key file, project id, region, and which models. */
export function VertexFields({
  values,
  onChange,
  disabled,
  hasStoredCredentials,
  keyFileOffered = true,
  credentialsError,
}: {
  values: VertexFieldValues
  onChange: (patch: Partial<VertexFieldValues>) => void
  disabled?: boolean
  /** Editing a connection whose credentials JSON is already stored (left empty = keep it). */
  hasStoredCredentials?: boolean
  /** The key file path field: not in the cloud, whose runner cannot read the person's files (WEB-06). */
  keyFileOffered?: boolean
  /** Shown under the credentials JSON (the cloud's size limit, WEB-06). */
  credentialsError?: string | null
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

      {values.family === 'claude' && (
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-label-sm text-secondary">
            <input
              type="checkbox"
              checked={values.enable1MContext}
              onChange={(e) => onChange({ enable1MContext: e.target.checked })}
              disabled={disabled}
            />
            {t("apiSetup.provider.vertex1MContextBetaLabel")}
          </label>
          <p className="text-label-sm text-tertiary">{t("apiSetup.provider.vertex1MContextBetaDescription")}</p>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="vertex-credentials-json">{t("apiSetup.provider.googleCloudCredentials")}</Label>
        <Textarea
          id="vertex-credentials-json"
          value={values.credentialsJson}
          onChange={(e) => onChange({ credentialsJson: e.target.value })}
          placeholder={hasStoredCredentials ? t("apiSetup.provider.credentialsStored") : t("apiSetup.provider.credentialsJsonPlaceholder")}
          className="min-h-20 font-mono text-label-sm"
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={credentialsError ? true : undefined}
          aria-describedby={credentialsError ? 'vertex-credentials-error' : undefined}
        />
        {credentialsError && (
          <p id="vertex-credentials-error" role="alert" className="text-xs text-destructive" data-testid="vertex-credentials-error">{credentialsError}</p>
        )}
      </div>
      {keyFileOffered && (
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
      )}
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

export interface FoundryFieldValues {
  /** Resource name or endpoint URL, as typed */
  endpoint: string
  auth: FoundryAuthMethod
  /** Comma-separated deployment names; the first is the default */
  deployments: string
  /** RUN-23: the pasted service principal JSON (`auth: 'service_principal'`, the cloud) */
  servicePrincipalJson: string
}

/**
 * Microsoft Foundry (COW-03): Claude deployments of a Foundry resource, signed in with the
 * resource key (the API key field above), Microsoft Entra ID, or (RUN-23, the cloud) a pasted
 * service principal that needs only the Cognitive Services User role.
 */
export function FoundryFields({
  values,
  onChange,
  disabled,
  error,
  authOffered = () => true,
  hasStoredServicePrincipal,
}: {
  values: FoundryFieldValues
  onChange: (patch: Partial<FoundryFieldValues>) => void
  disabled?: boolean
  error?: string | null
  /** The sign-in methods offered here (WEB-06: not Entra ID in the cloud, which reads the person's computer). */
  authOffered?: (auth: FoundryAuthMethod) => boolean
  /** The connection being edited has a service principal stored (an empty field keeps it). */
  hasStoredServicePrincipal?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4" data-testid="foundry-fields">
      <div className="rounded-md bg-foreground-2 p-3 text-label-sm text-tertiary space-y-1">
        <div>{t("apiSetup.provider.foundrySetup.title")}</div>
        <div><TextLink url="https://learn.microsoft.com/azure/ai-foundry/foundry-models/how-to/use-foundry-models-claude">{t("apiSetup.provider.foundrySetup.step1")}</TextLink></div>
        <div><TextLink url="https://code.claude.com/docs/en/microsoft-foundry">{t("apiSetup.provider.foundrySetup.step2")}</TextLink></div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="foundry-endpoint">{t("apiSetup.provider.foundryEndpoint")}</Label>
        <div className="field-surface rounded-md">
          <Input
            id="foundry-endpoint"
            type="text"
            value={values.endpoint}
            onChange={(e) => onChange({ endpoint: e.target.value })}
            placeholder={t("apiSetup.provider.foundryEndpointPlaceholder")}
            className="border-0 bg-transparent shadow-none"
            disabled={disabled}
          />
        </div>
        <p className="text-label-sm text-tertiary">{t("apiSetup.provider.foundryEndpointHint")}</p>
      </div>

      <div className="space-y-2">
        <Label>{t("apiSetup.provider.foundryAuth")}</Label>
        <div className={cn("flex gap-0.5 rounded-md bg-fill-hover p-0.5 bg-foreground-2", disabled && "opacity-50 pointer-events-none")}>
          {([
            { value: 'api_key' as const, label: t("apiSetup.provider.foundryAuthApiKey") },
            { value: 'entra_id' as const, label: t("apiSetup.provider.foundryAuthEntraId") },
            { value: 'service_principal' as const, label: t("cloud.ai.foundry.servicePrincipal") },
          ]).filter(({ value }) => authOffered(value)).map(({ value, label }) => (
            <button
              key={value}
              type="button"
              disabled={disabled}
              onClick={() => onChange({ auth: value })}
              aria-pressed={values.auth === value}
              className={cn(
                "flex-1 rounded-sm py-1 text-label-sm font-medium transition-colors duration-micro ease-out-subtle hover:duration-instant",
                values.auth === value ? "bg-raised text-foreground shadow-elev-1" : "text-secondary hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {values.auth === 'entra_id' && (
          <p className="text-label-sm text-tertiary">{t("apiSetup.provider.foundryEntraIdHint")}</p>
        )}
      </div>

      {values.auth === 'service_principal' && (
        <div className="space-y-1.5">
          <Label htmlFor="foundry-service-principal">{t("cloud.ai.foundry.servicePrincipalJson")}</Label>
          <Textarea
            id="foundry-service-principal"
            value={values.servicePrincipalJson}
            onChange={(e) => onChange({ servicePrincipalJson: e.target.value })}
            placeholder={hasStoredServicePrincipal ? t("apiSetup.provider.credentialsStored") : t("cloud.ai.foundry.servicePrincipalPlaceholder")}
            className="min-h-20 font-mono text-label-sm"
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            data-testid="foundry-service-principal"
          />
          <p className="text-label-sm text-tertiary">{t("cloud.ai.foundry.servicePrincipalHint")}</p>
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="foundry-deployments">{t("apiSetup.provider.foundryDeployments")}</Label>
        <div className={cn("field-surface rounded-md", error && "ring-1 ring-destructive/40")}>
          <Input
            id="foundry-deployments"
            type="text"
            value={values.deployments}
            onChange={(e) => onChange({ deployments: e.target.value })}
            placeholder={t("apiSetup.provider.foundryDeploymentsPlaceholder")}
            className="border-0 bg-transparent shadow-none"
            disabled={disabled}
          />
        </div>
        <p className="text-label-sm text-tertiary">{t("apiSetup.provider.foundryDeploymentsHint")}</p>
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
  )
}

export interface LmStudioDraftValues {
  enabled: boolean
  draftModel: string
}

/**
 * LM Studio speculative decoding (as the reference's LM Studio form): a smaller
 * draft model of the same family proposes tokens the chosen model checks. Sent
 * to LM Studio as `draft_model` with every chat request.
 */
export function LmStudioDraftModelFields({
  values,
  onChange,
  models,
  modelsListed,
  disabled,
}: {
  values: LmStudioDraftValues
  onChange: (patch: Partial<LmStudioDraftValues>) => void
  /** Model ids the server listed (Refresh Models). */
  models: string[]
  /** True once a listing came back (empty or not). */
  modelsListed: boolean
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const listed = models.includes(values.draftModel) || !values.draftModel ? models : [values.draftModel, ...models]
  return (
    <div className="space-y-2" data-testid="lmstudio-draft-fields">
      <label className="flex items-center gap-2 text-label-sm text-secondary">
        <input
          type="checkbox"
          checked={values.enabled}
          onChange={(e) => onChange({ enabled: e.target.checked })}
          disabled={disabled}
        />
        {t("apiSetup.provider.lmStudioSpeculativeDecoding")}
      </label>
      {values.enabled && (
        <div className="space-y-1.5">
          <Label htmlFor="lmstudio-draft-model">{t("apiSetup.provider.lmStudioDraftModelId")}</Label>
          {listed.length > 0 ? (
            <Select value={values.draftModel || undefined} onValueChange={(draftModel) => onChange({ draftModel })} disabled={disabled}>
              <SelectTrigger id="lmstudio-draft-model" className="w-full" aria-label={t("apiSetup.provider.lmStudioDraftModelId")}>
                <SelectValue placeholder={t("apiSetup.provider.lmStudioSelectDraftModel")} />
              </SelectTrigger>
              <SelectContent className="z-floating-menu max-h-72">
                {listed.map(id => (
                  <SelectItem key={id} value={id}>{id}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <div className="field-surface rounded-md">
              <Input
                id="lmstudio-draft-model"
                type="text"
                value={values.draftModel}
                onChange={(e) => onChange({ draftModel: e.target.value })}
                placeholder={t("apiSetup.provider.lmStudioSelectDraftModel")}
                className="border-0 bg-transparent shadow-none"
                disabled={disabled}
              />
            </div>
          )}
          {modelsListed && models.length === 0 && (
            <p className="text-label-sm text-warning">{t("apiSetup.provider.lmStudioNoDraftModelsFound")}</p>
          )}
          <p className="text-label-sm text-tertiary">{t("apiSetup.provider.lmStudioDraftModelDesc")}</p>
        </div>
      )}
    </div>
  )
}
