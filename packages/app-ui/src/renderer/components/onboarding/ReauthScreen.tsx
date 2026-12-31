import { useState } from "react"
import { useTranslation } from "react-i18next"
import { AlertCircle, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@nexgile/ui"
import { CraftAgentsSymbol } from "@/components/icons/CraftAgentsSymbol"
import { StepFormLayout } from "./primitives"
import { HOST_HEIGHT, HOST_TOP } from "@/components/app-shell/TitleBar"

interface ReauthScreenProps {
  onLogin: () => Promise<void>
  /** Absent where the host offers no reset (the web host, WEB-02) */
  onReset?: () => void
}

/**
 * ReauthScreen - Simple re-login screen for expired sessions
 *
 * Shown when the user has existing workspaces/config but the Craft token
 * is missing or expired. Much simpler than full onboarding - just re-authenticate.
 */
export function ReauthScreen({ onLogin, onReset }: ReauthScreenProps) {
  const { t } = useTranslation()
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleLogin = async () => {
    setIsLoading(true)
    setError(null)
    try {
      await onLogin()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('onboarding.reauth.loginFailed'))
      setIsLoading(false)
    }
  }

  return (
    <div className="overflow-y-auto bg-navigator" style={{ height: HOST_HEIGHT }}>
      {/* Draggable title bar region for transparent window (macOS); below a band that a host shows above the app */}
      <div className="titlebar-drag-region fixed left-0 right-0 h-[50px] z-titlebar" style={{ top: HOST_TOP }} />

      {/* Main content */}
      <main className="flex min-h-full items-center justify-center p-8">
        <StepFormLayout
          iconElement={
            <div className="flex size-16 items-center justify-center rounded-full bg-info-tint">
              <AlertCircle className="size-8 text-info" />
            </div>
          }
          title={t("onboarding.reauth.title")}
          description={
            <>
              {t("onboarding.reauth.expired")}
              <br />
              {t("onboarding.reauth.loginAgain")}
              <br />
              <span className="text-tertiary text-label-sm mt-2 block">
                {t("onboarding.reauth.preserved")}
              </span>
            </>
          }
          actions={
            <div className="flex flex-col gap-3 w-full">
              <Button
                onClick={handleLogin}
                disabled={isLoading}
                variant="primary"
                className="w-full"
                size="lg"
              >
                {isLoading ? (
                  <>
                    <Spinner className="mr-2" />
                    {t("onboarding.reauth.loggingIn")}
                  </>
                ) : (
                  <>
                    <RefreshCw className="mr-2 size-4" />
                    {t("onboarding.reauth.loginWithCraft")}
                  </>
                )}
              </Button>
              {onReset && (
                <Button
                  variant="ghost"
                  onClick={onReset}
                  disabled={isLoading}
                  className="w-full"
                  size="lg"
                >
                  {t("onboarding.reauth.resetApp")}
                </Button>
              )}
            </div>
          }
        >
          {error && (
            <div className="mt-4 p-3 rounded-md bg-destructive-tint">
              <p className="text-label text-destructive">{error}</p>
            </div>
          )}
        </StepFormLayout>
      </main>
    </div>
  )
}
