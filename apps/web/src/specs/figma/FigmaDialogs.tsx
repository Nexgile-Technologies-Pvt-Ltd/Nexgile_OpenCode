/**
 * The dialogs of the project's Figma settings (DSI-5): **Add file** takes a connection and the link of the file, or of
 * anything in it, and asks Figma at once whether the connection's account sees it; **Remove** says what stays.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, FIGMA_LIMITS, type FigmaFile, type FigmaOfProject } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { connectionsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { fileLinkOf } from './model'

interface DialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  problemOf(error: unknown): SpecsProblem
  onClose(): void
}

export function AddFigmaFileDialog({ orgId, orgSlug, projectId, connections, client, problemOf, onAdded, onClose }: DialogProps & { orgSlug: string; connections: FigmaOfProject['connections']; onAdded(file: FigmaFile): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [connectionId, setConnectionId] = useState((connections.find((c) => c.state === 'ok') ?? connections[0])?.id ?? '')
  const [link, setLink] = useState('')
  const [fault, setFault] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)

  async function add() {
    if (running.current) return
    const address = fileLinkOf(link)
    if (!address) {
      setFault(true)
      document.getElementById(`${id}-link`)?.focus()
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const { file } = await client.call('specs.figma.addFile', { params: { orgId, projectId }, body: { connectionId, link: address } }, { idempotencyKey: createIdempotencyKey() })
      onAdded(file)
    } catch (error) {
      setProblem(problemOf(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  const none = connections.length === 0
  return (
    <SettingsDialog
      name="add-figma-file"
      wide
      title={t('specs.figma.add.title')}
      description={<p>{t('specs.figma.add.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (!none) void add()
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          {!none && <PrimaryButton type="submit" aria-disabled={busy || undefined} data-figma-add-submit="">{t(busy ? 'specs.figma.add.adding' : 'specs.figma.add.submit')}</PrimaryButton>}
        </>
      }
    >
      {none ? (
        <Notice tone="info">
          {t('specs.figma.add.noConnection')} <ShellLink href={connectionsPath(orgSlug)} className="underline underline-offset-2" data-figma-connect="">{t('specs.figma.add.connect')}</ShellLink>
        </Notice>
      ) : (
        <>
          {connections.length > 1 && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-connection`} className="text-label-sm font-medium">{t('specs.figma.add.connection')}</label>
              <select
                id={`${id}-connection`}
                value={connectionId}
                disabled={busy}
                onChange={(event) => {
                  setConnectionId(event.target.value)
                  setProblem(null)
                }}
                className="h-9 min-w-0 max-w-full rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
          <TextField
            id={`${id}-link`}
            type="url"
            label={t('specs.figma.add.link')}
            hint={t('specs.figma.add.linkHint')}
            error={fault ? t('specs.figma.add.linkInvalid') : null}
            value={link}
            maxLength={FIGMA_LIMITS.linkChars}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            onChange={(event) => {
              setLink(event.target.value)
              setFault(false)
              setProblem(null)
            }}
            data-figma-link=""
          />
          <SpecsProblemNotice problem={problem} />
        </>
      )}
    </SettingsDialog>
  )
}

export function RemoveFigmaFileDialog({ orgId, projectId, file, client, problemOf, onRemoved, onClose }: DialogProps & { file: FigmaFile; onRemoved(): void }) {
  const { t } = useTranslation()
  return (
    <ConfirmDialog
      name="remove-figma-file"
      title={t('specs.figma.removal.title', { file: file.name })}
      description={<p>{file.frames > 0 ? t('specs.figma.removal.kept', { count: file.frames, number: formatNumber(file.frames) }) : t('specs.figma.removal.nothing')}</p>}
      confirmLabel={t('specs.figma.remove')}
      busyLabel={t('specs.figma.removal.busy')}
      danger
      describe={problemOf}
      onClose={onClose}
      onConfirm={async () => {
        await unlessGone(client.call('specs.figma.removeFile', { params: { orgId, projectId, fileId: file.id } }))
        onRemoved()
      }}
    />
  )
}
