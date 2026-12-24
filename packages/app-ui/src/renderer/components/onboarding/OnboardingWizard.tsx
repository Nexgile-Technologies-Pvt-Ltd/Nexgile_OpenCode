import { cn } from "@/lib/utils"
import type { ProviderOptions } from '@config/provider-options'
import { WelcomeStep } from "./WelcomeStep"
import type { ApiSetupMethod } from "./APISetupStep"
import { ProviderSelectStep, type ProviderChoice } from "./ProviderSelectStep"
import { CredentialsStep, type CredentialStatus } from "./CredentialsStep"
import { LocalModelStep, type LocalModelSubmitData } from "./LocalModelStep"
import { CompletionStep } from "./CompletionStep"
import { GitBashWarning, type GitBashStatus } from "./GitBashWarning"
import type { ApiKeySubmitData } from "../apisetup"
import type { CustomEndpointApi, CustomEndpointConfig } from '@config/llm-connections'
import type { FoundryConnectionConfig, VertexConnectionConfig } from '@config/provider-catalog'
import { StepLayoutInlineContext } from "./primitives"
import { HOST_HEIGHT, HOST_TOP } from '@/components/app-shell/TitleBar'

export type OnboardingStep =
  | 'welcome'
  | 'git-bash'
  | 'provider-select'
  | 'local-model'
  | 'credentials'
  | 'complete'

export type LoginStatus = 'idle' | 'waiting' | 'success' | 'error'

export interface OnboardingState {
  step: OnboardingStep
  loginStatus: LoginStatus
  credentialStatus: CredentialStatus
  completionStatus: 'saving' | 'complete'
  apiSetupMethod: ApiSetupMethod | null
  isExistingUser: boolean
  errorMessage?: string
  gitBashStatus?: GitBashStatus
  isRecheckingGitBash?: boolean
  isCheckingGitBash?: boolean
}

interface OnboardingWizardProps {
  /** Current state of the wizard */
  state: OnboardingState

  // Event handlers
  onContinue: () => void
  onBack: () => void
  onSelectApiSetupMethod: (method: ApiSetupMethod) => void
  onSubmitCredential: (data: ApiKeySubmitData) => void
  onStartOAuth?: (methodOverride?: ApiSetupMethod) => void
  onFinish: () => void

  // Claude OAuth (two-step flow)
  isWaitingForCode?: boolean
  onSubmitAuthCode?: (code: string) => void
  onCancelOAuth?: () => void

  // Copilot device flow
  copilotDeviceCode?: { userCode: string; verificationUri: string }

  // ChatGPT in the web app (WEB-06): the address its sign-in page ended on
  isWaitingForChatGptAddress?: boolean
  onSubmitChatGptAddress?: (address: string) => void

  // Git Bash (Windows)
  onBrowseGitBash?: () => Promise<string | null>
  onUseGitBashPath?: (path: string) => void
  onRecheckGitBash?: () => void
  onClearError?: () => void

  // Provider select: one form (API Provider list, then what the provider needs). No "Set up later".
  onSelectProvider?: (choice: ProviderChoice) => void
  /** A cloud workspace's first open (WEB-06 step 7): go on to the workspace without a connection */
  onSkip?: () => void

  // Local model
  onSubmitLocalModel?: (data: LocalModelSubmitData) => void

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

  /**
   * Shown inside a page (Settings → AI → Add Connection, under the connections list) rather than
   * full screen: no canvas, no title-bar region, and each step without its card.
   */
  inline?: boolean

  className?: string
}

/**
 * OnboardingWizard - Full-screen onboarding flow container
 *
 * Manages the step-by-step flow for setting up Craft Agent:
 * 1. Welcome
 * 2. Choose your provider: one form, its API Provider list (subscriptions, API-key providers, a
 *    local model) then what the chosen one needs; an API-key provider finishes right there
 * 3. A subscription's sign-in (code / device prompt) or the local model's step
 * 4. Completion
 */
export function OnboardingWizard({
  state,
  onContinue,
  onBack,
  onSelectApiSetupMethod,
  onSubmitCredential,
  onStartOAuth,
  onFinish,
  // Two-step OAuth flow
  isWaitingForCode,
  onSubmitAuthCode,
  onCancelOAuth,
  // Copilot device flow
  copilotDeviceCode,
  // ChatGPT in the web app
  isWaitingForChatGptAddress,
  onSubmitChatGptAddress,
  // Git Bash (Windows)
  onBrowseGitBash,
  onUseGitBashPath,
  onRecheckGitBash,
  onClearError,
  // Provider select
  onSelectProvider,
  onSkip,
  // Local model
  onSubmitLocalModel,
  // Edit mode
  editInitialValues,
  inline = false,
  className
}: OnboardingWizardProps) {
  const renderStep = () => {
    switch (state.step) {
      case 'welcome':
        return (
          <WelcomeStep
            isExistingUser={state.isExistingUser}
            onContinue={onContinue}
            isLoading={state.isCheckingGitBash}
          />
        )

      case 'git-bash':
        return (
          <GitBashWarning
            status={state.gitBashStatus!}
            onBrowse={onBrowseGitBash!}
            onUsePath={onUseGitBashPath!}
            onRecheck={onRecheckGitBash!}
            onBack={onBack}
            isRechecking={state.isRecheckingGitBash}
            errorMessage={state.errorMessage}
            onClearError={onClearError}
          />
        )

      case 'provider-select':
        return (
          <ProviderSelectStep
            onSelect={onSelectProvider!}
            onChooseApiKey={() => onSelectApiSetupMethod('pi_api_key')}
            onSubmitCredential={onSubmitCredential}
            status={state.credentialStatus}
            errorMessage={state.errorMessage}
            onSkip={onSkip}
          />
        )

      case 'local-model':
        return (
          <LocalModelStep
            onSubmit={onSubmitLocalModel!}
            onBack={onBack}
            status={state.credentialStatus === 'validating' ? 'validating' : state.credentialStatus === 'error' ? 'error' : 'idle'}
            errorMessage={state.errorMessage}
          />
        )

      case 'credentials':
        return (
          <CredentialsStep
            apiSetupMethod={state.apiSetupMethod!}
            status={state.credentialStatus}
            errorMessage={state.errorMessage}
            onSubmit={onSubmitCredential}
            onStartOAuth={onStartOAuth}
            onBack={onBack}
            isWaitingForCode={isWaitingForCode}
            onSubmitAuthCode={onSubmitAuthCode}
            editInitialValues={editInitialValues}
            onCancelOAuth={onCancelOAuth}
            copilotDeviceCode={copilotDeviceCode}
            isWaitingForChatGptAddress={isWaitingForChatGptAddress}
            onSubmitChatGptAddress={onSubmitChatGptAddress}
          />
        )

      case 'complete':
        return (
          <CompletionStep
            status={state.completionStatus}
            onFinish={onFinish}
          />
        )

      default:
        return null
    }
  }

  if (inline) {
    return (
      <StepLayoutInlineContext.Provider value={true}>
        <div className={cn("w-full", className)} data-testid="onboarding-inline">{renderStep()}</div>
      </StepLayoutInlineContext.Provider>
    )
  }

  return (
    <div
      className={cn(
        // The navigator canvas; each step is a paper card on it (StepFormLayout)
        "bg-navigator overflow-y-auto",
        className
      )}
      style={className?.includes('h-full') ? undefined : { height: HOST_HEIGHT }}
    >
      {/* Draggable title bar region for transparent window (macOS); below a band that a host shows above the app */}
      <div className="titlebar-drag-region fixed left-0 right-0 h-[50px] z-titlebar" style={{ top: HOST_TOP }} />

      {/* Main content — min-h-full + flex center means: center when content fits,
          natural flow + scroll when content is taller than the viewport (mobile). */}
      <main className="flex min-h-full items-center justify-center p-4 sm:p-8">
        {renderStep()}
      </main>
    </div>
  )
}
