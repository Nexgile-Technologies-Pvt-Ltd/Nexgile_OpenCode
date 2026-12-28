/** One tool, text or prompt in the form in which a package names it, to be copied. A prompt first asks which of its values are always the same. */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { Answer, CallInput } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { openDialog } from '../../ui/open-dialog.ts'
import { visible } from '../../ui/outside.ts'
import { Said } from '../../ui/Voice.tsx'
import type { Kind, Offer } from '../words.ts'

export interface ForWhat {
  kind: Kind
  name: string
}
type Asked = CallInput<'mcp_servers.for_package'>['body']
type Got = Answer<'mcp_servers.for_package'>

export function ForPackage({ area, connection, what: { kind, name }, prompt, close }: { area: string; connection: string; what: ForWhat; prompt: Offer['prompts'][number] | null; close(): void }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const text = useRef<HTMLPreElement>(null)
  const [fixed, setFixed] = useState<Readonly<Record<string, string>>>({})
  const [got, setGot] = useState<Got | 'asks' | 'lost' | null>(null)
  const [copied, setCopied] = useState<'keys.copied' | 'keys.copied.not' | null>(null)
  const asksFirst = prompt !== null && prompt.values.length > 0

  const ask = async (): Promise<void> => {
    setGot('asks')
    setCopied(null)
    const body: Asked = kind === 'tools' ? { tool: name } : kind === 'texts' ? { text: name } : { prompt: name, fixed: Object.fromEntries(Object.entries(fixed).filter(([, value]) => value !== '')) }
    setGot(await client('mcp_servers.for_package', { params: { area, connection }, body }, { timeoutMs: 65_000 }).catch(() => 'lost' as const))
  }
  useEffect(() => {
    openDialog(dialog.current)
    if (!asksFirst) void ask()
  }, [])
  const copy = async (written: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(written)
      setCopied('keys.copied')
    } catch {
      // the browser does not let the page do it: the text is marked, and the person copies it
      if (text.current) globalThis.getSelection()?.selectAllChildren(text.current)
      setCopied('keys.copied.not')
    }
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    if (got !== 'asks') void ask()
  }
  const written = typeof got === 'object' ? got?.text ?? null : null
  return (
    <dialog ref={dialog} aria-labelledby={`${id}-title`} onClose={close} className="m-auto w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-xl border border-subtle bg-floating p-0 text-foreground shadow-elev-3">
      <div className="flex max-h-[calc(100dvh-3rem-2px)] flex-col">
        <h2 id={`${id}-title`} className="shrink-0 border-b border-subtle px-4 py-4 text-title wrap-anywhere sm:px-6">
          {t('mcp.package.of', { name: visible(prompt?.title ?? name) })}
        </h2>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-4 sm:px-6 sm:py-5">
          <p className="text-label">{t(`mcp.package.${kind}`)}</p>
          {asksFirst && (
            <form onSubmit={submit} className="space-y-3">
              <p className="text-label font-medium">{t('mcp.package.values')}</p>
              {prompt.values.map((value) => (
                <label key={value} className="block text-label">
                  <span className="mb-1 block wrap-anywhere">{visible(value)}</span>
                  <input type="text" maxLength={10_000} value={fixed[value] ?? ''} onChange={(event) => setFixed({ ...fixed, [value]: event.target.value })} className={FIELD} />
                </label>
              ))}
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
