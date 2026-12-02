import { useContext, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { Check, ChevronDown, ExternalLink, Github, Key, Monitor } from "lucide-react"
import { CraftAgentsSymbol } from "@/components/icons/CraftAgentsSymbol"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from "@/components/ui/styled-dropdown"
import { presetsForProviderType } from "@config/provider-presets"
import type { CloudSignInKind, ProviderAvailabilityInput, ProviderHostKind } from "@config/provider-availability"
import type { TFunction } from "i18next"
import { useProviderHost, useWorkspaceAccessOrOwner } from "@/host"
import { ApiKeyInput, type ApiKeyStatus, type ApiKeySubmitData } from "../apisetup"
import { filterPresets } from "../apisetup/ApiKeyInput"
import { availabilityFor, useCloudProviderPolicy } from "../apisetup/cloud-setup"
import { DesktopOnlyGroup, type DesktopOnlyItem } from "../apisetup/DesktopOnlyGroup"
import type { CredentialStatus } from "./CredentialsStep"
import { BackButton, ContinueButton, StepFormLayout, StepLayoutInlineContext } from "./primitives"
import { ProviderMark } from "./ProviderMark"

import claudeIcon from "@/assets/provider-icons/claude.svg"
import openaiIcon from "@/assets/provider-icons/openai.svg"

/**
 * The high-level provider choice the user makes on first launch.
 * This maps to one or more ApiSetupMethods downstream.
 */
export type ProviderChoice = 'claude' | 'chatgpt' | 'copilot' | 'api_key' | 'local'

type Subscription = Extract<ProviderChoice, 'claude' | 'chatgpt' | 'copilot'>

/** What the API Provider list has chosen: a subscription, a local model, or an API-key provider (by preset). */
type Selection =
  | { kind: 'subscription'; choice: Subscription }
  | { kind: 'local' }
  | { kind: 'key'; preset: string }

/** One entry of the API Provider list. */
export interface ProviderEntry {
  id: string
  label: string
  group: 'subscription' | 'key' | 'local'
  icon?: React.ReactNode
  selection: Selection
  /** Its row in RUN-11's cloud availability table (WEB-06) */
  availability: Omit<ProviderAvailabilityInput, 'host' | 'enabledSignIns'>
}

// OpenAI follows the text color; Claude keeps its brand color.
const SUBSCRIPTION_ICONS: Record<Subscription, React.ReactNode> = {
  claude: <ProviderMark src={claudeIcon} />,
  chatgpt: <ProviderMark src={openaiIcon} mono />,
  copilot: <Github className="size-4" strokeWidth={1.75} />,
}

/**
 * The API Provider list: the entries this host can use, and the rest for "Only in the desktop app" with each reason
 * (WEB-06, by RUN-11's table). The web app lists GitHub Copilot's device sign-in once RUN-11's policy offers it; the
 * desktop's list has none, so it is left out there and while the cloud does not offer it.
 */
export function providerList(t: TFunction, providerHost: ProviderHostKind, enabledSignIns: readonly CloudSignInKind[]): { entries: ProviderEntry[]; desktopOnly: DesktopOnlyItem[] } {
  const all: ProviderEntry[] = [
    { id: 'claude', label: t("onboarding.providerSelect.claudeProMax"), group: 'subscription', icon: SUBSCRIPTION_ICONS.claude, selection: { kind: 'subscription', choice: 'claude' }, availability: { preset: 'claude-max' } },
    { id: 'chatgpt', label: t("onboarding.providerSelect.codexChatGPT"), group: 'subscription', icon: SUBSCRIPTION_ICONS.chatgpt, selection: { kind: 'subscription', choice: 'chatgpt' }, availability: { preset: 'chatgpt-plus' } },
    ...(providerHost === 'cloud' && enabledSignIns.includes('copilot')
      ? [{ id: 'copilot', label: t("onboarding.providerSelect.githubCopilot"), group: 'subscription', icon: SUBSCRIPTION_ICONS.copilot, selection: { kind: 'subscription', choice: 'copilot' }, availability: { preset: 'github-copilot' } } satisfies ProviderEntry]
      : []),
    // The same providers, in the same order, as the key form's own list (the edition's filter applied)
    ...presetsForProviderType('pi_api_key').map((preset): ProviderEntry => ({
      id: `key:${preset.key}`,
      label: preset.label,
      group: 'key',
      selection: { kind: 'key', preset: preset.key },
      availability: { preset: preset.key, ...(preset.catalog ? { catalogId: preset.catalog.id } : {}) },
    })),
    // A model on this computer (Ollama): an address the person's own computer serves
    { id: 'local', label: t("onboarding.providerSelect.localModel"), group: 'local', icon: <Monitor className="size-4" strokeWidth={1.75} />, selection: { kind: 'local' }, availability: { preset: 'custom', hasBaseUrl: false } },
  ]
  const enabled = new Set(enabledSignIns)
  const entries: ProviderEntry[] = []
  const desktopOnly: DesktopOnlyItem[] = []
  for (const entry of all) {
    const availability = availabilityFor(entry.availability, providerHost, enabled)
    if (availability.available) entries.push(entry)
    else desktopOnly.push({ id: entry.id, label: entry.label, reasonKey: availability.reasonKey })
  }
  return { entries, desktopOnly }
}

interface ProviderSelectStepProps {
  /** A subscription's sign-in, or the local model's own step */
  onSelect: (choice: ProviderChoice) => void
  /** An API-key provider was chosen: the wizard takes the API-key method, which Finish submits through */
  onChooseApiKey: () => void
  /** Finish on an API-key provider: tests the key and saves the connection */
  onSubmitCredential: (data: ApiKeySubmitData) => void
  status: CredentialStatus
  errorMessage?: string
  /**
   * First open of a cloud workspace (WEB-06 step 7): leave the step without a connection; the composer then says a
   * connection is needed. Not offered inside Settings (its ✕ leaves) nor on the desktop.
   */
  onSkip?: () => void
}

/**
 * ProviderSelectStep — "Choose your provider": the first screen after install, and Settings → AI →
 * Add Connection. As the RC Coding Agent's providers page, one card: a searchable **API Provider**
 * list, then what the chosen provider needs, then Finish.
 *
 * - A subscription (Claude Pro / Max, ChatGPT) signs in with its own flow; the next
 *   step shows its code or device prompt.
 * - An API-key provider shows the key form right here (`ApiKeyInput` with that preset): its key,
 *   its endpoint when it has one, and its models. Finish tests the key and saves the connection.
 * - A local model (Ollama) goes on to its own step.
 *
 * On the desktop there is no "Set up later": the app needs a connection to work. In the cloud (WEB-06) the first open
 * of a workspace offers "Skip for now" (the composer then says a connection is needed), the list holds what a hosted
 * runner can use with the rest under "Only in the desktop app", and a member who is not the owner sees why they cannot
 * add one.
 */
export function ProviderSelectStep({ onSelect, onChooseApiKey, onSubmitCredential, status, errorMessage, onSkip }: ProviderSelectStepProps) {
  const { t } = useTranslation()
  const [selection, setSelection] = useState<Selection | null>(null)
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  // The key form says when Finish can send (WEB-06: an empty key or address, or one the cloud refuses, cannot)
  const [canFinish, setCanFinish] = useState(true)
  const validating = status === 'validating'
  // Inside Settings (Add Connection under the list) the first-run lede says nothing new
  const inline = useContext(StepLayoutInlineContext)
  // In the cloud (WEB-06) the list holds what a hosted runner can use; the rest is in "Only in the desktop app"
  const providerHost = useProviderHost()
  const policy = useCloudProviderPolicy(providerHost)
  // Only the workspace's owner adds connections (D11): others see why, and may go on to the workspace
  const access = useWorkspaceAccessOrOwner()
  const readOnly = providerHost === 'cloud' && access !== 'owner'

  const { entries, desktopOnly } = useMemo(() => providerList(t, providerHost, policy.enabledSignIns), [t, providerHost, policy.enabledSignIns])

  const chosen = selection ? entries.find(entry => sameSelection(entry.selection, selection)) : undefined
  const shown = filterPresets(entries, query)
  const groups: Array<{ group: ProviderEntry['group']; title: string }> = [
    { group: 'subscription', title: t("onboarding.providerForm.groupSubscriptions") },
    { group: 'key', title: t("onboarding.providerForm.groupApiKey") },
    { group: 'local', title: t("onboarding.providerForm.groupLocal") },
  ]

  const choose = (entry: ProviderEntry) => {
    setSelection(entry.selection)
    setOpen(false)
    setQuery('')
    if (entry.selection.kind === 'key') onChooseApiKey()
  }

  const signInLabel = selection?.kind === 'subscription'
    ? t(selection.choice === 'claude' ? "onboarding.credentials.signInClaude" : selection.choice === 'copilot' ? "onboarding.credentials.signInGitHub" : "onboarding.credentials.signInChatGPT")
    : ''

  return (
    <StepFormLayout
      iconElement={<CraftAgentsSymbol className="h-7 text-accent" />}
      title={t("onboarding.providerForm.title")}
      description={inline ? undefined : t("onboarding.providerForm.description")}
      // An API-key provider's form (Custom above all) is the long one: it stays inside the window
      fitWindow={selection?.kind === 'key'}
      actions={
        readOnly ? (
          onSkip ? <ContinueButton onClick={onSkip} data-testid="provider-skip">{t("cloud.ai.continueWithout")}</ContinueButton> : undefined
        ) : (
          <>
            {onSkip && (
              <BackButton onClick={onSkip} disabled={validating} data-testid="provider-skip">{t("cloud.ai.skipForNow")}</BackButton>
            )}
            {selection?.kind === 'key' ? (
              <ContinueButton type="submit" form="api-key-form" loading={validating} loadingText={t("common.validating")} disabled={!canFinish} data-testid="provider-finish">
                {t("onboarding.providerForm.finish")}
              </ContinueButton>
            ) : selection?.kind === 'subscription' ? (
              <ContinueButton onClick={() => onSelect(selection.choice)} className="gap-2" data-testid="provider-sign-in">
                <ExternalLink className="size-4" />
                {signInLabel}
              </ContinueButton>
            ) : selection?.kind === 'local' ? (
              <ContinueButton onClick={() => onSelect('local')} data-testid="provider-continue" />
            ) : (
              <ContinueButton disabled data-testid="provider-continue" />
            )}
          </>
        )
      }
    >
      {readOnly ? (
        <p role="note" className="rounded-lg bg-sunken p-3 text-label text-secondary" data-testid="ai-owner-manages">{t("cloud.ai.ownerManages")}</p>
      ) : (
      <div className="space-y-6">
        {/* API Provider: one searchable list of every way to connect, grouped */}
        <div className="space-y-2">
          <div className="text-label font-medium text-foreground" id="api-provider-label">{t("onboarding.providerForm.provider")}</div>
          <DropdownMenu open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery('') }}>
            <DropdownMenuTrigger
              ref={triggerRef}
              disabled={validating}
              // Named by its label and what it shows ("API Provider DeepSeek"), so the visible text is in its name
              aria-labelledby="api-provider-label api-provider-value"
              className="field-surface motion-press flex h-control w-full items-center gap-2 rounded-md px-3 text-left text-label text-foreground disabled:opacity-60 data-[state=open]:ring-1 data-[state=open]:ring-focus/55"
              data-testid="api-provider"
            >
              {chosen?.icon && <span className="flex size-4 shrink-0 items-center justify-center">{chosen.icon}</span>}
              {!chosen?.icon && chosen && <Key className="size-4 shrink-0 text-secondary" strokeWidth={1.75} />}
              <span id="api-provider-value" className={cn("min-w-0 flex-1 truncate", !chosen && "text-tertiary")}>
                {chosen?.label ?? t("onboarding.providerForm.choose")}
              </span>
              <ChevronDown className="size-3.5 shrink-0 text-tertiary" />
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent
              align="start"
              // A press on the list's own button is the button's to handle: the list that is still
              // closing (Escape, then a quick click) must not close the one that press opens again
              onPointerDownOutside={(e) => { if (triggerRef.current?.contains(e.target as Node)) e.preventDefault() }}
              className="z-floating-menu w-[var(--radix-dropdown-menu-trigger-width)] max-h-[min(440px,var(--radix-dropdown-menu-content-available-height))] overflow-y-auto"
            >
              <div className="mb-1 border-b border-subtle px-1 pb-1.5">
                <div className="field-surface flex h-control items-center rounded-md px-2">
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown') {
                        // Hand the keyboard to the menu's own navigation
                        e.preventDefault()
                        const menu = (e.target as HTMLElement).closest('[role="menu"]')
                        ;(menu?.querySelector('[role="menuitem"]') as HTMLElement | null)?.focus()
                        return
                      }
                      if (e.key === 'Enter' && shown.length > 0) {
                        e.preventDefault()
                        choose(shown[0]!)
                        return
                      }
                      // Typing goes to the field, not to the menu's typeahead
                      if (e.key !== 'Escape' && e.key !== 'Tab') e.stopPropagation()
                    }}
                    placeholder={t("apiSetup.provider.searchProviders")}
                    aria-label={t("apiSetup.provider.searchProviders")}
                    className="w-full bg-transparent text-label text-foreground placeholder:text-tertiary outline-none"
                    autoFocus
                  />
                </div>
              </div>
              {groups.map(({ group, title }) => {
                const items = shown.filter(entry => entry.group === group)
                if (items.length === 0) return null
                return (
                  <div key={group} role="group" aria-label={title}>
                    <div className="px-2 pt-1.5 pb-0.5 text-label-sm text-tertiary">{title}</div>
                    {items.map(entry => (
                      <StyledDropdownMenuItem key={entry.id} onClick={() => choose(entry)} className="justify-between" data-provider={entry.id}>
                        <span className="flex min-w-0 items-center gap-2">
                          {entry.icon && <span className="flex size-4 shrink-0 items-center justify-center">{entry.icon}</span>}
                          <span className="truncate">{entry.label}</span>
                        </span>
                        <Check className={cn("size-3 shrink-0", chosen?.id === entry.id ? "opacity-100" : "opacity-0")} />
                      </StyledDropdownMenuItem>
                    ))}
                  </div>
                )
              })}
              {shown.length === 0 && (
                <div className="px-3 py-2 text-label-sm text-tertiary" role="status">
                  {t("apiSetup.provider.noProviderMatchFound")}
                </div>
              )}
            </StyledDropdownMenuContent>
          </DropdownMenu>
          {/* In the cloud: what a hosted runner cannot use, with why (WEB-06); nothing on the desktop */}
          <DesktopOnlyGroup items={desktopOnly} />
        </div>

        {/* What the chosen provider needs */}
        {selection?.kind === 'key' && (
          <ApiKeyInput
            status={status as ApiKeyStatus}
            errorMessage={errorMessage}
            onSubmit={onSubmitCredential}
            providerType="pi_api_key"
            preset={selection.preset}
            onCanSubmitChange={setCanFinish}
          />
        )}
        {selection?.kind === 'subscription' && (
          <p className="rounded-lg bg-sunken p-3 text-label text-secondary" data-testid="provider-subscription-note">
            {t(selection.choice === 'claude'
              ? "onboarding.providerSelect.claudeProMaxDesc"
              : "onboarding.providerSelect.codexChatGPTDesc")}
          </p>
        )}
        {selection?.kind === 'local' && (
          <p className="rounded-lg bg-sunken p-3 text-label text-secondary">{t("onboarding.providerSelect.localModelDesc")}</p>
        )}
      </div>
      )}
    </StepFormLayout>
  )
}

function sameSelection(a: Selection, b: Selection): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'subscription' && b.kind === 'subscription') return a.choice === b.choice
  if (a.kind === 'key' && b.kind === 'key') return a.preset === b.preset
  return true
}
