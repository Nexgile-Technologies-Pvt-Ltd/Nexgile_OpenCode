/**
 * Open in browser: what the browser tab draws (`artifact-web.tsx` built its `window.electronAPI`
 * first). The app's own browser view of one creation (`ArtifactBrowserWindow`: the version
 * picker, Comment, Edit, Export and the ⋯ menu), in the providers it needs and nothing of the
 * app's shell: no sidebars, no chats. What leads elsewhere (Open in chat, the gallery) shows in
 * the app (`NavigationContext` → `showInMainWindow`).
 */

import * as React from 'react'
import ReactDOM from 'react-dom/client'
import { Provider as JotaiProvider, useSetAtom } from 'jotai'
import { initReactI18next } from 'react-i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { setupI18n, i18n } from '@nexgile/shared/i18n'
import { ActionRegistryProvider } from '@/actions'
import { PlatformProvider, ShikiThemeProvider, TooltipProvider } from '@nexgile/ui'
import { AppShellProvider, type AppShellContextType } from '@/context/AppShellContext'
import { DismissibleLayerProvider } from '@/context/DismissibleLayerContext'
import { FocusProvider } from '@/context/FocusContext'
import { ModalProvider } from '@/context/ModalContext'
import { ThemeProvider } from '@/context/ThemeContext'
import { NavigationProvider } from '@/contexts/NavigationContext'
import { windowWorkspaceIdAtom } from '@/atoms/sessions'
import { useTheme } from '@/hooks/useTheme'
import { Toaster } from '@/components/ui/sonner'
import { ConfirmDialogHost } from '@/components/ui/confirm-dialog'
import { ArtifactBrowserWindow } from '@/components/artifacts/ArtifactBrowserWindow'
import { ARTIFACT_WINDOW } from '@/lib/artifact-window'
import type { Workspace } from '../shared/types'
import './index.css'
// Artifact renderers register themselves with the viewer's registry (ART-16 #249)
import './components/artifacts/renderers'

setupI18n([LanguageDetector, initReactI18next])

const workspaceId = new URLSearchParams(window.location.search).get('workspaceId')

function notInTheBrowser(): never {
  throw new Error(i18n.t('artifacts.browser.onlyInApp'))
}

/** The app shell's context, as far as a creation's view uses it: its workspace, and links. */
function useBrowserShellValue(): AppShellContextType {
  const [workspaces, setWorkspaces] = React.useState<Workspace[]>([])
  React.useEffect(() => {
    let live = true
    window.electronAPI.getWorkspaces()
      .then(list => { if (live) setWorkspaces(list) })
      .catch(err => console.warn('[artifact-web] Could not read the workspaces:', err))
    return () => { live = false }
  }, [])
  const slug = workspaces.find(workspace => workspace.id === workspaceId)?.slug ?? null

  return React.useMemo(() => ({
    workspaces,
    activeWorkspaceId: workspaceId,
    activeWorkspaceSlug: slug,
    llmConnections: [],
    pendingPermissions: new Map(),
    pendingCredentials: new Map(),
    getDraft: () => '',
    sessionOptions: new Map(),
    onCreateSession: notInTheBrowser,
    onSendMessage: notInTheBrowser,
    onOpenUrl: (url: string) => { void window.electronAPI.openUrl(url) },
  } as unknown as AppShellContextType), [workspaces, slug])
}

function BrowserView() {
  const setWindowWorkspaceId = useSetAtom(windowWorkspaceIdAtom)
  React.useEffect(() => { setWindowWorkspaceId(workspaceId) }, [setWindowWorkspaceId])
  const { shikiTheme } = useTheme()
  const shell = useBrowserShellValue()
  const platformActions = React.useMemo(() => ({
    onOpenUrl: (url: string) => { void window.electronAPI.openUrl(url) },
  }), [])

  if (!ARTIFACT_WINDOW || !workspaceId) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground" data-testid="artifact-web-missing">
        {i18n.t('artifacts.browser.missing')}
      </div>
    )
  }

  return (
    <PlatformProvider actions={platformActions}>
      <ShikiThemeProvider shikiTheme={shikiTheme}>
        <ActionRegistryProvider>
          <FocusProvider>
            <DismissibleLayerProvider>
              <ModalProvider>
                <TooltipProvider>
                  <NavigationProvider
                    workspaceId={workspaceId}
                    workspaceSlug={shell.activeWorkspaceSlug}
                    onCreateSession={notInTheBrowser}
                    isReady
                    isSessionsReady
                  >
                    <AppShellProvider value={shell}>
                      <div className="h-full text-foreground">
                        <ArtifactBrowserWindow target={ARTIFACT_WINDOW} />
                      </div>
                    </AppShellProvider>
                  </NavigationProvider>
                </TooltipProvider>
              </ModalProvider>
            </DismissibleLayerProvider>
          </FocusProvider>
        </ActionRegistryProvider>
      </ShikiThemeProvider>
    </PlatformProvider>
  )
}

function Root() {
  return (
    <ThemeProvider activeWorkspaceId={workspaceId}>
      <BrowserView />
      <Toaster />
      <ConfirmDialogHost />
    </ThemeProvider>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <JotaiProvider>
      <Root />
    </JotaiProvider>
  </React.StrictMode>,
)
