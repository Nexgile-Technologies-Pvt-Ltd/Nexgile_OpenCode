/**
 * The notice above the shared app while the workspace's disk is full (RUN-09): the runner then refuses new chats, threads
 * and uploads. It asks when the page has its connection and listens to the runner's push, so it goes away by itself once
 * files were deleted.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { StartupRunner } from './startup-phases'

/** What a status says about the disk; undefined when it says nothing (a push about the repositories). */
export function diskFullOf(status: unknown): boolean | undefined {
  const full = (status as { diskFull?: unknown } | null | undefined)?.diskFull
  return typeof full === 'boolean' ? full : undefined
}

/** Tells `onChange` whether the disk is full: now, and at each change. Returns the function that stops it. */
export function watchDiskFull(runner: StartupRunner, onChange: (full: boolean) => void): () => void {
  let stopped = false
  let told = false
  const stop = runner.on(RPC_CHANNELS.cloudWorkspace.STATUS_CHANGED, (status) => {
    const full = diskFullOf(status)
    if (stopped || full === undefined) return
    told = true
    onChange(full)
  })
  runner.invoke(RPC_CHANNELS.cloudWorkspace.GET_STATUS).then((status) => {
    // A push that came meanwhile is newer than this answer
    if (!stopped && !told) onChange(diskFullOf(status) ?? false)
  }, () => {
    // The connection is gone: the next one asks again
  })
  return () => {
    stopped = true
    stop()
  }
}

export function DiskFullNotice({ runner }: { runner: StartupRunner | null }) {
  const { t } = useTranslation()
  const [full, setFull] = useState(false)
  useEffect(() => (runner ? watchDiskFull(runner, setFull) : undefined), [runner])
  return (
    <div role="status" data-disk-full="">
      {full && (
        <div className="flex shrink-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 border-b border-border bg-background px-4 py-1.5 font-sans text-label-sm text-foreground">
          <span className="font-semibold">{t('cloud.errors.diskFull')}</span>
          <span className="text-foreground/75">{t('cloud.workspace.diskFull')}</span>
        </div>
      )}
    </div>
  )
}
