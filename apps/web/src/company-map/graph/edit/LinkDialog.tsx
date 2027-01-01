/**
 * A link that somebody has drawn (GRF-2): what it says, which field of one side holds the key of the other one, and what the sources say to that right now. Nothing is asked of anybody who knows it
 * better: every part that was found can be chosen otherwise, and a link that finds nothing today can be drawn too.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { LINK_MANY } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { linksOf, titleOf } from '@nexgile/agent-ontology/edit'
import { formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { sessionStore } from '../../../shell/session'
import { useMapText } from '../../../studio/ontology/map-text'
import { INPUT, Labelled, TEXT_BUTTON } from '../../../studio/ontology/questions/form-parts'
import { isGroup, isText, keepUnsent, unsentOf } from '../../../studio/unsent'
import { useSourceName } from '../../sources'
import { KeyRuleFields } from '../../write/KeyRuleFields'
import type { DialogProps } from './Dialogs'
import { askOf, endsOf, fieldTitles, foundOf, type Joined, keyTitles, linksBetween, linkStep, otherSide, shareOf, sidesByHand, SIDES, type Tried } from './link'
import { quoted, ReadingStatus } from './parts'
import { useKnown } from './use-known'
import { percentWord } from '../words'

interface Kept { word: string | null; joined: Joined | null; asThings: boolean }
const isRule = (kept: unknown): boolean => kept === null || isGroup(kept)
const isJoined = (kept: unknown): kept is Joined => isGroup(kept) && (kept.holds === 'from' || kept.holds === 'to') && typeof kept.place === 'number' && Array.isArray(kept.fields) && kept.fields.every(isText) && isRule(kept.rule) && isRule(kept.keyRule) && isText(kept.many)
const isKept = (kept: unknown): kept is Kept => isGroup(kept) && (kept.word === null || isText(kept.word)) && (kept.joined === null || isJoined(kept.joined)) && typeof kept.asThings === 'boolean'
/** As long as somebody types, nobody is asked. */
const STILL_MS = 450
/** Made-up keys that find a partner as well say that a good share means little. */
const MUCH_BY_CHANCE = 0.2
const SHORT = 200

export function LinkDialog({ doing: { from, to }, desk, state: { now }, editing, onDone, onInstead }: DialogProps<'link'>) {
  const t = useMapText()
  const id = useId()
  const nameOfSource = useSourceName()
  const known = useKnown(desk, [from, to])
  const place = `map.${editing.name}.graph.link.${from} ${to}`
  const [kept, setKept] = useState<Kept>(() => unsentOf(place, isKept) ?? { word: null, joined: null, asThings: false })
  const keep = (next: Partial<Kept>): void => setKept((before) => { const all = { ...before, ...next }; keepUnsent(place, all); return all })
  const close = (): void => keepUnsent(place, null)

  const [one, other] = [now.get(from), now.get(to)]
  const isThere = known.isThere && one !== undefined && other !== undefined
  const ends = useMemo(() => (isThere ? endsOf(now, { from, to }) : null), [isThere, now, from, to])
  const hasEnds = ends !== null && !('why' in ends)
  const { joined, asThings } = kept

  // --- The try against the data ---------------------------------------------------------------------------------------------------------------------
  const [tried, setTried] = useState<{ of: string; answer: Tried | 'failed' } | null>(null)
  const ask = useMemo(() => (hasEnds ? askOf(ends, asThings, joined) : null), [hasEnds, ends, asThings, joined])
  const asked = ask === null ? null : JSON.stringify(ask)
  const isFirst = useRef(true)
  const [round, setRound] = useState(0)
  /** What was found is the same question as the one that is asked next, so nobody asks it twice. */
  const answered = useRef<string | null>(null)
  useEffect(() => {
    if (asked === null || answered.current === asked) return
    const stop = new AbortController()
    const timer = setTimeout(() => {
      const body = JSON.parse(asked) as Parameters<typeof editing.tryLink>[0]
      editing.tryLink(body, stop.signal).then((answer) => {
        if (stop.signal.aborted || !ends || 'why' in ends) return
        if (!answer.ok && answer.why === 'two_sources' && !asThings) return keep({ asThings: true })
        if (body.chosen?.rule === undefined && answer.ok) {
          // how many belong together can be said by somebody before the rule is found
          const found = { ...foundOf(ends, answer.link), ...(joined !== null && joined.many !== '' && { many: joined.many }) }
          answered.current = JSON.stringify(askOf(ends, asThings, found))
          setTried({ of: answered.current, answer })
          return keep({ joined: found })
        }
        answered.current = asked
        setTried({ of: asked, answer })
      }, () => { if (!stop.signal.aborted) setTried({ of: asked, answer: 'failed' }) })
    }, isFirst.current ? 0 : STILL_MS)
    isFirst.current = false
    return () => { clearTimeout(timer); stop.abort() }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `ends` and `asThings` are in `asked`
  }, [asked, editing, round])
  const answer = tried !== null && tried.of === asked ? tried.answer : null
  const isTrying = hasEnds && asked !== null && answer === null

  // a word that is only offered is marked, so whoever types writes their own in its place, and not behind it
  const wordField = useRef<HTMLInputElement>(null)
  const offered = kept.word === null ? (joined?.holds ?? 'from') : null
  useEffect(() => { if (offered !== null && document.activeElement === wordField.current) wordField.current?.select() }, [offered])

  if (!isThere || ends === null) return <SettingsDialog title={t('companyMap.graph.edit.link.title')} onClose={() => onDone(null)} wide="lg" scrollBody name="map-link"><ReadingStatus known={known} /></SettingsDialog>

  const names = { from: written(titleOf(one)), to: written(titleOf(other)) }
  /** What is shown and sent: what was found or chosen, and before that an empty field on the side that most likely has it. */
  const shown: Joined = joined ?? { holds: 'from', place: 0, fields: [''], rule: null, keyRule: null, many: '' }
  const named = otherSide(shown.holds)
  const word = kept.word ?? t(shown.holds === 'from' ? 'companyMap.graph.edit.link.belongsTo' : 'companyMap.graph.edit.link.has')
  const [fieldNames, otherKey] = [fieldTitles(now, { from, to }[shown.holds]), keyTitles(now, { from, to }[named])]
  const byThing = { from, to }[named].startsWith('thing/') || asThings
  const session = sessionStore.snapshot().session?.user
  const step = (map: typeof now, stepId: string) => linkStep(map, { from, to, word: word.trim(), joined: shown, asThings, owner: session ? `person:${session.id}` : null, me: session }, stepId)
  const isWhole = hasEnds && word.trim() !== '' && shown.fields.length > 0 && shown.fields.every((name) => name !== '') && shown.many !== ''
  const link = isWhole ? step(now, '').put.at(-1)! : null
  const { same, others } = linksBetween(now, { from, to }, link?.content ?? null)
  const choose = (next: Partial<Joined>): void => keep({ joined: { ...shown, ...next } })
  const byHand = (): void => {
    keepUnsent(`map.${editing.name}.graph.new.link`, null)
    close()
    onInstead({ is: 'new', kind: 'link', place: null, first: { title: kept.word ?? '', ...sidesByHand({ from, to }) } })
  }
  const words = [...new Set(linksOf(now).map((text) => titleOf(text)))]
  /** Each table in which the field can stand. */
  const places = hasEnds ? SIDES.filter((side) => from !== to || side === 'from').flatMap((side) => ends[side].fields.map((_fields, at) => ({ side, at, of: ends[side].end.places[at]! }))) : []
  const nameOfPlace = ({ side, of }: (typeof places)[number]): string => t('companyMap.graph.edit.link.inBox', { title: ends !== null && hasEnds && ends[side].fields.length > 1 ? `${names[side]}, ${nameOfSource(of.source)}` : names[side], other: names[otherSide(side)] })
  const columns = hasEnds ? [...new Set(ends[shown.holds].fields[shown.place]?.values() ?? [])] : []

  const why = ends !== null && 'why' in ends ? t(`companyMap.graph.edit.link.no.${ends.why}`, { title: names[ends.side] }) : null
  return (
    <SettingsDialog
      title={t('companyMap.graph.edit.link.title')} onClose={() => onDone(null)} wide="lg" scrollBody name="map-link"
      onSubmit={() => { if (link && desk.step(step)) { close(); onDone({ key: `link/${link.id}` }) } }}
      actions={<><SecondaryButton onClick={() => { close(); onDone(null) }}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={!isWhole} data-draw-link="">{t('companyMap.graph.edit.link.draw')}</PrimaryButton></>}
    >
      <div className="grid min-w-0 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)]" data-link-sentence="">
        <p dir="auto" className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2 text-label font-medium wrap-anywhere" data-link-from="">{names.from}</p>
        <Labelled label={t('companyMap.graph.edit.link.word')}>
          {(ids) => (
            <>
              <input {...ids} ref={wordField} onFocus={({ target }) => { if (offered !== null) target.select() }} type="text" dir="auto" list={`${id}-words`} maxLength={SHORT} aria-required="true" value={word} onChange={({ target }) => keep({ word: target.value })} className={INPUT} data-link-word="" />
              <datalist id={`${id}-words`}>{words.map((text) => <option key={text} value={text} />)}</datalist>
            </>
          )}
        </Labelled>
        <p dir="auto" className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2 text-label font-medium wrap-anywhere" data-link-to="">{names.to}</p>
      </div>
      {why !== null ? <Notice tone="info"><p data-link-no="">{why} {t('companyMap.graph.edit.link.handHelps')}</p></Notice> : (
        <>
          <div className="flex min-w-0 flex-col gap-3">
            {places.length > 1 && (
              <Labelled label={t('companyMap.graph.edit.link.where')}>
                {(ids) => (
                  <select {...ids} value={`${shown.holds} ${shown.place}`} onChange={({ target }) => { const [side, at] = target.value.split(' '); const next = places.find((one) => one.side === side && String(one.at) === at)!; keep({ joined: { holds: next.side, place: next.at, fields: (hasEnds ? ends[otherSide(next.side)].end.places[0]!.key : ['']).map(() => ''), rule: null, keyRule: null, many: '' } }) }} className={INPUT} data-link-where="">
                    {places.map((one) => <option key={`${one.side} ${one.at}`} value={`${one.side} ${one.at}`}>{nameOfPlace(one)}</option>)}
                  </select>
                )}
              </Labelled>
            )}
            {shown.fields.map((field, at) => (
              <Labelled key={at} label={byThing || otherKey === null ? t('companyMap.graph.edit.link.fieldOfThing', { title: names[shown.holds], other: names[named] }) : t('companyMap.graph.edit.link.fieldIs', { title: names[shown.holds], other: names[named], key: written(otherKey[at] ?? '') })}>
                {(ids) => (
                  <select {...ids} value={field} onChange={({ target }) => choose({ fields: shown.fields.map((was, index) => (index === at ? target.value : was)), rule: null, keyRule: null })} className={INPUT} data-link-field={at}>
                    {!columns.includes(field) && <option value={field}>{field === '' ? t('studio.map.questions.form.choose') : written(field)}</option>}
                    {columns.map((name) => <option key={name} value={name}>{written(fieldNames.get(name) ?? name)}</option>)}
                  </select>
                )}
              </Labelled>
            ))}
            {byThing && shown.fields.every((name) => name !== '') && <KeyRuleFields rule={shown.rule ?? {}} isJoined={shown.fields.length > 1} disabled={false} onChange={(rule) => choose({ rule, keyRule: shown.keyRule ?? {} })} {...(asThings && { label: t('companyMap.graph.edit.link.ruleIn', { title: names[shown.holds] }) })} />}
            {asThings && shown.fields.every((name) => name !== '') && <KeyRuleFields rule={shown.keyRule ?? {}} isJoined={shown.fields.length > 1} disabled={false} onChange={(keyRule) => choose({ keyRule, rule: shown.rule ?? {} })} label={t('companyMap.graph.edit.link.ruleIn', { title: names[named] })} />}
            <Labelled label={t('companyMap.write.link.many')}>
              {(ids) => (
                <select {...ids} value={shown.many} onChange={({ target }) => choose({ many: target.value })} className={INPUT} data-link-many="">
                  {shown.many === '' && <option value="">{t('studio.map.questions.form.choose')}</option>}
                  {LINK_MANY.map((many) => <option key={many} value={many}>{t(`companyMap.plain.link.${many}`, names)}</option>)}
                </select>
              )}
            </Labelled>
          </div>
          <div role="status" className="flex min-w-0 flex-col gap-2 rounded-lg bg-sunken p-3 text-label-sm" data-link-tried={isTrying ? 'now' : answer === null ? 'not' : answer === 'failed' ? 'failed' : answer.ok ? shareOf(answer.link).toFixed(3) : answer.why}>
            {isTrying ? <p>{t('companyMap.graph.edit.link.trying')}</p>
              : answer === null ? <p>{t('companyMap.graph.edit.link.chooseField')}</p>
              : answer === 'failed' ? <><p>{t('companyMap.graph.edit.link.failed')}</p><button type="button" className={TEXT_BUTTON} onClick={() => setRound((last) => last + 1)}>{t('companyMap.failed.again')}</button></>
              : answer.ok ? <Counts link={answer.link} names={names} />
              : <p>{t(`companyMap.graph.edit.link.no.${answer.why}`, { title: names[named], source: answer.source === null ? '' : nameOfSource(answer.source), from: names.from, to: names.to })} {t('companyMap.graph.edit.link.still')}</p>}
          </div>
          {answer !== null && answer !== 'failed' && answer.ok && answer.others.length > 0 && hasEnds && (
            <div className="flex min-w-0 flex-col items-start gap-1 text-label-sm" data-link-others={answer.others.length}>
              <p className="text-secondary">{t('companyMap.graph.edit.link.couldBe')}</p>
              {answer.others.map((link, at) => {
                const found = foundOf(ends, link)
                return <button key={at} type="button" className={`${TEXT_BUTTON} text-start wrap-anywhere`} onClick={() => keep({ joined: found })}>{t('companyMap.graph.edit.link.other', { title: names[found.holds], field: found.fields.map((name) => written(fieldTitles(now, { from, to }[found.holds]).get(name) ?? name)).join(', '), share: percentWord(shareOf(link)) })}</button>
              })}
            </div>
          )}
          {asThings && <Notice tone="info"><p data-link-as-thing="">{t('companyMap.graph.edit.link.asThing', { title: names[named], holds: names[shown.holds] })}</p></Notice>}
        </>
      )}
      {same && <Notice tone="info"><p data-link-same="">{t('companyMap.graph.edit.link.same', { title: written(titleOf(same)) })}</p></Notice>}
      {!same && others.length > 0 && <p className="text-label-sm text-secondary" data-link-second={others.length}>{t('companyMap.graph.edit.link.second', { count: others.length, names: others.slice(0, 3).map((text) => quoted(t, written(titleOf(text)))).join(', ') })}</p>}
      <button type="button" className={`${TEXT_BUTTON} self-start`} onClick={byHand} data-link-by-hand="">{t('companyMap.graph.edit.link.byHand')}</button>
    </SettingsDialog>
  )
}

/** Only counts: no key of a source is ever in the page. */
function Counts({ link, names }: { link: Extract<Tried, { ok: true }>['link']; names: Record<'from' | 'to', string> }): ReactNode {
  const t = useMapText()
  const { holds, count: { keys, looked, one, none, several, empty }, all, byChance } = link
  const said = { from: names[holds], to: names[otherSide(holds)] }
  return (
    <>
      <p className="font-medium">{t(one + several === 0 ? 'companyMap.graph.edit.link.triedNone' : 'companyMap.graph.edit.link.tried', { ...said, one: formatNumber(one), looked: formatNumber(looked), share: percentWord(looked === 0 ? 0 : one / looked) })}</p>
      <p>
        {[
          one + several > 0 && (none === 0 ? t('companyMap.graph.edit.link.noneWithout') : t('companyMap.graph.edit.link.without', { count: none, number: formatNumber(none) })),
          one + several > 0 && (several === 0 ? t('companyMap.graph.edit.link.noneTwice') : t('companyMap.graph.edit.link.twice', { count: several, number: formatNumber(several) })),
          empty > 0 && t('companyMap.graph.edit.link.empty', { count: empty, number: formatNumber(empty) }),
          !all && t('companyMap.graph.edit.link.part', { looked: formatNumber(looked), keys: formatNumber(keys) }),
          one + several === 0 && t('companyMap.graph.edit.link.still'),
        ].filter(Boolean).join(' ')}
      </p>
      {byChance > MUCH_BY_CHANCE && <p className="text-destructive" data-link-by-chance="">{t('companyMap.graph.edit.link.byChance', { share: percentWord(byChance) })}</p>}
    </>
  )
}
