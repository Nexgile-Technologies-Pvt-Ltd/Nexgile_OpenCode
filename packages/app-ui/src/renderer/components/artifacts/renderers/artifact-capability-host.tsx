/**
 * The viewer's side of a page's capabilities (ART-45, #278).
 *
 * - `useArtifactCapabilityHost` listens to the page frame inside `frameBoxRef` (its window, an
 *   opaque origin) for `window.nexgile` calls, forwards each to the server (`callArtifactCapability`,
 *   where every check is made), and answers the frame. When the server says the person has not
 *   answered yet, it asks with `ArtifactCapabilityQuestion` above the page, records the answer and
 *   calls again. One question at a time: a second capability asked meanwhile gets `busy`.
 * - `downloads.offer` is checked by the server without its bytes, then shows the Save dialog; the
 *   file is written only when the person picks a place (Cancel answers `cancelled`).
 * - `artifact.publish` builds on the version the frame was drawn from; after a save the next call
 *   builds on the saved one, and the view draws the new version.
 * - Opening a page asks nothing: a question is only shown for a call.
 * - A person who can only view the workspace (cloud) is asked nothing: the page reads its rows for them, and a
 *   change answers `read_only`, with a notice.
 * - `db` (ART-46): when the rows change (this page, another view, the agent), the server's
 *   `artifacts:changed` push (change `rows`) is passed to the frame as a `rows` message, and the
 *   page's `db.watch` lists again. Nothing of the rows travels in it: the page reads them itself.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldQuestion } from 'lucide-react'
import { toast } from 'sonner'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { useRoleAllows } from '@/host'
import { Button } from '@/components/ui/button'
import {
  ArtifactCapabilityRateLimiter,
  capabilityError,
  capabilityResultMessage,
  capabilityRowsMessage,
  parseCapabilityCall,
  resolveCapabilityCall,
  validateOfferArgs,
  validatePublishArgs,
  type ArtifactCapability,
  type ArtifactCapabilityCallResult,
  type CapabilityOutcome,
} from '@nexgile/shared/artifacts/capabilities'

export interface CapabilityHostOptions {
  /** The element the page's iframe is drawn in. */
  frameBoxRef: React.RefObject<HTMLElement | null>
  workspaceId: string
  artifactId: string
  /** The version the frame shows. */
  version: number
  isLatest: boolean
  declared: readonly ArtifactCapability[]
  /** False on a card: no bridge at all. */
  enabled: boolean
}

export interface CapabilityHost {
  /** The capability the page is asking for now, or null. */
  question: ArtifactCapability | null
  answer: (allowed: boolean) => void
}

const frameLimiter = new ArtifactCapabilityRateLimiter()

/** Text of a refusal from the transport (an RPC that threw), without Electron's prefix. */
function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export function useArtifactCapabilityHost(options: CapabilityHostOptions): CapabilityHost {
  const { t } = useTranslation()
  const { frameBoxRef, workspaceId, artifactId, version, isLatest, declared, enabled } = options
  // In a shared workspace the answer counts for every member, so only its owner is asked
  const mayAnswer = useRoleAllows(RPC_CHANNELS.artifacts.SET_CAPABILITY_GRANT)
  const [question, setQuestion] = React.useState<ArtifactCapability | null>(null)
  const waiting = React.useRef<{ capability: ArtifactCapability; resolve: Array<(allowed: boolean) => void> } | null>(null)
  const base = React.useRef(version)
  const busy = React.useRef({ publish: false, offer: false })
  React.useEffect(() => { base.current = version }, [version])
  // A question belongs to the page load that asked it: a new artifact or version puts it away
  React.useEffect(() => () => {
    waiting.current?.resolve.forEach(resolve => resolve(false))
    waiting.current = null
    setQuestion(null)
  }, [artifactId, version])

  const ask = React.useCallback((capability: ArtifactCapability): Promise<boolean> | null => {
    if (waiting.current && waiting.current.capability !== capability) return null
    return new Promise<boolean>(resolve => {
      if (waiting.current) waiting.current.resolve.push(resolve)
      else {
        waiting.current = { capability, resolve: [resolve] }
        setQuestion(capability)
      }
    })
  }, [])

  const answer = React.useCallback((allowed: boolean) => {
    const pending = waiting.current
    if (!pending) return
    waiting.current = null
    setQuestion(null)
    void window.electronAPI
      .setArtifactCapabilityGrant(workspaceId, artifactId, pending.capability, allowed ? 'allow' : 'deny')
      .then(() => pending.resolve.forEach(resolve => resolve(allowed)))
      .catch((error: unknown) => {
        toast.error(t('artifacts.capabilities.answerFailed'), { description: errorText(error) })
        pending.resolve.forEach(resolve => resolve(false))
      })
  }, [workspaceId, artifactId, t])

  /** One call through the server, with the question asked once when it needs it. */
  const viaServer = React.useCallback(async (capability: ArtifactCapability, method: string, args: unknown[]): Promise<CapabilityOutcome> => {
    const send = (): Promise<ArtifactCapabilityCallResult> =>
      window.electronAPI.callArtifactCapability(workspaceId, { id: artifactId, base: base.current, capability, method, args })
    let result = await send()
    if (!result.ok && result.error.code === 'needs_consent' && !mayAnswer) {
      toast.error(t('cloud.workspace.ownerOnlyRefused'), { id: 'artifact-owner-only' })
      return capabilityError('not_granted', t('artifacts.capabilities.refused.onlyTheOwnerOfThisWorkspace'))
    }
    if (!result.ok && result.error.code === 'needs_consent') {
      const asked = ask(capability)
      if (!asked) return capabilityError('busy', t('artifacts.capabilities.refused.thePageIsAlreadyAskingAbout'))
      if (!(await asked)) return capabilityError('not_granted', t('artifacts.capabilities.refused.notAllowedForThisPage'))
      result = await send()
    }
    if (!result.ok && result.error.code === 'needs_consent') return capabilityError('not_granted', t('artifacts.capabilities.refused.notAllowedForThisPage'))
    // A page may say nothing about a refused change, so a person who can only view the workspace is told here
    if (!result.ok && result.error.code === 'read_only') toast.error(t('cloud.workspace.viewOnlyRefused'), { id: 'artifact-view-only' })
    return result as CapabilityOutcome
  }, [workspaceId, artifactId, ask, mayAnswer, t])

  const handle = React.useCallback(async (name: string, method: string, args: unknown[]): Promise<CapabilityOutcome> => {
    const resolved = resolveCapabilityCall(declared, name, method)
    if (!resolved.ok) return resolved
    const { capability } = resolved.value
    if (!frameLimiter.take(`${workspaceId}:${artifactId}`, method)) {
      return capabilityError('rate_limited', t('artifacts.capabilities.refused.thisPageMadeTooManyCalls'))
    }

    if (capability === 'artifact' && method === 'publish') {
      if (!isLatest) return capabilityError('stale', t('artifacts.capabilities.refused.thisIsAnOlderVersionOf'))
      const checked = validatePublishArgs(args)
      if (!checked.ok) return checked
      if (busy.current.publish) return capabilityError('busy', t('artifacts.capabilities.refused.thePageIsAlreadySaving'))
      busy.current.publish = true
      try {
        const result = await viaServer(capability, method, [checked.value.html])
        if (result.ok) {
          const saved = (result.value as { version?: number } | null)?.version
          if (typeof saved === 'number') base.current = saved
        }
        return result
      } finally {
        busy.current.publish = false
      }
    }

    if (capability === 'downloads' && method === 'offer') {
      const checked = validateOfferArgs(args)
      if (!checked.ok) return checked
      if (busy.current.offer) return capabilityError('busy', t('artifacts.capabilities.refused.stillSaving'))
      busy.current.offer = true
      try {
        const file = checked.value
        const allowed = await viaServer(capability, method, [{ name: file.name, mime: file.mime, sizeBytes: file.sizeBytes }])
        if (!allowed.ok) return allowed
        const name = (allowed.value as { name?: string } | null)?.name ?? file.name
        const saved = await window.electronAPI.saveTextFile({
          defaultFileName: name,
          title: t('artifacts.capabilities.saveTitle'),
          ...(file.base64 !== undefined ? { content: file.base64, encoding: 'base64' as const } : { content: file.text ?? '' }),
        })
        if (!saved) return capabilityError('cancelled', t('artifacts.capabilities.refused.theFileWasNotSaved'))
        return { ok: true, value: { saved: true } }
      } finally {
        busy.current.offer = false
      }
    }

    return viaServer(capability, method, args)
  }, [declared, workspaceId, artifactId, isLatest, viaServer, t])

  React.useEffect(() => {
    if (!enabled || declared.length === 0) return
    const onMessage = (event: MessageEvent) => {
      const frame = frameBoxRef.current?.querySelector('iframe')?.contentWindow
      if (!frame || event.source !== frame) return
      // The frame never has allow-same-origin: its origin is opaque
      if (event.origin !== 'null') return
      const call = parseCapabilityCall(event.data)
      if (!call) return
      const reply = (outcome: CapabilityOutcome) => {
        // Answer the same load that asked: a frame drawn again since has a new window
        if (frameBoxRef.current?.querySelector('iframe')?.contentWindow !== frame) return
        frame.postMessage(capabilityResultMessage(call.call, outcome), '*')
      }
      handle(call.name, call.method, call.args)
        .then(reply)
        .catch((error: unknown) => reply(capabilityError('failed', errorText(error))))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [enabled, declared, frameBoxRef, handle])

  // ART-46: every open view of the page hears of a row change at once
  const keepsRows = enabled && declared.includes('db')
  React.useEffect(() => {
    if (!keepsRows) return
    const off = window.electronAPI.onArtifactsChanged((_workspace, event) => {
      if (event.id !== artifactId || event.change !== 'rows' || !event.rows) return
      const frame = frameBoxRef.current?.querySelector('iframe')?.contentWindow
      frame?.postMessage(capabilityRowsMessage(event.rows.collections), '*')
    })
    return () => { if (typeof off === 'function') off() }
  }, [keepsRows, artifactId, frameBoxRef])

  return { question, answer }
}

/** The question above the page: Allow or Don't allow, naming the page and what it asks for. */
export function ArtifactCapabilityQuestion({ name, capability, onAnswer }: { name: string; capability: ArtifactCapability; onAnswer: (allowed: boolean) => void }) {
  const { t } = useTranslation()
  const titleId = React.useId()
  // Focus lands on the safe answer, so a stray Enter never allows
  const denyRef = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => { denyRef.current?.focus() }, [capability])
  return (
    <div
      role="alertdialog"
      aria-labelledby={titleId}
      className="flex flex-wrap items-center gap-2 border-b border-border-subtle bg-background px-3 py-2"
      data-testid="artifact-capability-question"
      data-capability={capability}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onAnswer(false)
        }
      }}
    >
      <ShieldQuestion className="size-4 shrink-0 text-secondary" aria-hidden />
      <span id={titleId} className="min-w-0 flex-1 text-label-sm text-foreground">
        {t(`artifacts.capabilities.ask.${capability}`, { name })}
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button ref={denyRef} type="button" size="sm" variant="secondary" onClick={() => onAnswer(false)} data-testid="artifact-capability-deny">
          {t('artifacts.capabilities.deny')}
        </Button>
        <Button type="button" size="sm" variant="primary" onClick={() => onAnswer(true)} data-testid="artifact-capability-allow">
          {t('artifacts.capabilities.allow')}
        </Button>
      </div>
    </div>
  )
}
