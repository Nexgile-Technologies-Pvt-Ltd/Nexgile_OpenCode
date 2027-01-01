/** "Make a key" (TLK-3): a key with exactly the rights that the example needs, for a while, shown once. The example names only the variable that holds it. */
import { serverNow } from '@nexgile/ui/server-clock'
import { useId, useState } from 'react'
import { startOf } from '@nexgile/agent-spec/cut'
import { type Chosen, CODE_VARIABLES, type CodeRight } from '@nexgile/agent-spec/program-code'
import { useSend } from '../../inbox/use-send.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { isHeard } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { ShownOnce } from '../../ui/ShownOnce.tsx'
import { momentIn } from '../../ui/time.ts'
import { DAYS, endAfter, mayGive, USUAL_DAYS } from '../key.ts'
import type { Facts } from '../place.ts'
import { AskThem, CARD, toPage } from './parts.tsx'

/** The most letters of a name. */
const MOST_LETTERS = 200

export function KeyForIt({ area, found, way, needs }: { area: AreaOfMe; found: Facts; way: Chosen['way']; needs: readonly CodeRight[] }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [days, setDays] = useState<number>(USUAL_DAYS)
  const [made, setMade] = useState<{ key: string; name: string; endsAt: string } | null>(null)
  // the newest keys come first. By them the page finds out what became of a key whose answer got lost
  const list = useAnswer('access_keys.list', { params: { area: area.id }, query: { role: 'program', limit: 50 } }, { waits: !found.may.makeKey, every: 600_000 })
  const { state, send } = useSend(list.refresh)
  const [before, setBefore] = useState<readonly string[]>([])
  const { kind, package: pkg, name, title } = found
  const what = t(way === 'stream' ? `readyCode.way.stream.${kind}` : `readyCode.way.${way}`)
  const called = `${startOf(title, MOST_LETTERS - what.length - 2)}: ${what}`
  const wasMade = list.data?.keys.some((one) => one.name === called && !before.includes(one.id)) === true
  const make = (): void => {
    if (state.kind !== 'sends') setBefore(list.data?.keys.map((one) => one.id) ?? [])
    void send(
      () => client('access_keys.create', { params: { area: area.id }, body: { name: called, role: 'program', endsAt: endAfter(days, new Date(serverNow())).toISOString(), program: { package: pkg, kind, name, may: [...needs] } } }),
      async ({ key, endsAt }) => {
        setMade({ key: key!, name: called, endsAt })
        await list.refresh()
      },
    )
  }
  const access = toPage(area, 'access', 'people.list')
  if (made) {
    return (
      <ShownOnce title={t('readyCode.key.made', { name: visible(made.name) })} once={t('readyCode.key.now')} value={made.key} copy={t('readyCode.key.copy')} kept={t('readyCode.key.kept')} close={() => setMade(null)}>
        <p className="text-label">{t('readyCode.key.put', { variable: CODE_VARIABLES.key })} {t('readyCode.key.until', { at: momentIn(language, Date.parse(made.endsAt)) })}</p>
      </ShownOnce>
    )
  }
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="text-label-lg font-semibold">{t('readyCode.key')}</h2>
      <p className="text-label">{t('readyCode.key.with')}</p>
      <ul className="flex flex-wrap gap-2">
        <li className="min-w-0"><Pill tone="good">{t('readyCode.key.area', { area: visible(area.name) })}</Pill></li>
        {needs.map((one) => <li key={one} className="min-w-0"><Pill tone="good">{t(`readyCode.right.${one}`, { title: visible(title) })}</Pill></li>)}
      </ul>
      {found.may.makeKey && !mayGive(found, needs) ? (
        <p className="text-label">{t(`readyCode.key.notYours.${kind}`)}</p>
      ) : found.may.makeKey ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <select aria-label={t('readyCode.key.days')} value={days} onChange={(event) => setDays(Number(event.target.value))} className={`${FIELD} min-w-32 flex-1`}>
              {DAYS.map((one) => <option key={one} value={one}>{one === 365 ? t('readyCode.key.year') : t('readyCode.key.forDays', { count: one })}</option>)}
            </select>
            <Button disabled={state.kind === 'sends'} onClick={make}>{t('readyCode.key.make')}</Button>
          </div>
          <p className="text-label text-secondary">{t('readyCode.key.once')}</p>
          {state.kind === 'error' && <ErrorNotice error={state.error} />}
          <div role="alert" className="empty:hidden">
            {state.kind === 'unsure' && (
              <Notice kind="bad">
                {t(!isHeard(list.at, state.since) ? 'readyCode.key.unsure' : wasMade ? 'readyCode.key.lost' : 'shell.notDone')}
                {wasMade && access && <> <Link to={access} className="font-medium underline underline-offset-2">{t('access.title')}</Link></>}
              </Notice>
            )}
          </div>
        </>
      ) : (
        <p className="text-label">{t('readyCode.key.notYou')}<AskThem names={found.administrators} /></p>
      )}
    </section>
  )
}
