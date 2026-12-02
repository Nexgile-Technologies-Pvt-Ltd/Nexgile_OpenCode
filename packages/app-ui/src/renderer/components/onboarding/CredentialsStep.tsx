/**
 * CredentialsStep - Onboarding step wrapper for API key or OAuth flow
 *
 * Thin wrapper that composes ApiKeyInput or OAuthConnect controls
 * with StepFormLayout for the onboarding wizard context.
 */

import type { ProviderOptions } from '@config/provider-options'
import { ErrorNote } from "@/components/ui/error-note"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Check, Copy, ExternalLink } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useProviderHost } from "@/host"
import type { ApiSetupMethod } from "./APISetupStep"
import { StepFormLayout, BackButton, ContinueButton } from "./primitives"
import {
  ApiKeyInput,
  type ApiKeyStatus,
  type ApiKeySubmitData,
  OAuthConnect,
  type OAuthStatus,
} from "../apisetup"
import type { CustomEndpointApi, CustomEndpointConfig } from '@config/llm-connections'
import type { FoundryConnectionConfig, VertexConnectionConfig } from '@config/provider-catalog'

export type CredentialStatus = ApiKeyStatus | OAuthStatus

interface CredentialsStepProps {
  apiSetupMethod: ApiSetupMethod
  status: CredentialStatus
  errorMessage?: string
  onSubmit: (data: ApiKeySubmitData) => void
  onStartOAuth?: (methodOverride?: ApiSetupMethod) => void
  onBack: () => void
  // Two-step OAuth flow
  isWaitingForCode?: boolean
  onSubmitAuthCode?: (code: string) => void
  onCancelOAuth?: () => void
  // Device flow (Copilot)
  copilotDeviceCode?: { userCode: string; verificationUri: string }
  // ChatGPT in the web app (WEB-06): the address its sign-in page ended on, pasted by the person
  isWaitingForChatGptAddress?: boolean
  onSubmitChatGptAddress?: (address: string) => void
  // Edit mode (pre-fill existing connection values)
  editInitialValues?: {
    apiKey?: string
    baseUrl?: string
    connectionDefaultModel?: string
    activePreset?: string
    models?: string[]
    customApi?: CustomEndpointApi
    vertex?: VertexConnectionConfig
    hasVertexCredentials?: boolean
    foundry?: FoundryConnectionConfig
    credentialsPath?: string
    lmStudioDraftModel?: string
    providerOptions?: ProviderOptions
    customEndpoint?: CustomEndpointConfig
    authType?: string
    connectionSlug?: string
  }
}

export function CredentialsStep({
  apiSetupMethod,
  status,
  errorMessage,
  onSubmit,
  onStartOAuth,
  onBack,
  isWaitingForCode,
  onSubmitAuthCode,
  onCancelOAuth,
  copilotDeviceCode,
  isWaitingForChatGptAddress,
  onSubmitChatGptAddress,
  editInitialValues,
}: CredentialsStepProps) {
  const { t } = useTranslation()
  // In the cloud (WEB-06) the device code's page is a link here: the runner cannot open a browser on this computer
  const cloud = useProviderHost() === 'cloud'
  const [chatGptAddress, setChatGptAddress] = useState('')
  const isClaudeOAuth = apiSetupMethod === 'claude_oauth'
  const isChatGptOAuth = apiSetupMethod === 'pi_chatgpt_oauth'
  const isCopilotOAuth = apiSetupMethod === 'pi_copilot_oauth'
  const isAnthropicApiKey = apiSetupMethod === 'anthropic_api_key'
  const isPiApiKey = apiSetupMethod === 'pi_api_key'
  const isApiKey = isAnthropicApiKey || isPiApiKey

  // Copilot device code clipboard handling
  const [copiedCode, setCopiedCode] = useState(false)
  // The key form says when Continue can send (WEB-06: the cloud's checks; always on the desktop)
  const [canSubmit, setCanSubmit] = useState(true)

  // Auto-copy device code to clipboard when it appears
  useEffect(() => {
    if (copilotDeviceCode?.userCode) {
      navigator.clipboard.writeText(copilotDeviceCode.userCode).then(() => {
        setCopiedCode(true)
        setTimeout(() => setCopiedCode(false), 2000)
      }).catch(() => {
        // Clipboard write failed, user can still click to copy
      })
    }
  }, [copilotDeviceCode?.userCode])

  const handleCopyCode = () => {
    if (copilotDeviceCode?.userCode) {
      navigator.clipboard.writeText(copilotDeviceCode.userCode).then(() => {
        setCopiedCode(true)
        setTimeout(() => setCopiedCode(false), 2000)
      }).catch(() => {
        // The browser refused the clipboard: the code stays on screen to type
      })
    }
  }
  // The device code's page as a link (the cloud): only an https address the runner gave
  const copilotPage = (() => {
    const uri = copilotDeviceCode?.verificationUri
    if (!uri) return null
    try {
      return new URL(uri).protocol === 'https:' ? uri : null
    } catch {
      return null
    }
  })()

  // --- ChatGPT in the web app: the address its sign-in page ended on (WEB-06, RUN-11 step 6) ---
  if (isChatGptOAuth && isWaitingForChatGptAddress) {
    return (
      <StepFormLayout
        title={t("cloud.ai.signIn.chatgpt.title")}
        description={t("cloud.ai.signIn.chatgpt.description")}
        actions={
          <>
            <BackButton onClick={onCancelOAuth} disabled={status === 'validating'}>{t("common.cancel")}</BackButton>
            <ContinueButton
              type="submit"
              form="chatgpt-address-form"
              disabled={!chatGptAddress.trim()}
              loading={status === 'validating'}
              loadingText={t("common.connecting")}
              data-testid="chatgpt-address-continue"
            />
          </>
        }
      >
        <form
          id="chatgpt-address-form"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (chatGptAddress.trim()) onSubmitChatGptAddress?.(chatGptAddress.trim())
          }}
        >
          <ol className="list-decimal space-y-1 rounded-lg bg-sunken p-4 pl-8 text-label text-secondary">
            <li>{t("cloud.ai.signIn.chatgpt.stepSignIn")}</li>
            <li>{t("cloud.ai.signIn.chatgpt.stepPageFails")}</li>
            <li>{t("cloud.ai.signIn.chatgpt.stepCopy")}</li>
          </ol>
          <div className="space-y-2">
            <Label htmlFor="chatgpt-address">{t("cloud.ai.signIn.chatgpt.addressLabel")}</Label>
            <Input
              id="chatgpt-address"
              type="text"
              inputMode="url"
              value={chatGptAddress}
              onChange={(event) => setChatGptAddress(event.target.value)}
              placeholder="http://localhost:1455/auth/callback?code=…"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              disabled={status === 'validating'}
              aria-invalid={status === 'error' || undefined}
              aria-describedby={status === 'error' && errorMessage ? 'chatgpt-address-error' : undefined}
              data-testid="chatgpt-address"
            />
          </div>
          {status === 'error' && errorMessage && (
            <div id="chatgpt-address-error">
              <ErrorNote error={errorMessage} data-testid="setup-error" />
            </div>
          )}
        </form>
      </StepFormLayout>
    )
  }

  // --- ChatGPT OAuth flow (native browser OAuth) ---
  if (isChatGptOAuth) {
    return (
      <StepFormLayout
        title={t("onboarding.credentials.connectChatGPT")}
        description={t("onboarding.credentials.connectChatGPTDesc")}
        actions={
          <>
            <BackButton onClick={onBack} disabled={status === 'validating'} />
            <ContinueButton
              onClick={() => onStartOAuth?.()}
              className="gap-2"
              loading={status === 'validating'}
              loadingText={t("common.connecting")}
            >
              <ExternalLink className="size-4" />
              {t("onboarding.credentials.signInChatGPT")}
            </ContinueButton>
          </>
        }
      >
        <div className="space-y-4">
          <div className="rounded-lg bg-sunken p-4 text-label text-secondary">
            <p>{t("onboarding.credentials.chatGPTInstructions")}</p>
          </div>
          {status === 'error' && errorMessage && (
            <ErrorNote error={errorMessage} data-testid="setup-error" />
          )}
          {status === 'success' && (
            <div className="rounded-md bg-success-tint text-success text-label p-3">
              {t("onboarding.credentials.chatGPTConnected")}
            </div>
          )}
        </div>
      </StepFormLayout>
    )
  }

  // --- Copilot OAuth flow (device flow) ---
  if (isCopilotOAuth) {
    return (
      <StepFormLayout
        title={t("onboarding.credentials.connectGitHub")}
        description={t("onboarding.credentials.connectGitHubDesc")}
        actions={
          <>
            <BackButton onClick={onBack} disabled={status === 'validating'} />
            <ContinueButton
              onClick={() => onStartOAuth?.()}
              className="gap-2"
              loading={status === 'validating'}
              loadingText={t("onboarding.credentials.waitingForAuth")}
            >
              <ExternalLink className="size-4" />
              {t("onboarding.credentials.signInGitHub")}
            </ContinueButton>
          </>
        }
      >
        <div className="space-y-4">
          {copilotDeviceCode ? (
            <div className="rounded-lg bg-sunken p-4 text-label space-y-3">
              <p className="text-secondary text-center">
                {t("onboarding.credentials.enterCodeOnGitHub")}
              </p>
              <div className="flex flex-col items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="text-title font-mono font-semibold tracking-widest text-foreground px-4 py-2 rounded-md bg-raised shadow-elev-1 hover:bg-fill-hover cursor-pointer"
                >
                  {copilotDeviceCode.userCode}
                </button>
                <span className={`text-label-sm text-tertiary flex items-center gap-1 transition-opacity ${copiedCode ? 'opacity-100' : 'opacity-0'}`}>
                  <Check className="size-3" />
                  {t("onboarding.credentials.copiedToClipboard")}
                </span>
              </div>
              {cloud ? (
                // The web app: the runner cannot open a browser here, so the page is a link, and the code a button
                <div className="flex flex-wrap items-center justify-center gap-2" data-testid="copilot-device-actions">
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="motion-press inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-label text-foreground bg-raised shadow-elev-1 hover:bg-fill-hover"
                    data-testid="copilot-copy-code"
                  >
                    <Copy className="size-3.5" />
                    {t("cloud.ai.signIn.copilot.copyCode")}
                  </button>
                  {copilotPage && <a
                    href={copilotPage}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-label text-accent underline-offset-2 hover:underline"
                    data-testid="copilot-verification-link"
                  >
                    <ExternalLink className="size-3.5" />
                    {t("cloud.ai.signIn.copilot.openPage")}
                  </a>}
                </div>
              ) : (
                <p className="text-tertiary text-label-sm text-center">
                  {t("onboarding.credentials.browserOpenedGitHub")}
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-lg bg-sunken p-4 text-label text-secondary text-center">
              <p>{t("onboarding.credentials.clickToSignInGitHub")}</p>
            </div>
          )}
          {status === 'error' && errorMessage && (
            <ErrorNote error={errorMessage} className="text-left" data-testid="setup-error" />
          )}
          {status === 'success' && (
            <div className="rounded-md bg-success-tint text-success text-label p-3 text-center">
              {t("onboarding.credentials.copilotConnected")}
            </div>
          )}
        </div>
      </StepFormLayout>
    )
  }

  // --- Claude OAuth flow ---
  if (isClaudeOAuth) {
    // Waiting for authorization code entry
    if (isWaitingForCode) {
      return (
        <StepFormLayout
          title={t("onboarding.credentials.enterAuthCode")}
          description={t("onboarding.credentials.copyCodeInstruction")}
          actions={
            <>
              <BackButton onClick={onCancelOAuth} disabled={status === 'validating'}>{t("common.cancel")}</BackButton>
              <ContinueButton
                type="submit"
                form="auth-code-form"
                disabled={false}
                loading={status === 'validating'}
                loadingText={t("common.connecting")}
              />
            </>
          }
        >
          <OAuthConnect
            status={status as OAuthStatus}
            errorMessage={errorMessage}
            isWaitingForCode={true}
            onStartOAuth={onStartOAuth!}
            onSubmitAuthCode={onSubmitAuthCode}
            onCancelOAuth={onCancelOAuth}
          />
        </StepFormLayout>
      )
    }

    return (
      <StepFormLayout
        title={t("onboarding.credentials.connectClaude")}
        description={t("onboarding.credentials.claudeSubscriptionDesc")}
        actions={
          <>
            <BackButton onClick={onBack} disabled={status === 'validating'} />
            <ContinueButton
              onClick={() => onStartOAuth?.()}
              className="gap-2"
              loading={status === 'validating'}
              loadingText={t("common.connecting")}
            >
              <ExternalLink className="size-4" />
              {t("onboarding.credentials.signInClaude")}
            </ContinueButton>
          </>
        }
      >
        <OAuthConnect
          status={status as OAuthStatus}
          errorMessage={errorMessage}
          isWaitingForCode={false}
          onStartOAuth={onStartOAuth!}
          onSubmitAuthCode={onSubmitAuthCode}
          onCancelOAuth={onCancelOAuth}
        />
      </StepFormLayout>
    )
  }

  // --- API Key flow ---
  // Determine provider type and description based on selected method
  const providerType = isPiApiKey ? 'pi_api_key' : 'anthropic'
  const apiKeyDescription = isPiApiKey
    ? "Select a provider preset and enter the API key. For arbitrary Anthropic-compatible endpoints, use Anthropic API Key mode."
    : "Enter your API key. Optionally configure a custom endpoint for OpenRouter, Ollama, or compatible APIs."

  const apiKeyInputKey = [
    apiSetupMethod,
    editInitialValues?.activePreset ?? '',
    editInitialValues?.baseUrl ?? '',
    editInitialValues?.connectionDefaultModel ?? '',
    (editInitialValues?.models ?? []).join('|'),
    editInitialValues?.customApi ?? '',
    editInitialValues?.connectionSlug ?? '',
  ].join('::')

  return (
    <StepFormLayout
      title={t("onboarding.credentials.apiConfiguration")}
      description={apiKeyDescription}
      actions={
        <>
          <BackButton onClick={onBack} disabled={status === 'validating'} />
          <ContinueButton
            type="submit"
            form="api-key-form"
            disabled={!canSubmit}
            loading={status === 'validating'}
            loadingText={t("common.validating")}
            data-testid="credentials-continue"
          />
        </>
      }
    >
      <ApiKeyInput
        key={apiKeyInputKey}
        status={status as ApiKeyStatus}
        errorMessage={errorMessage}
        onSubmit={onSubmit}
        providerType={providerType}
        initialValues={editInitialValues}
        onCanSubmitChange={setCanSubmit}
      />
    </StepFormLayout>
  )
}
