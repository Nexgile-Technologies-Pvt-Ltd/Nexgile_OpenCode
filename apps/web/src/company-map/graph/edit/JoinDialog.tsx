/** Two boxes become one thing (GRF-2): what it is called and where it lies, whether the keys of the two meet, and what becomes of everything that hangs on them. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { type Choices, join, joined as joinedOf, joinStep, kindOf, keyOf, titleOf } from '@nexgile/agent-ontology/edit'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { sessionStore } from '../../../shell/session'
import { useMapText } from '../../../studio/ontology/map-text'
import { INPUT, Labelled, TEXT_BUTTON, textOf } from '../../../studio/ontology/questions/form-parts'
import { isGroup, isText, keepUnsent, unsentOf } from '../../../studio/unsent'
import { namedIn } from '../../plain'
import { useSourceName } from '../../sources'
import { ThingFields } from '../../write/ThingFields'
import { deskCalls, namesOf } from './desk-calls'
import { closedNames, type DialogProps } from './Dialogs'
import { Effects } from './Effects'
import { shareOf, type Tried } from './link'
import { ClosedNote, ReadingStatus } from './parts'
import { addedOf, keyAsk, nameOfNew, thingOf, withFoundKey } from './together'
import { useKnown } from './use-known'
import { percentWord } from '../words'

/** `content`: null as long as nobody has changed what was proposed. `isLooked`: the sources were asked by which field the two belong together. */
interface Kept { content: Record<string, unknown> | null; choices: Choices; isLooked: boolean }
const isKept = (kept: unknown): kept is Kept => isGroup(kept) && (kept.content === null || isGroup(kept.content)) && isGroup(kept.choices) && Object.values(kept.choices).every(isText) && typeof kept.isLooked === 'boolean'
const STILL_MS = 450
/** With fewer that meet, nobody is told that these are the same. */
const ENOUGH = 0.5

export function JoinDialog({ doing: { into, from }, desk, state: { now }, editing, onDone, onInstead }: DialogProps<'join'>) {
  const t = useMapText()
  const nameOfSource = useSourceName()
  const known = useKnown(desk, [into, from])
  const place = `map.${editing.name}.graph.join.${into} ${from}`
  const [kept, setKept] = useState<Kept>(() => unsentOf(place, isKept) ?? { content: null, choices: {}, isLooked: false })
  const keep = (next: Partial<Kept>): void => setKept((before) => { const all = { ...before, ...next }; keepUnsent(place, all); return all })
  const close = (): void => keepUnsent(place, null)
  const [picked, setPicked] = useState<ReturnType<typeof namesOf>>([])
  const [calls] = useState(() => deskCalls(editing.calls, desk))

  const first = useMemo(() => (known.isThere ? joinedOf(now, { into, from }) : null), [known.isThere, now, into, from])
  const proposal = first !== null && typeof first !== 'string' ? first : null
  const session = sessionStore.snapshot().session?.user
  const content = proposal && (kept.content ?? proposal.content)
  const about = { owner: session ? `person:${session.id}` : null, me: session, area: now.get(into)?.area ?? now.get(from)?.area ?? null }
  const thing = proposal && content ? thingOf(now, proposal, content, about) : null
  const added = proposal ? addedOf({ into, from }, proposal) : from

  // --- Do the keys meet -----------------------------------------------------------------------------------------------------------------------------
  const [tried, setTried] = useState<{ of: string; answer: Tried | 'failed' } | null>(null)
  const ask = thing ? keyAsk(now, added, thing, !kept.isLooked && kindOf(added) === 'object') : null
  const asked = ask === null ? null : JSON.stringify(ask)
  const answered = useRef<string | null>(null)
  const isFirst = useRef(true)
  const thingNow = useRef(thing)
  thingNow.current = thing
  useEffect(() => {
    if (asked === null || answered.current === asked) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      const body = JSON.parse(asked) as Parameters<typeof editing.tryLink>[0]
      editing.tryLink(body, stop.signal).then((answer) => {
        const thing = thingNow.current
        if (stop.signal.aborted || !thing) return
        if (body.chosen === undefined) {
          const found = answer.ok && shareOf(answer.link) >= ENOUGH ? withFoundKey(now, added, thing.content, answer.link) : null
          // what was proposed by the key of the object itself is looked at, when no other field does better
          if (found === null) return keep({ isLooked: true })
          const next = keyAsk(now, added, { ...thing, content: found }, false)
          if (next !== null) { answered.current = JSON.stringify(next); setTried({ of: answered.current, answer }) }
          return keep({ content: found, isLooked: true })
        }
        answered.current = asked
        setTried({ of: asked, answer })
      }, () => { if (!stop.signal.aborted) setTried({ of: asked, answer: 'failed' }) })
    }, isFirst.current ? 0 : STILL_MS)
    isFirst.current = false
    return () => { clearTimeout(timer); stop.abort() }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- everything that is asked stands in `asked`
  }, [asked, editing])
  const answer = tried !== null && tried.of === asked ? tried.answer : null

  const title = t('companyMap.graph.edit.join.title', { from: written(nameOfNew(now, from)), into: written(nameOfNew(now, into)) })
  const cancel = <SecondaryButton onClick={() => { close(); onDone(null) }}>{t('common.cancel')}</SecondaryButton>
  if (!known.isThere || first === null) return <SettingsDialog title={title} onClose={() => onDone(null)} wide="lg" scrollBody name="map-join" actions={cancel}><ReadingStatus known={known} /></SettingsDialog>
  if (typeof first === 'string' || !thing || !content) {
    return <SettingsDialog title={title} onClose={() => onDone(null)} wide="lg" scrollBody name="map-join" actions={cancel}><Notice tone="info"><p data-join-no={String(first)}>{t(`companyMap.graph.edit.join.no.${typeof first === 'string' ? first : 'not_these'}`, { from: written(nameOfNew(now, from)), into: written(nameOfNew(now, into)) })}</p></Notice></SettingsDialog>
  }
  const isNamed = textOf(content.title).trim() !== ''
  const given = { into, from, thing, choices: kept.choices }
  const plan = join(now, given)
  const closed = closedNames(t, desk, plan)
  const read = new Map([...now].map(([key, text]) => [key, { title: titleOf(text), ...text.content }]))
  const named = namedIn({ names: [...namesOf(desk, thing), ...picked] }, read, nameOfSource)
  const names = { from: written(nameOfNew(now, added)), to: written(nameOfNew(now, added === from ? into : from)) }
  return (
    <SettingsDialog
      title={title} onClose={() => onDone(null)} wide="lg" scrollBody name="map-join"
      onSubmit={() => { if (isNamed && closed === null && desk.step((map, id) => joinStep(map, given, id))) { close(); onDone({ key: keyOf(thing), out: plan.out }) } }}
      actions={<>{cancel}<PrimaryButton type="submit" disabled={!isNamed || closed !== null} data-join="">{t('companyMap.graph.edit.join.do')}</PrimaryButton></>}
    >
      <p className="text-label-sm text-secondary">{t(proposal!.into === null ? 'companyMap.graph.edit.join.aboutNew' : 'companyMap.graph.edit.join.about', { into: written(nameOfNew(now, proposal!.into ?? into)), from: names.from })}</p>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <Labelled label={t('companyMap.graph.edit.join.name')}>
            {(ids) => <input {...ids} type="text" dir="auto" maxLength={200} aria-required="true" value={textOf(content.title)} onChange={({ target }) => keep({ content: { ...content, title: target.value } })} className={INPUT} data-join-name="" />}
          </Labelled>
        </div>
        {kindOf(into) === kindOf(from) && <SecondaryButton className="gap-1.5" onClick={() => { close(); onInstead({ is: 'join', into: from, from: into }) }} data-join-turn=""><ArrowLeftRight aria-hidden="true" className="size-4" />{t('companyMap.graph.edit.join.turn')}</SecondaryButton>}
      </div>
      <div role="status" className="flex min-w-0 flex-col gap-1 rounded-lg bg-sunken p-3 text-label-sm" data-join-tried={asked === null ? 'not' : answer === null ? 'now' : answer === 'failed' ? 'failed' : answer.ok ? shareOf(answer.link).toFixed(3) : answer.why}>
        {asked === null ? <p>{t('companyMap.graph.edit.join.notTried')}</p>
          : answer === null ? <p>{t('companyMap.graph.edit.link.trying')}</p>
          : answer === 'failed' ? <p>{t('companyMap.graph.edit.link.failed')}</p>
          : !answer.ok ? <p>{t(`companyMap.graph.edit.link.no.${answer.why}`, { title: names.to, source: answer.source === null ? '' : nameOfSource(answer.source), ...names })}</p>
          : (
            <>
              <p className="font-medium">{t('companyMap.graph.edit.join.tried', { ...names, one: formatNumber(answer.link.count.one + answer.link.count.several), looked: formatNumber(answer.link.count.looked), share: percentWord(shareOf(answer.link)) })}</p>
              {shareOf(answer.link) < ENOUGH && <p className="text-destructive" data-join-few="">{t('companyMap.graph.edit.join.few')}</p>}
            </>
          )}
      </div>
      <details className="min-w-0" data-join-parts="">
        <summary className={`${TEXT_BUTTON} w-fit cursor-pointer`}>{t('companyMap.graph.edit.join.parts')}</summary>
        <div className="mt-3"><ThingFields content={content} disabled={false} calls={calls} named={named} read={read} onPick={(key, title) => { if (key !== null) setPicked((before) => [...before, { kind: key.kind, id: key.id, title, state: 'draft', counts: false } as (typeof before)[number]]) }} onChange={(next) => keep({ content: next, isLooked: true })} /></div>
      </details>
      <Effects effects={plan.effects} names={{ stays: names.to, follows: written(titleOf(thing)) }} of="join" choices={kept.choices} onChoose={(choices) => keep({ choices })} />
      {closed !== null && <ClosedNote names={closed} />}
    </SettingsDialog>
  )
}
