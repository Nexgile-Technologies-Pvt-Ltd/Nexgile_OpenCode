/** The screen of the computer on which an agent works (SBX-4), for the page of the run and for the approval that it asks: the page in a frame, and a mark at what would be pressed. */
import { type ReactNode, useEffect, useState } from 'react'
import { addressOf, type Answer } from '../../api/client.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'

type Seen = NonNullable<Answer<'runs.computers'>['computers'][number]['seen']>
type Picture = NonNullable<Seen['picture']>

export const pictureAt = (base: string, area: string, run: string, digest: string): string => base + addressOf('runs.computer_picture', { area, run, digest })

export function Frame({ title, address, tabs = 1, children }: { title: string; address: string; tabs?: number; children: ReactNode }) {
  const { t } = useTexts()
  return (
    <figure className="mt-4 overflow-hidden rounded-xl border-8 border-(--text) bg-(--text)">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 rounded-t-md border-b border-subtle bg-sunken px-3 py-1.5 text-label">
        <span className="font-semibold break-words">{visible(title)}</span>
        <span className="min-w-0 wrap-anywhere text-secondary">{visible(address)}</span>
        {tabs > 1 && <span className="text-secondary">{t('computers.tabs', { count: tabs })}</span>}
      </div>
      {children}
    </figure>
  )
}

/** The picture with its mark. A new one takes the place of the old one when it is there, so that the page does not flicker. */
export function Shot({ picture, area, run, name }: { picture: Picture; area: string; run: string; name: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const [shown, setShown] = useState(picture)
  const [isLost, setLost] = useState(false)
  const next = shown.digest === picture.digest ? null : picture.digest
  useEffect(() => {
    if (next === null) setShown(picture)
  }, [next, JSON.stringify(picture.mark)])
  const { mark, width, height } = shown
  const part = (value: number, of: number): string => `${(value / of) * 100}%`
  const at = (digest: string): string => pictureAt(address.base, area, run, digest)
  return (
    <>
      <img key={shown.digest} src={at(shown.digest)} width={width} height={height} alt={name} onError={() => setLost(true)} className="block h-auto w-full" />
      {/* it comes once over the line, because no browser keeps what it shows: this very one is the picture as soon as it is there */}
      {next !== null && <img key={next} src={at(next)} hidden alt="" onLoad={() => (setLost(false), setShown(picture))} onError={() => setLost(true)} />}
      {mark && !isLost && <span data-mark className="pointer-events-none absolute rounded-sm outline-3 outline-offset-2 outline-[#d97706]" style={{ left: part(mark.x, width), top: part(mark.y, height), width: part(mark.w, width), height: part(mark.h, height) }} />}
      {isLost && <span className="absolute inset-x-0 bottom-0 bg-paper px-3 py-1 text-label">{t('computers.pictureLost')}</span>}
    </>
  )
}

/** What stands in the form that would be sent, what the page asks itself, and where it goes. */
export function WouldPress({ fields, says, to }: Pick<NonNullable<Seen['asks']>, 'fields' | 'says' | 'to'>) {
  const { t } = useTexts()
  return (
    <>
      {fields.length > 0 && (
        <dl className="mt-2 grid gap-x-3 gap-y-1 sm:grid-cols-[minmax(6rem,auto)_1fr]">
          {fields.map(({ name, value }, nth) => (
            <div key={nth} className="contents">
              <dt className="text-secondary break-words">{visible(name)}</dt>
              <dd className="min-w-0 wrap-anywhere">{visible(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {says.map((line, nth) => <p key={nth} className="mt-1 break-words">{t('computers.asks.says', { text: visible(line) })}</p>)}
      {to && <p className="mt-1 wrap-anywhere text-secondary">{visible(to)}</p>}
    </>
  )
}
