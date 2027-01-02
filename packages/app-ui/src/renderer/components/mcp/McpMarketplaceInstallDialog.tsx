/**
 * Install dialog of the MCP marketplace (MCP-02, #167).
 *
 * Shows what the server runs or connects to, its runtime requirement (Node.js, Python or
 * Docker) and whether this computer has it, asks **Install to** Global (user mcp.json) or This
 * folder (the folder's `.nexgile/mcp.json`), and asks for the values the server needs. Secret
 * values go to the credential store, never into mcp.json. The security scan's findings (➕, as
 * for install links) are shown before Add ("Save and add" when it asks for values). A failed
 * install offers Open configuration, the file it would have written.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, Globe, KeyRound, Terminal } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { Spinner, usePlatform } from '@nexgile/ui'
import { openSettingsFile } from '@/lib/settings-file'
import { useRegisterModal } from '@/context/ModalContext'
import { cn } from '@/lib/utils'
import { useRoleAllows } from '@/host'
import { EgressRefusedNotice, hostOf, useEgressCheck } from '@/components/sources/SourceSignIn'
import type { McpInstallInfo, McpInstallScope, McpInstallSummary } from '@nexgile/shared/catalog/types'
import { writtenOut } from '@nexgile/shared/utils/written-out'
import { useSameOpening } from '@/hooks/useTypedOn'
import { SavingFields } from '@/components/ui/saving-fields'

const RUNTIME_KEYS = {
  node: 'mcpMarketplace.runtime.node',
  python: 'mcpMarketplace.runtime.python',
  docker: 'mcpMarketplace.runtime.docker',
  remote: 'mcpMarketplace.runtime.remote',
} as const

interface McpMarketplaceInstallDialogProps {
  workspaceId: string
  sessionId: string | null
  registryId: string
  entryId: string
  sourceName?: string
  onClose: () => void
  onInstalled: (install: McpInstallSummary) => void
}

export default function McpMarketplaceInstallDialog({ workspaceId, sessionId, registryId, entryId, sourceName, onClose, onInstalled }: McpMarketplaceInstallDialogProps) {
  const { t } = useTranslation()
  const { onOpenFileExternal, onOpenFile } = usePlatform()
  const openInEditor = onOpenFileExternal ?? onOpenFile
  const [info, setInfo] = React.useState<McpInstallInfo | null | undefined>(undefined)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [scope, setScope] = React.useState<McpInstallScope>('global')
  const [values, setValues] = React.useState<Record<string, string>>({})
  const [installing, setInstalling] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  useRegisterModal(true, onClose)

  React.useEffect(() => {
    let cancelled = false
    window.electronAPI.getMcpMarketplaceInstallInfo(workspaceId, { registryId, entryId, ...(sourceName ? { sourceName } : {}), ...(sessionId ? { sessionId } : {}) })
      .then((result) => {
        if (cancelled) return
        setInfo(result)
        const defaults: Record<string, string> = {}
        for (const input of result?.entry.inputs ?? []) if (input.default && !input.isSecret) defaults[input.name] = input.default
        setValues(defaults)
      })
      .catch((err) => { if (!cancelled) { setInfo(null); setLoadError(err instanceof Error ? err.message : String(err)) } })
    return () => { cancelled = true }
  }, [workspaceId, sessionId, registryId, entryId, sourceName])

  const entry = info?.entry
  const inputs = entry?.inputs ?? []
  const missing = inputs.filter(i => i.isRequired && !(values[i.name] ?? '').trim()).map(i => i.name)
  const installedHere = info?.installs.find(i => i.scope === scope)
  const local = !!entry?.mcp.command
  // Installing changes every member's sessions: the workspace's owner only, in the cloud (WEB-16, D11)
  const mayInstall = useRoleAllows('mcpConfig:marketplaceInstall')
  // A remote server on a host the workspace's allow-list refuses cannot connect from the cloud until an admin adds it
  const remoteHost = entry && !local ? hostOf(entry.mcp.url) : null
  const refused = useEgressCheck(remoteHost ? [remoteHost] : [])
  // Where to find out how to get a key: the server's own page
  const credentialPage = [entry?.homepage, entry?.repository].find(url => !!url && /^https?:\/\//.test(url))
  const configPath = scope === 'global' ? info?.globalPath : info?.projectPath

  const sameOpening = useSameOpening(entryId)
  const install = async () => {
    if (!entry) return
    setInstalling(true)
    setError(null)
    const isThisOne = sameOpening()
    try {
      const filled = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ''))
      const result = await window.electronAPI.installMcpFromMarketplace(workspaceId, {
        registryId,
        entryId,
        ...(sourceName ? { sourceName } : {}),
        scope,
        values: filled,
        ...(sessionId ? { sessionId } : {}),
      })
      if (!result.ok || !result.install) {
        setError(result.error ?? t('mcpMarketplace.install.failed'))
        return
      }
      toast.success(t('mcpInstall.installed', { name: entry.name }), {
        description: t(scope === 'global' ? 'mcpMarketplace.install.installedGlobal' : 'mcpMarketplace.install.installedProject'),
      })
      onInstalled(result.install)
      if (isThisOne()) onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setInstalling(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[560px]" data-testid="mcp-marketplace-install-dialog">
        <DialogHeader>
          <DialogTitle>{entry ? t('mcpMarketplace.install.title', { name: entry.name }) : t('mcpInstall.title')}</DialogTitle>
          <DialogDescription>
            {info === undefined
              ? t('mcpMarketplace.install.loading')
              : entry
                ? [t('settings.directory.fromRegistry', { name: info!.registryName }), entry.version ? t('mcpMarketplace.version', { version: entry.version }) : null].filter(Boolean).join(' · ')
                : t('mcpMarketplace.install.notFound')}
          </DialogDescription>
        </DialogHeader>

        {info === undefined && (
          <div className="flex justify-center py-6"><Spinner className="text-lg text-tertiary" /></div>
        )}
        {loadError && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-label text-destructive">{loadError}</p>}

        {entry && info && (
          <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto pr-1">
            <div className="rounded-lg border border-subtle px-3 py-2.5">
              <div className="flex items-center gap-2 text-label font-medium text-foreground">
                {local ? <Terminal className="size-3.5" aria-hidden /> : <Globe className="size-3.5" aria-hidden />}
                {local ? t('mcpInstall.localRuns') : t('mcpInstall.remoteConnects')}
              </div>
              <code className="mt-1.5 block break-all font-mono text-mono-ui text-foreground" data-testid="mcp-marketplace-install-target">
                {writtenOut((local ? [entry.mcp.command, ...(entry.mcp.args ?? [])].join(' ') : entry.mcp.url) ?? '')}
              </code>
              <EgressRefusedNotice refused={refused} className="mt-1.5 flex flex-col gap-1 text-label-sm text-info" />
            </div>

            {info.runtime && (
              <div
                className="flex items-start gap-2 rounded-lg border border-subtle px-3 py-2.5 text-label"
                data-testid="mcp-marketplace-runtime"
                data-installed={info.runtime.installed ? 'true' : 'false'}
              >
                {info.runtime.installed
                  ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden />
                  : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-info" aria-hidden />}
                <div className="min-w-0">
                  <p className="text-foreground">
                    {info.runtime.runtime === 'remote'
                      ? t('mcpMarketplace.install.runtimeRemote')
                      : t('mcpMarketplace.install.requires', { runtime: t(RUNTIME_KEYS[info.runtime.runtime]) })}
                  </p>
                  {info.runtime.runtime !== 'remote' && (
                    <p className={cn('text-label-sm', info.runtime.installed ? 'text-secondary' : 'text-info')}>
                      {info.runtime.installed && info.runtime.found
                        ? t('mcpMarketplace.install.runtimeFound', { command: info.runtime.found.command, path: info.runtime.found.path })
                        : t('mcpMarketplace.install.runtimeMissing', { commands: info.runtime.commands.join(', ') })}
                    </p>
                  )}
                </div>
              </div>
            )}

            {info.findings.length > 0 && (
              <ul className="flex flex-col gap-1" aria-label={t('mcpInstall.findings')}>
                {info.findings.map((finding, index) => (
                  <li key={index} className="flex items-start gap-1.5 text-label text-info">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>{finding.message}</span>
                  </li>
                ))}
              </ul>
            )}

            <SavingFields saving={installing} className="contents">
            <fieldset className="flex min-w-0 flex-col gap-1.5">
              <legend className="mb-1 text-label font-medium text-foreground">{t('mcpMarketplace.install.installTo')}</legend>
              {(['global', 'project'] as const).map((option) => {
                const path = option === 'global' ? info.globalPath : info.projectPath
                const disabled = option === 'project' && !info.projectPath
                return (
                  <label
                    key={option}
                    className={cn(
                      'flex items-start gap-2.5 rounded-md border px-3 py-2',
                      disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                      scope === option ? 'border-accent bg-accent/5' : 'border-subtle',
                    )}
                  >
                    <input
                      type="radio"
                      name="mcp-marketplace-scope"
                      value={option}
                      checked={scope === option}
                      disabled={disabled}
                      onChange={() => setScope(option)}
                      className="mt-1"
                    />
                    <span className="flex min-w-0 flex-col">
                      <span className="text-label text-foreground">{t(option === 'global' ? 'mcpMarketplace.install.scopeGlobal' : 'mcpMarketplace.install.scopeProject')}</span>
                      <span className="text-label-sm text-secondary">{t(option === 'global' ? 'mcpMarketplace.install.scopeGlobalDesc' : 'mcpMarketplace.install.scopeProjectDesc')}</span>
                      <span className="truncate font-mono text-label-sm text-muted-foreground" title={path ?? undefined}>
                        {path ?? t('mcpMarketplace.install.noProject')}
                      </span>
                    </span>
                  </label>
                )
              })}
            </fieldset>
            {installedHere && <p className="text-label text-info">{t('mcpMarketplace.install.reinstall')}</p>}

            {inputs.length > 0 && (
              <section className="flex flex-col gap-2" aria-label={t('mcpMarketplace.install.credentials')} data-testid="mcp-marketplace-credentials">
                <div className="flex items-center gap-2 text-label font-medium text-foreground">
                  <KeyRound className="size-3.5" aria-hidden />
                  {t('mcpMarketplace.install.credentials')}
                </div>
                <p className="text-label-sm text-secondary">{t('mcpMarketplace.install.credentialsHint')}</p>
                {inputs.map((input) => (
                  <label key={input.name} className="flex flex-col gap-1">
                    <span className="flex items-center gap-1.5 text-label text-foreground">
                      <span className="font-mono">{input.name}</span>
                      {input.isRequired && <span className="text-caption text-destructive">{t('mcpMarketplace.install.required')}</span>}
                      {input.isSecret && <span className="rounded-sm bg-fill-hover px-1 text-caption text-secondary">{t('mcpMarketplace.install.secret')}</span>}
                    </span>
                    {input.description && <span className="text-label-sm text-secondary">{input.description}</span>}
                    <Input
                      type={input.isSecret ? 'password' : 'text'}
                      autoComplete="off"
                      spellCheck={false} {...(input.isSecret && KEY_FIELD)}
                      aria-label={input.name}
                      placeholder={input.default && !input.isSecret ? input.default : undefined}
                      value={values[input.name] ?? ''}
                      onChange={(e) => setValues(current => ({ ...current, [input.name]: e.target.value }))}
                    />
                  </label>
                ))}
                {inputs.some(i => !i.isSecret) && <p className="text-label-sm text-muted-foreground">{t('mcpMarketplace.install.secretsNote')}</p>}
                {credentialPage && (
                  <button
                    type="button"
                    className="self-start text-label-sm text-accent hover:underline"
                    onClick={() => void window.electronAPI.openUrl(credentialPage)}
                  >
                    {t('mcpMarketplace.install.getCredential')}
                  </button>
                )}
              </section>
            )}
            </SavingFields>

            <p className="text-label-sm text-muted-foreground">{t('mcpInstall.trustWarning')}</p>
          </div>
        )}

        {error && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-label text-destructive">
            <span className="min-w-0 flex-1">{error}</span>
            {configPath && (
              <Button variant="ghost" size="sm" onClick={() => openSettingsFile(configPath, openInEditor)}>
                {t('mcpMarketplace.install.openConfiguration')}
              </Button>
            )}
          </div>
        )}

        {entry && !mayInstall && <p className="text-label text-secondary" data-testid="mcp-marketplace-owner-only">{t('cloud.sources.ownerOnly')}</p>}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          {entry && mayInstall && (
            <Button
              variant="primary"
              onClick={() => { void install() }}
              disabled={installing || missing.length > 0}
              title={missing.length > 0 ? t('mcpMarketplace.install.missing', { names: missing.join(', ') }) : undefined}
            >
              {installing ? <Spinner className="text-sm" /> : null}
              {installing
                ? t('mcpMarketplace.install.installing')
                : t(inputs.length > 0 ? 'mcpMarketplace.install.saveAndAdd' : 'mcpMarketplace.install.action')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
