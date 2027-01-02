/** What the Runtime writes for a package, such as a tool of a server or a skill of an agent, to be copied. `first`: what has to be filled in before. */
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { openDialog } from '../../ui/open-dialog.ts'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'

type Got = Answer<'mcp_servers.for_package'>
export interface PackageDialogProps {
  title: string
  about: string
  ask(options: { timeoutMs: number }): Promise<Got>
  first?: ReactNode
  close(): void
}
/** The Runtime gives the other side a minute. */
const LONGEST_MS = 65_000

export function PackageDialog({ title, about, ask, first, close }: PackageDialogProps) {
  const { t } = useTexts()
  const id = useId()
  const { voice } = useConsole()
  const dialog = useRef<HTMLDialogElement>(null)
  const text = useRef<HTMLPreElement>(null)
  const [got, setGot] = useState<Got | 'asks' | 'lost' | null>(null)
  const [copied, setCopied] = useState<'shell.copied' | 'shell.copied.not' | null>(null)
  const asksFirst = Boolean(first)

  const send = async (): Promise<void> => {
    setGot('asks')
    setCopied(null)
    setGot(await ask({ timeoutMs: LONGEST_MS }).catch(() => 'lost' as const))
  }
  useEffect(() => {
    openDialog(dialog.current, voice)
    if (!asksFirst) void send()
  }, [])
  const copy = async (written: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(written)
      setCopied('shell.copied')
    } catch {
      // the browser does not let the page do it: the text is marked, and the person copies it
      if (text.current) globalThis.getSelection()?.selectAllChildren(text.current)
      setCopied('shell.copied.not')
    }
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (got !== 'asks') void send()
  }
  const written = typeof got === 'object' ? got?.text ?? null : null
  return (
    <dialog ref={dialog} aria-labelledby={`${id}-title`} onClose={close} className="m-auto w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      <div className="flex max-h-[calc(var(--seen,100dvh)-3rem-2px)] flex-col">
        <h2 id={`${id}-title`} className="shrink-0 border-b border-subtle px-4 py-4 text-title wrap-anywhere sm:px-6">
          {title}
        </h2>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4 sm:px-6 sm:py-5">
          <p className="text-label">{about}</p>
          {asksFirst && (
            <form onSubmit={submit} className="space-y-3">
              {first}
              <Button type="submit" look="main" disabled={got === 'asks'}>
                {t('mcp.package.show')}
              </Button>
            </form>
          )}
          {got === 'asks' && <p className="text-label text-secondary">{t('mcp.asks')}</p>}
          <div role="alert" className="empty:hidden">
            {got === 'lost' && <Notice kind="bad">{t('mcp.look.lost')}</Notice>}
            {typeof got === 'object' && got?.problem != null && (
              <Notice kind="bad" title={t('mcp.unusable')}>
                <p lang="en" className="wrap-anywhere">
                  {visible(got.problem)}
                </p>
              </Notice>
            )}
          </div>
          {written !== null && (
            <>
              <pre ref={text} tabIndex={0} role="region" aria-label={t('mcp.package.text')} dir="ltr" className="max-h-96 overflow-auto rounded-md border bg-paper px-3 py-2 font-mono text-mono-ui whitespace-pre-wrap wrap-anywhere">
                {visible(written)}
              </pre>
              <div className="flex flex-wrap items-center gap-3">
                <Button look="main" onClick={() => void copy(written)}>
                  {t('mcp.package.copy')}
                </Button>
                <Said when={copied} className="text-label">
                  {copied && t(copied)}
                </Said>
              </div>
            </>
          )}
        </div>
        <div className="flex shrink-0 justify-end border-t border-subtle bg-paper px-4 py-3 sm:px-6">
          <Button onClick={() => dialog.current?.close()}>{t('mcp.package.close')}</Button>
        </div>
      </div>
    </dialog>
  )
}
