/**
 * Publish to organisation (SAG-03 steps 4 and 5): a skill sent to an organisation's Skills Library, as a new version;
 * the answer is that version and whether it waits for review, or why it was refused.
 *
 * - **Desktop** (step 5): while this computer is signed in to Nexgile Cloud (HND-03), a workspace, project or global
 *   skill goes to one of the account's organisations (with more than one, the person picks which). The main process
 *   packs and sends the folder (`skills:publishToLibrary`).
 * - **Web app** (step 4): in a cloud workspace, such a skill goes to the workspace's own organisation,
 *   which the web host names (`libraryOrganisation`, set only for people who may publish there). The web host calls
 *   the platform's publish route, which has the workspace's runner pack the folder (`skills:exportBundle`).
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Info_Section } from '@/components/info'
import { useHostCapabilities, useLibraryOrganisation } from '@/host'
import type { SkillPublishResult, SkillPublishSource } from '@nexgile/shared/skills/library-publish-types'

const PUBLISHABLE: ReadonlySet<string> = new Set<SkillPublishSource>(['global', 'workspace', 'project'])

type Organisation = { id: string; name: string }

export function SkillPublishSection({ workspaceId, slug, source, ownCopyPath, workingDirectory }: {
  workspaceId: string
  slug: string
  source: string
  /** Where the person's own copy lies when the Skills Library's version is the one in use */
  ownCopyPath?: string
  workingDirectory?: string
}) {
  const { t } = useTranslation()
  const capabilities = useHostCapabilities()
  const hostOrganisation = useLibraryOrganisation()
  const onWeb = capabilities.kind === 'web'
  const [organisations, setOrganisations] = React.useState<Organisation[] | null>(null)
  const [orgId, setOrgId] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [result, setResult] = React.useState<SkillPublishResult | null>(null)
  const pickerId = React.useId()
  const publishable = PUBLISHABLE.has(source)
    && typeof window.electronAPI.publishSkillToLibrary === 'function'
    && capabilities.isMethodAvailable('publishSkillToLibrary')

  // The web app: the workspace's own organisation, when the host names one
  const hostOrgId = hostOrganisation?.id
  const hostOrgName = hostOrganisation?.name
  React.useEffect(() => {
    if (!publishable || !onWeb) return
    const orgs = hostOrgId && hostOrgName ? [{ id: hostOrgId, name: hostOrgName }] : []
    setOrganisations(orgs)
    setOrgId(orgs[0]?.id ?? '')
  }, [publishable, onWeb, hostOrgId, hostOrgName])

  // The desktop: the account's organisations, while it is signed in (read again when the account changes)
  React.useEffect(() => {
    if (!publishable || onWeb) return
    let alive = true
    const read = async () => {
      try {
        const status = await window.electronAPI.getCloudSpecsStatus(workspaceId)
        if (!alive) return
        const orgs = status.account.signedIn ? (status.me?.organisations ?? []).map(o => ({ id: o.id, name: o.name })) : []
        setOrganisations(orgs)
        setOrgId(current => (orgs.some(o => o.id === current) ? current : orgs[0]?.id ?? ''))
      } catch {
        if (alive) setOrganisations([])
      }
    }
    void read()
    const off = window.electronAPI.onCloudSpecsChanged?.(() => { void read() })
    return () => {
      alive = false
      off?.()
    }
  }, [publishable, onWeb, workspaceId])

  // Another skill: the last answer was about the one before
  React.useEffect(() => { setResult(null) }, [slug, source])

  if (!publishable || !organisations || organisations.length === 0) return null
  const org = organisations.find(o => o.id === orgId)

  const publish = async () => {
    if (!org) return
    setBusy(true)
    setResult(null)
    try {
      setResult(await window.electronAPI.publishSkillToLibrary(workspaceId, {
        slug,
        source: source as SkillPublishSource,
        orgId: org.id,
        ...(workingDirectory ? { workingDirectory } : {}),
      }))
    } catch (error) {
      setResult({ ok: false, code: 'failed', message: error instanceof Error ? error.message : String(error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Info_Section title={t('skillInfo.publish.title')}>
      <div className="flex flex-col gap-3 px-3.5 py-3" data-testid="skill-publish">
        <p className="m-0 text-label-sm text-secondary">{t('skillInfo.publish.intro')}</p>
        {ownCopyPath && (
          <p className="m-0 text-label-sm text-secondary [overflow-wrap:anywhere]" data-testid="skill-publish-own-copy">
            {t('skillInfo.publish.ownCopy', { path: ownCopyPath })}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {organisations.length > 1 && (
            <>
              <label htmlFor={pickerId} className="text-label-sm font-medium">{t('skillInfo.publish.organisation')}</label>
              <select
                id={pickerId}
                value={orgId}
                disabled={busy}
                onChange={(event) => setOrgId(event.target.value)}
                className="h-7 rounded-[6px] border border-[color:var(--border-control)] bg-background px-1.5 text-label-sm"
                data-testid="skill-publish-organisation"
              >
                {organisations.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </>
          )}
          <Button type="button" size="sm" onClick={() => { void publish() }} disabled={busy || !org} data-testid="skill-publish-button">
            <Upload className="size-3.5" aria-hidden />
            {busy ? t('skillInfo.publish.publishing') : organisations.length > 1 || !org ? t('skillInfo.publish.button') : t('skillInfo.publish.buttonTo', { org: org.name })}
          </Button>
        </div>
        <div aria-live="polite" data-testid="skill-publish-result">
          {result?.ok === true && (
            <p className="m-0 text-label-sm text-secondary" data-review={result.review}>
              {result.review === 'pending'
                ? t('skillInfo.publish.pending', { version: result.version, org: result.orgName })
                : result.review === 'approved'
                  ? t('skillInfo.publish.approved', { version: result.version, org: result.orgName })
                  : t('skillInfo.publish.rejected', { version: result.version, org: result.orgName })}
              {result.scan.high + result.scan.medium + result.scan.low > 0 && (
                <> {t('skillInfo.publish.scan', { high: result.scan.high, medium: result.scan.medium, low: result.scan.low })}</>
              )}
            </p>
          )}
          {result?.ok === false && (
            <div className="text-label-sm text-destructive" role="alert" data-code={result.code}>
              <p className="m-0 [overflow-wrap:anywhere]">{t('skillInfo.publish.failed', { message: result.message })}</p>
              {result.findings && result.findings.length > 0 && (
                <p className="m-0 mt-1 font-mono text-mono-ui [overflow-wrap:anywhere]">{result.findings.join(', ')}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </Info_Section>
  )
}
