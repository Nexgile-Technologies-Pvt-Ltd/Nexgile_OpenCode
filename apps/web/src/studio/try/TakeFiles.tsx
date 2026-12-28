/** The files that were handed in for a try, for a test of it (FIL-1): Studio keeps them for days, and a package only texts, so a person takes the text of each one along, or leaves it out. */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TestFile } from '@nexgile/agent-spec/schema'
import { codeOf } from '../../shell/errors'
import { tryFileWords } from '../given/errors'
import type { StudioClient } from '../home-store'

type Taken = { reading: true } | { file: TestFile; hasNoText?: boolean } | { error: unknown }
const NOTHING_TAKEN: ReadonlyMap<string, Taken> = new Map()

export interface TakenFiles {
  of(id: string): Taken | undefined
  /** What the test has in the place of a file. Null: nothing. */
  textOf(id: string): TestFile | null
  isReading: boolean
  take(file: { id: string; name: string }): Promise<void>
  leave(id: string): void
}

export function useTakenFiles(client: StudioClient, params: { orgId: string; projectId: string }): TakenFiles {
  const [taken, setTaken] = useState<ReadonlyMap<string, Taken>>(NOTHING_TAKEN)
  const put = (id: string, one: Taken | null) => setTaken((now) => new Map([...[...now].filter(([other]) => other !== id), ...(one ? [[id, one] as const] : [])]))
  const take = async ({ id, name }: { id: string; name: string }) => {
    put(id, { reading: true })
    const isStill = (then: Taken) => setTaken((now) => (now.has(id) && 'reading' in now.get(id)! ? new Map([...now, [id, then]]) : now))
    try {
      isStill({ file: await client.call('studio.tryFiles.text', { params: { ...params, fileId: id } }) })
    } catch (caught) {
      // a photo and a scan have no text, and in a test their name says enough
      isStill(codeOf(caught) === 'document_unreadable' ? { file: { name }, hasNoText: true } : { error: caught })
    }
  }
  const textOf = useCallback((id: string) => {
    const one = taken.get(id)
    return one && 'file' in one ? one.file : null
  }, [taken])
  return { of: (id) => taken.get(id), textOf, isReading: [...taken.values()].some((one) => 'reading' in one), take, leave: (id) => put(id, null) }
}

export function TakeFiles({ files, taken, disabled }: { files: ReadonlyArray<{ id: string; name: string }>; taken: TakenFiles; disabled: boolean }) {
  const { t } = useTranslation()
  if (files.length === 0) return null
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-handed-in-test={files.length}>
      <legend className="mb-1 text-label-sm font-medium">{t('studio.files.test.title')}</legend>
      <p className="text-label-sm text-secondary">{t('studio.files.test.about')}</p>
      {files.map((one) => {
        const now = taken.of(one.id)
        return (
          <div key={one.id} className="flex min-w-0 flex-col gap-0.5" data-take-file={one.id}>
            <label className="flex min-h-7 min-w-0 items-center gap-2 text-label-sm">
              <input type="checkbox" className="size-4 shrink-0" checked={now !== undefined && !('error' in now)} disabled={disabled} onChange={({ target }) => { if (target.checked) void taken.take(one); else taken.leave(one.id) }} />
              <span dir="auto" className="min-w-0 wrap-anywhere">{t('studio.files.test.take', { name: one.name })}</span>
            </label>
            <p role="status" className="ps-6 text-label-sm text-secondary wrap-anywhere empty:sr-only">{!now ? t('studio.files.test.left', { name: one.name }) : 'reading' in now ? t('studio.files.test.reading') : 'file' in now && now.hasNoText ? t('studio.files.test.noText') : null}</p>
            {now && 'error' in now && <p role="alert" className="ps-6 text-label-sm text-destructive wrap-anywhere">{tryFileWords(t, now.error)}</p>}
          </div>
        )
      })}
    </fieldset>
  )
}
