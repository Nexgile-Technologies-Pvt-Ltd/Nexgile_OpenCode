import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { ArrowLeft } from "lucide-react"
import { Spinner } from "@nexgile/ui"
import { cn } from "@/lib/utils"
import type { CloudWorkspaceChoice, CloudWorkspaceList, CloudWorkspaceOrganisation } from "@nexgile/shared/cloud/types"
import { AddWorkspaceContainer, AddWorkspaceStepHeader, AddWorkspacePrimaryButton, AddWorkspaceSecondaryButton } from "./primitives"
import { AddWorkspace_RadioOption } from "./AddWorkspace_RadioOption"

interface AddWorkspaceStep_OpenCloudProps {
  onBack: () => void
  /** Adds the chosen cloud workspace to this computer's list and opens it */
  onAdd: (choice: CloudWorkspaceChoice) => Promise<void>
  isCreating: boolean
}

/** Workspace states (PLT-07) the step words; any other shows as is. */
const STATE_KEYS: Record<string, string> = {
  pending: "workspace.cloud.state.pending",
  provisioning: "workspace.cloud.state.provisioning",
  starting: "workspace.cloud.state.starting",
  running: "workspace.cloud.state.running",
  stopping: "workspace.cloud.state.stopping",
  stopped: "workspace.cloud.state.stopped",
  failed: "workspace.cloud.state.failed",
  deleting: "workspace.cloud.state.deleting",
}

/**
 * AddWorkspaceStep_OpenCloud - Open a workspace that runs in Nexgile Cloud (HND-05, #470)
 *
 * Lists the cloud workspaces the computer's cloud account may open (owner, editor or viewer), by organisation, and adds
 * the chosen one to the workspace list. It signs in to Nexgile Cloud first when needed. The address comes from the
 * Nexgile Cloud setting, and the gateway tokens from the main process: there is no address or token field here.
 */
export function AddWorkspaceStep_OpenCloud({
  onBack,
  onAdd,
  isCreating,
}: AddWorkspaceStep_OpenCloudProps) {
  const { t } = useTranslation()
  const [list, setList] = useState<CloudWorkspaceList | null>(null)
  const [loadError, setLoadError] = useState<string | undefined>()
  const [signingIn, setSigningIn] = useState(false)
  const [signInMessage, setSignInMessage] = useState<string | undefined>()
  const [orgId, setOrgId] = useState<string | null>(null)
  const [workspaceId, setWorkspaceId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setList(null)
    setLoadError(undefined)
    try {
      const next = await window.electronAPI.listCloudWorkspaces()
      setList(next)
      if (next.state === "ok") {
        const first = next.organisations.find(org => !org.error && org.workspaces.length > 0) ?? next.organisations[0]
        setOrgId(current => current && next.organisations.some(org => org.id === current) ? current : first?.id ?? null)
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const handleSignIn = useCallback(async () => {
    setSigningIn(true)
    setSignInMessage(undefined)
    try {
      const result = await window.electronAPI.signInToCloudAccount()
      if (result.state === "signed_in") await load()
      else if (result.state === "unreachable") setSignInMessage(t("workspace.cloud.unreachable"))
      else if (result.state === "no_address") setSignInMessage(t("workspace.cloud.noAddress"))
      else setSignInMessage(result.message ?? t("workspace.cloud.signInCancelled"))
    } catch (error) {
      setSignInMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setSigningIn(false)
    }
  }, [load, t])

  const organisations: CloudWorkspaceOrganisation[] = list?.state === "ok" ? list.organisations : []
  const organisation = organisations.find(org => org.id === orgId) ?? null
  const workspace = organisation?.workspaces.find(w => w.id === workspaceId) ?? null

  const handleOpen = useCallback(async () => {
    if (!organisation || !workspace) return
    await onAdd({ orgId: organisation.id, orgName: organisation.name, workspaceId: workspace.id, name: workspace.name })
  }, [organisation, workspace, onAdd])

  const busy = isCreating || signingIn

  const body = (() => {
    if (loadError) {
      return (
        <div className="space-y-3 text-center">
          <p className="text-sm text-destructive" role="alert">{loadError}</p>
          <AddWorkspaceSecondaryButton onClick={() => void load()}>{t("common.retry")}</AddWorkspaceSecondaryButton>
        </div>
      )
    }
    if (!list) {
      return (
        <div className="flex justify-center py-6" aria-busy="true">
          <Spinner />
        </div>
      )
    }
    if (list.state === "no_address") {
      return <p className="text-sm text-muted-foreground text-center" role="status">{list.message ?? t("workspace.cloud.noAddress")}</p>
    }
    if (list.state === "unreachable") {
      return (
        <div className="space-y-3 text-center">
          <p className="text-sm text-destructive" role="alert">{t("workspace.cloud.unreachable")}</p>
          <AddWorkspaceSecondaryButton onClick={() => void load()}>{t("common.retry")}</AddWorkspaceSecondaryButton>
        </div>
      )
    }
    if (list.state === "needs_sign_in") {
      return (
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground text-center">{t("workspace.cloud.signInDesc")}</p>
          {signInMessage && <p className="text-sm text-destructive text-center" role="alert">{signInMessage}</p>}
          <AddWorkspacePrimaryButton
            onClick={() => void handleSignIn()}
            disabled={busy}
            loading={signingIn}
            loadingText={t("workspace.cloud.waitingForBrowser")}
            data-testid="open-cloud-sign-in"
          >
            {t("workspace.cloud.signIn")}
          </AddWorkspacePrimaryButton>
        </div>
      )
    }

    return (
      <div className="space-y-6">
        {organisations.length > 1 && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-foreground mb-2">{t("workspace.cloud.organisation")}</legend>
            {organisations.map(org => (
              <AddWorkspace_RadioOption
                key={org.id}
                name="cloud-organisation"
                checked={org.id === orgId}
                onChange={() => { setOrgId(org.id); setWorkspaceId(null) }}
                disabled={busy}
                title={org.name}
                subtitle={org.slug}
              />
            ))}
          </fieldset>
        )}

        <fieldset className="space-y-2" data-testid="open-cloud-workspaces">
          <legend className="text-sm font-medium text-foreground mb-2">
            {organisations.length === 1 && organisation
              ? t("workspace.cloud.workspacesIn", { organisation: organisation.name })
              : t("workspace.cloud.workspaces")}
          </legend>
          {organisation?.error ? (
            <p className="text-sm text-destructive" role="alert">{t("workspace.cloud.unreadable", { organisation: organisation.name })}</p>
          ) : !organisation || organisation.workspaces.length === 0 ? (
            <p className="text-sm text-muted-foreground" role="status">{t("workspace.cloud.none")}</p>
          ) : (
            <div className="max-h-[16rem] overflow-y-auto space-y-2 p-0.5">
              {organisation.workspaces.map(w => (
                <AddWorkspace_RadioOption
                  key={w.id}
                  name="cloud-workspace"
                  checked={w.id === workspaceId}
                  onChange={() => setWorkspaceId(w.id)}
                  disabled={busy}
                  title={w.name}
                  subtitle={`${t(`workspace.cloud.role.${w.role}`)} · ${STATE_KEYS[w.state] ? t(STATE_KEYS[w.state]) : w.state}`}
                />
              ))}
            </div>
          )}
        </fieldset>

        <AddWorkspacePrimaryButton
          onClick={() => void handleOpen()}
          disabled={!workspace || busy}
          loading={isCreating}
          loadingText={t("workspace.opening")}
          data-testid="open-cloud-open"
        >
          {t("common.open")}
        </AddWorkspacePrimaryButton>
      </div>
    )
  })()

  return (
    <AddWorkspaceContainer>
      <button
        onClick={onBack}
        disabled={busy}
        className={cn(
          "self-start flex items-center gap-1 text-sm text-muted-foreground",
          "hover:text-foreground transition-colors mb-4",
          busy && "opacity-50 cursor-not-allowed"
        )}
      >
        <ArrowLeft className="h-4 w-4" />
        {t("common.back")}
      </button>

      <AddWorkspaceStepHeader
        title={t("workspace.cloud.title")}
        description={t("workspace.cloud.description")}
      />

      <div className="mt-6 w-full" aria-live="polite">
        {body}
      </div>
    </AddWorkspaceContainer>
  )
}
