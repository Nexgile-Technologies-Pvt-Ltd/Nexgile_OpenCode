/**
 * Confirmation dialog for nexgilecode://mcp/install links (#69, KR-116).
 *
 * Shows what the link would add (the command a local server runs, or the URL a remote one
 * connects to, plus the security scan's findings) and which mcp.json it goes into. Only
 * "Install" writes anything; the server then appears in Sources.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { writtenOut } from '@nexgile/shared/utils/written-out'
import { toast } from 'sonner'
import { AlertTriangle, Globe, Terminal } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useRegisterModal } from '@/context/ModalContext'
import { navigateFromHere, routes } from '@/lib/navigate'
import { cn } from '@/lib/utils'
import type { McpInstallRequest } from '@/lib/mcp-install-request'
import type { McpInstallPreview } from '../../../shared/types'
import { useRoleAllows } from '@/host'
import { EgressRefusedNotice, hostOf, useEgressCheck } from '@/components/sources/SourceSignIn'
import { useSameOpening } from '@/hooks/useTypedOn'

type Scope = 'workspace' | 'user'

interface McpInstallDialogProps {
  workspaceId: string
  request: McpInstallRequest
  onClose: () => void
}

export default function McpInstallDialog({ workspaceId, request, onClose }: McpInstallDialogProps) {
  const { t } = useTranslation()
  const [preview, setPreview] = React.useState<McpInstallPreview | null>(null)
  const [scope, setScope] = React.useState<Scope>('workspace')
  const [installing, setInstalling] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  useRegisterModal(true, onClose)
  // Adding a server changes every member's sessions: the workspace's owner only, in the cloud (WEB-16, D11)
  const mayInstall = useRoleAllows('mcpConfig:install')
  // A remote server on a host the workspace's allow-list refuses cannot connect from the cloud until an admin adds it
  const remoteHost = preview?.ok && preview.kind === 'remote' ? hostOf(preview.url) : null
  const refused = useEgressCheck(remoteHost ? [remoteHost] : [])

  React.useEffect(() => {
    let cancelled = false
    window.electronAPI.previewMcpInstall(workspaceId, request.name, request.config)
      .then((result) => { if (!cancelled) setPreview(result) })
      .catch((err) => { if (!cancelled) setPreview({ ok: false, error: err instanceof Error ? err.message : String(err) }) })
    return () => { cancelled = true }
  }, [workspaceId, request.name, request.config])

  const sameOpening = useSameOpening(request)
  const install = async () => {
    setInstalling(true)
    setError(null)
    const goFromHere = navigateFromHere()
    const isThisOne = sameOpening()
    try {
      const result = await window.electronAPI.installMcpServer(workspaceId, scope, request.name, request.config)
      if (!result.ok) {
        setError(result.error)
        return
      }
      toast.success(t('mcpInstall.installed', { name: preview?.name ?? request.name ?? '' }), {
        description: t(scope === 'user' ? 'mcpInstall.installedUser' : 'mcpInstall.installedWorkspace'),
      })
      if (isThisOne()) onClose()
      goFromHere(routes.view.sources(result.sourceSlug ? { sourceSlug: result.sourceSlug } : undefined))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setInstalling(false)
    }
  }

  const replaces = !!preview?.existsIn?.includes(scope)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[520px]" data-testid="mcp-install-dialog">
        <DialogHeader>
          <DialogTitle>{t('mcpInstall.title')}</DialogTitle>
          <DialogDescription>
            {preview?.ok
              ? t('mcpInstall.description', { name: preview.name })
              : preview ? t('mcpInstall.invalid') : t('mcpInstall.loading')}
          </DialogDescription>
        </DialogHeader>

        {preview && !preview.ok && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-label text-destructive">{preview.error}</p>
        )}

        {preview?.ok && (
          <div className="flex flex-col gap-3">
            <div className="rounded-lg border border-subtle px-3 py-2.5">
              <div className="flex items-center gap-2 text-label font-medium text-foreground">
                {preview.kind === 'local' ? <Terminal className="size-3.5" aria-hidden /> : <Globe className="size-3.5" aria-hidden />}
                {preview.kind === 'local' ? t('mcpInstall.localRuns') : t('mcpInstall.remoteConnects')}
              </div>
              <code className="mt-1.5 block break-all font-mono text-mono-ui text-foreground" data-testid="mcp-install-target">
                {writtenOut((preview.kind === 'local' ? [preview.command, ...(preview.args ?? [])].join(' ') : preview.url) ?? '')}
              </code>
              {preview.kind === 'local' && !!preview.envNames?.length && (
                <p className="mt-1.5 text-label-sm text-muted-foreground">{t('mcpInstall.env', { names: preview.envNames.join(', ') })}</p>
              )}
              {preview.kind === 'remote' && !!preview.headerNames?.length && (
                <p className="mt-1.5 text-label-sm text-muted-foreground">{t('mcpInstall.headers', { names: preview.headerNames.join(', ') })}</p>
              )}
              <EgressRefusedNotice refused={refused} className="mt-1.5 flex flex-col gap-1 text-label-sm text-info" />
            </div>

            {!!preview.findings?.length && (
              <ul className="flex flex-col gap-1" aria-label={t('mcpInstall.findings')}>
                {preview.findings.map((finding, index) => (
                  <li key={index} className="flex items-start gap-1.5 text-label text-info">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>{finding.message}</span>
                  </li>
                ))}
              </ul>
            )}

            <fieldset className="flex min-w-0 flex-col gap-1.5">
              <legend className="mb-1 text-label font-medium text-foreground">{t('mcpInstall.addTo')}</legend>
              {(['workspace', 'user'] as const).map((option) => (
                <label
                  key={option}
                  className={cn(
                    'flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2',
                    scope === option ? 'border-accent bg-accent/5' : 'border-subtle',
                  )}
                >
                  <input
                    type="radio"
                    name="mcp-install-scope"
                    value={option}
                    checked={scope === option}
                    onChange={() => setScope(option)}
                    className="mt-1"
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-label text-foreground">{t(option === 'workspace' ? 'mcpInstall.scopeWorkspace' : 'mcpInstall.scopeUser')}</span>
                    <span className="truncate font-mono text-label-sm text-muted-foreground" title={option === 'workspace' ? preview.workspacePath : preview.userPath}>
                      {option === 'workspace' ? preview.workspacePath : preview.userPath}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>

            {replaces && <p className="text-label text-info">{t('mcpInstall.replaces')}</p>}
            <p className="text-label-sm text-muted-foreground">{t('mcpInstall.trustWarning')}</p>
          </div>
        )}

        {error && <p role="alert" className="text-label text-destructive">{error}</p>}
        {preview?.ok && !mayInstall && <p className="text-label text-secondary" data-testid="mcp-install-owner-only">{t('cloud.sources.ownerOnly')}</p>}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          {preview?.ok && mayInstall && (
            <Button variant="primary" onClick={() => { void install() }} disabled={installing}>
              {t('mcpInstall.install')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
