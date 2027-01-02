/**
 * LocalModelStep — Onboarding step for local model configuration (Ollama).
 *
 * Shows endpoint URL and model fields, plus Ollama's optional API key and
 * context window size (num_ctx, PRV-02).
 * Pre-filled with Ollama defaults (localhost:11434, qwen3-coder).
 */

import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { StepFormLayout, BackButton, ContinueButton } from "./primitives"
import { OllamaNumCtxField } from "@/components/apisetup/ProviderOptionsFields"
import { normalizeNumCtx } from "@config/provider-options"

export interface LocalModelSubmitData {
  baseUrl: string
  model: string
  models: string[]
  /** Optional Ollama API key (authenticated instances, Ollama cloud). */
  apiKey?: string
  /** Ollama context window size, sent as `options.num_ctx`. */
  numCtx?: number
}

interface LocalModelStepProps {
  onSubmit: (data: LocalModelSubmitData) => void
  onBack: () => void
  status?: 'idle' | 'validating' | 'success' | 'error'
  errorMessage?: string
}

function parseModelList(value: string): string[] {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

export function LocalModelStep({
  onSubmit,
  onBack,
  status = 'idle',
  errorMessage,
}: LocalModelStepProps) {
  const { t } = useTranslation()
  const [baseUrl, setBaseUrl] = useState('http://localhost:11434')
  const [model, setModel] = useState('qwen3-coder')
  const [modelError, setModelError] = useState<string | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [numCtx, setNumCtx] = useState('')
  const [numCtxError, setNumCtxError] = useState<string | null>(null)

  const isDisabled = status === 'validating'

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedUrl = baseUrl.trim()
    const parsedModels = parseModelList(model)

    if (!trimmedUrl) {
      setModelError(t('onboarding.localModel.endpointRequired'))
      return
    }
    if (parsedModels.length === 0) {
      setModelError(t('onboarding.localModel.modelRequired'))
      return
    }

    const ctx = numCtx.trim()
    if (ctx && !normalizeNumCtx(ctx)) {
      setNumCtxError(t('apiSetup.provider.ollamaNumCtxInvalid'))
      return
    }

    setModelError(null)
    onSubmit({
      baseUrl: trimmedUrl,
      model: parsedModels[0],
      models: parsedModels,
      ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      ...(ctx ? { numCtx: normalizeNumCtx(ctx) } : {}),
    })
  }

  return (
    <StepFormLayout
      title={t("onboarding.localModel.title")}
      description={t("onboarding.localModel.description")}
      actions={
        <>
          <BackButton onClick={onBack} disabled={isDisabled} />
          <ContinueButton
            type="submit"
            form="local-model-form"
            disabled={false}
            loading={status === 'validating'}
            loadingText="Connecting..."
          />
        </>
      }
    >
      <form id="local-model-form" onSubmit={handleSubmit} className="space-y-6">
        {/* Endpoint URL */}
        <div className="space-y-2">
          <Label htmlFor="local-base-url">{t("onboarding.localModel.endpoint")}</Label>
          <div className={cn(
            "rounded-md shadow-minimal transition-colors",
            "bg-sunken focus-within:bg-background"
          )}>
            <Input
              id="local-base-url"
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={t("onboarding.localModel.endpointPlaceholder")}
              className="border-0 bg-transparent shadow-none"
              disabled={isDisabled}
              autoFocus
            />
          </div>
          <p className="text-label-sm text-tertiary">
            {t("onboarding.localModel.endpointHelper")}
          </p>
        </div>

        {/* Model */}
        <div className="space-y-2">
          <Label htmlFor="local-model">
            {t("onboarding.localModel.model")}{' '}
            <span className="text-tertiary">· {t("onboarding.localModel.required")}</span>
          </Label>
          <div className={cn(
            "rounded-md shadow-minimal transition-colors",
            "bg-sunken focus-within:bg-background",
            modelError && "ring-1 ring-destructive/40"
          )}>
            <Input
              id="local-model"
              type="text"
              value={model}
              onChange={(e) => {
                setModel(e.target.value)
                setModelError(null)
              }}
              placeholder={t("onboarding.localModel.modelPlaceholder")}
              className="border-0 bg-transparent shadow-none"
              disabled={isDisabled}
            />
          </div>
          {modelError && (
            <p className="text-label-sm text-destructive">{modelError}</p>
          )}
          <p className="text-label-sm text-tertiary">
            {t("onboarding.localModel.modelHelper")}
          </p>
        </div>

        {/* Ollama API key (PRV-02) */}
        <div className="space-y-2">
          <Label htmlFor="local-api-key">
            {t("apiSetup.provider.ollamaApiKey")}{' '}
            <span className="text-tertiary">· {t("apiSetup.provider.optional")}</span>
          </Label>
          <div className={cn(
            "rounded-md shadow-minimal transition-colors",
            "bg-sunken focus-within:bg-background"
          )}>
            <Input
              id="local-api-key"
              type="password" {...KEY_FIELD}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              className="border-0 bg-transparent shadow-none"
              disabled={isDisabled}
              data-testid="local-api-key"
            />
          </div>
          <p className="text-label-sm text-tertiary">{t("apiSetup.provider.ollamaApiKeyHelp")}</p>
        </div>

        <OllamaNumCtxField
          value={numCtx}
          onChange={(value) => {
            setNumCtx(value)
            setNumCtxError(null)
          }}
          disabled={isDisabled}
          error={numCtxError}
        />

        {/* Error message */}
        {status === 'error' && errorMessage && (
          <p className="text-label text-destructive">{errorMessage}</p>
        )}
      </form>
    </StepFormLayout>
  )
}
