/** Known questions out of a table (KBS-5). The Runtime says first what would come and which rows have a mistake, and nothing is kept until somebody says so. */
import { useId, useRef, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ROW_PROBLEMS } from '../row-problems.ts'
import type { BroughtTable } from '../testing.ts'
import type { OneBase } from '../words.ts'
import { Refused } from './Refused.tsx'

/** So many rows are named. Whoever has more repairs these first. */
const NAMED = 20
const LARGEST = 5 * 1024 * 1024

export function BringQuestions({ area, base, refresh }: { area: string; base: OneBase; refresh(): void }) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const id = useId()
  const [file, setFile] = useState<File | null>(null)
  const [found, setFound] = useState<BroughtTable | null>(null)
  const [state, setState] = useState<'no' | 'sends' | 'too_large' | ReturnType<typeof failureOf>>('no')
  const input = useRef<HTMLInputElement>(null)
  const send = async (one: File, isTry: boolean): Promise<void> => {
    setState('sends')
    try {
      const answer = await client('knowledge_bases.bring_questions', { params: { area, base: base.id }, query: { try: isTry ? 'true' : 'false' }, body: one }, { timeoutMs: 60_000 })
      setFound(answer)
      setState('no')
      voice.say(t(answer.isKept ? 'bases.known.bring.kept' : 'bases.known.bring.would', { count: answer.questions }))
      if (!isTry) refresh()
    } catch (error) {
      setState(failureOf(error))
      if (!isTry) refresh()
    }
  }
  const choose = (one: File | undefined): void => {
    // the same file once more, after it was repaired, is a new choice too
    if (input.current) input.current.value = ''
    if (!one) return
    setFile(one)
    setFound(null)
    if (one.size > LARGEST) return setState('too_large')
    void send(one, true)
  }
  const done = (): void => {
    setFile(null)
    setFound(null)
    setState('no')
    input.current?.focus()
  }
  const isSending = state === 'sends'
  return (
    <section aria-labelledby={id} className="mb-4 rounded-lg border bg-paper p-4 text-label">
      <h3 id={id} className="mb-1 font-semibold">
        {t('bases.known.bring')}
      </h3>
      <p className="mb-2 max-w-prose text-secondary">{t('bases.known.bring.more')}</p>
      <input ref={input} type="file" accept=".csv,.txt,text/csv,text/plain" aria-labelledby={id} disabled={isSending} onChange={(event) => choose(event.target.files?.[0])} className="max-w-full text-label file:me-3 file:rounded-md file:border file:border-control file:bg-paper file:px-3 file:py-1 pointer-coarse:min-h-11" />
      {file && (
        <div className="mt-3 space-y-2">
          <p className="font-medium wrap-anywhere">
            <bdi>{visible(file.name)}</bdi> {isSending && <span className="font-normal text-secondary">{t('bases.known.bring.reads')}</span>}
          </p>
          {state === 'too_large' && <div role="alert"><Notice kind="bad">{t('bases.known.bring.large')}</Notice></div>}
          {typeof state !== 'string' && (
            <div role="alert">{state instanceof Lost ? <Notice kind="bad">{t(found ? 'bases.known.bring.unsure' : 'bases.test.lost')}</Notice> : state.reason === 'bad_table' ? <Notice kind="bad" title={t('bases.known.bring.noTable')}>{t('bases.known.bring.noTable.more')}</Notice> : <Refused failure={{ error: state, isHeard: true }} />}</div>
          )}
          {found && (
            <>
              <p>{t(found.isKept ? 'bases.known.bring.kept' : 'bases.known.bring.would', { count: found.questions })}</p>
              {found.problems.length > 0 && (
                <Notice title={t('bases.known.bring.problems', { count: found.problems.length })}>
                  <ul className="mt-1 list-disc space-y-1 ps-5">
                    {found.problems.slice(0, NAMED).map(({ line, why, document }, index) => (
                      <li key={index} className="wrap-anywhere">
                        {t('bases.known.bring.line', { line, why: t(ROW_PROBLEMS[why], { document: visible(document ?? '') }) })}
                      </li>
                    ))}
                    {found.problems.length > NAMED && <li>{t('bases.andMore', { count: found.problems.length - NAMED })}</li>}
                  </ul>
                </Notice>
              )}
            </>
          )}
          <div className="flex flex-wrap gap-3">
            {found && !found.isKept && found.questions > 0 && (
              <Button look="main" disabled={isSending} onClick={() => void send(file, false)}>
                {t('bases.known.bring.go', { count: found.questions })}
              </Button>
            )}
            <Button disabled={isSending} onClick={done}>
              {t(found?.isKept ? 'bases.known.bring.done' : 'bases.known.bring.cancel')}
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
