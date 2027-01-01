/** Whether the record of what people changed is as it was written (SEE-6). The Runtime reads it as a whole for the answer. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useState } from 'react'
import { ApiError } from '../../api/client.ts'
import { inWords } from '../../i18n/in-words.ts'
import type { TextKey, Texts } from '../../i18n/index.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { CARD } from '../../ui/card.ts'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { momentIn, sinceIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import type { Seal } from './asked.ts'
import { numberIn } from './words.ts'

/** As long as the answer of the Runtime holds. */
const EVERY_MS = 10 * 60_000
const PLACES = { event: 'changes.over.seal.event', list: 'changes.over.seal.list', change: 'changes.over.seal.change' } as const satisfies Record<NonNullable<Seal['broken']>['what'], TextKey>
/** Of what is wrong, only this much helps whoever reads it. The commands for whoever runs the Runtime say the rest. */
const WHYS: Readonly<Record<string, TextKey>> = { missing: 'changes.over.seal.why.missing', added: 'changes.over.seal.why.added', order: 'changes.over.seal.why.order' }

export const useSeal = (area: string) => useAnswer('changes.seal', { params: { area } }, { every: EVERY_MS })

/** `today, 09:40`, for the middle of a sentence. */
function untilIn(language: Texts['language'], at: string, timeZone: string): string {
  const words = sinceIn(language, Date.parse(at), serverNow(), timeZone)
  return words.charAt(0).toLocaleLowerCase(language) + words.slice(1)
}

export interface SealWords {
  state: 'good' | 'bad' | 'none'
  title: string
  lines: string[]
}
export function sealWords(texts: Texts, seal: Seal, timeZone: string, until: string): SealWords {
  const { t, language } = texts
  const { broken, isNewer, events, changes, signed, notListed } = seal
  const moment = (at: string): string => momentIn(language, Date.parse(at), timeZone)
  if (broken) {
    return {
      state: 'bad', title: inWords(t, PLACES, broken.what, { number: numberIn(texts, broken.number) }),
      lines: [t(WHYS[broken.why] ?? 'changes.over.seal.why.changed'), ...(broken.at === null ? [] : [t('changes.over.seal.of', { at: moment(broken.at) })]), t('changes.over.seal.next')],
    }
  }
  const read = t('changes.over.seal.read', { events: numberIn(texts, events), changes: numberIn(texts, changes) })
  if (isNewer) return { state: 'none', title: t('changes.over.seal.newer'), lines: [t('changes.over.seal.newer.more'), read] }
  const lists = signed === null ? t('changes.over.seal.noList') : t(notListed === 0 ? 'changes.over.seal.signed' : 'changes.over.seal.signedNot', { at: moment(signed.at), count: notListed })
  return { state: 'good', title: t('changes.over.seal.whole', { until }), lines: [t('changes.over.seal.nobody'), read, lists] }
}

export function SealCard({ area, timeZone, known, onList }: { area: string; timeZone: string; known: Shown<Seal>; onList(): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const [asks, setAsks] = useState<'no' | 'asks' | { error: ApiError | null }>('no')
  const { data: seal } = known
  const words = seal && sealWords(texts, seal, timeZone, untilIn(language, seal.checkedAt, timeZone))
  const prove = async (): Promise<void> => {
    setAsks('asks')
    try {
      await client('changes.check_seal', { params: { area } })
      // the Runtime keeps the answer, so the page asks for it as always
      await known.refresh()
      setAsks('no')
    } catch (error) {
      setAsks({ error: error instanceof ApiError ? error : null })
    }
  }
  return (
    <section aria-labelledby="changes-seal" className={CARD}>
      <h2 id="changes-seal" className="mb-2 text-title">{t('changes.over.seal')}</h2>
      <KnownPart known={known} isSecond>
        {words && (
          <Said when={seal.checkedAt}>
            <p data-seal={words.state}><Pill tone={words.state}>{words.title}</Pill></p>
            <div className="mt-2 grid gap-1 text-label">{words.lines.map((line, index) => <p key={line} className={index === 0 ? undefined : 'text-secondary'}>{line}</p>)}</div>
          </Said>
        )}
      </KnownPart>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button disabled={asks === 'asks'} onClick={() => void prove()}>{t(asks === 'asks' ? 'changes.over.seal.proving' : 'changes.over.seal.prove')}</Button>
        <Button onClick={onList}>{t('changes.over.seal.toList')}</Button>
      </div>
      <div role="alert" className="mt-2 empty:hidden">{typeof asks === 'object' && (asks.error ? <ErrorWords error={asks.error} /> : <Notice kind="bad">{t('changes.over.seal.away')}</Notice>)}</div>
    </section>
  )
}
