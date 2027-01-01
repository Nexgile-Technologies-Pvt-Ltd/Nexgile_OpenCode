/** One thing becomes two (GRF-2): which of its parts go into the new one, what the two are called, and with which of them everything stays that hangs on it. */
import { useId, useState } from 'react'
import { type Choices, halves, keyOf, leaderOf, type MapText, newId, partsOf, split, splitStep, textOf, titleOf } from '@nexgile/agent-ontology/edit'
import { written } from '@nexgile/agent-spec/signs'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { sessionStore } from '../../../shell/session'
import { useMapText } from '../../../studio/ontology/map-text'
import { LABEL } from '../../../studio/ontology/parts'
import { INPUT, Labelled } from '../../../studio/ontology/questions/form-parts'
import { isGroup, isText, keepUnsent, unsentOf } from '../../../studio/unsent'
import { useSourceName } from '../../sources'
import { bodyOf, startOf } from '../../write/new'
import { closedNames, type DialogProps } from './Dialogs'
import { Effects } from './Effects'
import { sourcesIn } from './link'
import { ClosedNote, ReadingStatus } from './parts'
import { useKnown } from './use-known'

interface Kept { parts: readonly string[] | null; stays: string | null; goes: string | null; choices: Choices }
const isName = (kept: unknown): boolean => kept === null || isText(kept)
const isKept = (kept: unknown): kept is Kept => isGroup(kept) && (kept.parts === null || (Array.isArray(kept.parts) && kept.parts.every(isText))) && isName(kept.stays) && isName(kept.goes) && isGroup(kept.choices) && Object.values(kept.choices).every(isText)

export function SplitDialog({ doing: { key }, desk, state: { now }, editing, onDone }: DialogProps<'split'>) {
  const t = useMapText()
  const id = useId()
  const nameOfSource = useSourceName()
  const known = useKnown(desk, [key])
  const place = `map.${editing.name}.graph.split.${key}`
  const [kept, setKept] = useState<Kept>(() => unsentOf(place, isKept) ?? { parts: null, stays: null, goes: null, choices: {} })
  const keep = (next: Partial<Kept>): void => setKept((before) => { const all = { ...before, ...next }; keepUnsent(place, all); return all })
  const close = (): void => keepUnsent(place, null)
  const text = now.get(key)
  const title = t('companyMap.graph.edit.split.title', { title: text ? written(titleOf(text)) : '' })
  const cancel = <SecondaryButton onClick={() => { close(); onDone(null) }}>{t('common.cancel')}</SecondaryButton>
  if (!known.isThere || !text) return <SettingsDialog title={title} onClose={() => onDone(null)} wide="lg" scrollBody name="map-split" actions={cancel}><ReadingStatus known={known} /></SettingsDialog>

  const all = partsOf(text.content)
  const leader = leaderOf(text.content)
  const objectOf = (part: (typeof all)[number][1]): MapText | undefined => now.get(`object/${textOf(part.object)}`)
  const nameOfPart = ([name, part]: (typeof all)[number]): string => { const object = objectOf(part); return t('companyMap.write.thing.partIn', { name: written(object ? titleOf(object) : textOf(part.object)), source: nameOfSource(textOf(part.source) || name) }) }
  // the one that says which ones there are stays, and the last one is the one that somebody has added by mistake most of the time
  const chosen = (kept.parts ?? all.map(([name]) => name).filter((name) => name !== leader).slice(-1)).filter((name) => all.some(([one]) => one === name))
  const both = halves(now, { thing: key, parts: chosen })
  const goingObject = objectOf(all.find(([name]) => name === chosen[0])?.[1] ?? {})
  const names = { stays: kept.stays ?? titleOf(text), goes: kept.goes ?? (goingObject ? titleOf(goingObject) : '') }
  const session = sessionStore.snapshot().session?.user
  const two = typeof both === 'string' ? null : (() => {
    const { content } = bodyOf('thing', { ...startOf('thing'), title: names.goes.trim(), ...both.goes, ...(text.content.owner !== undefined && { owner: text.content.owner }) }, { owner: null, area: '', source: '' }, session)
    return { stays: { ...text, content: { ...both.stays, title: names.stays.trim() } }, goes: { kind: 'thing' as const, id: newId(now, 'thing', names.goes), content, area: text.area, sources: sourcesIn(content) } }
  })()
  const given = two && { thing: key, ...two, choices: kept.choices }
  const plan = given && split(now, given)
  const closed = plan && closedNames(t, desk, plan)
  const isReady = given !== null && names.stays.trim() !== '' && names.goes.trim() !== '' && closed === null
  return (
    <SettingsDialog
      title={title} onClose={() => onDone(null)} wide="lg" scrollBody name="map-split"
      onSubmit={() => { if (given && isReady && desk.step((map, step) => splitStep(map, given, step))) { close(); onDone({ key: keyOf(given.goes), out: plan!.out }) } }}
      actions={<>{cancel}<PrimaryButton type="submit" disabled={!isReady} data-split="">{t('companyMap.graph.edit.split.do')}</PrimaryButton></>}
    >
      {both === 'one_part' || both === 'no_thing' ? <Notice tone="info"><p data-split-no={both}>{t('companyMap.graph.edit.split.onePart')}</p></Notice> : (
        <>
          <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${id}-parts`}>
            <legend className={`${LABEL} mb-1`}>{t('companyMap.graph.edit.split.which')}</legend>
            {all.map((part) => {
              const [name] = part
              return (
                <label key={name} className="flex min-w-0 items-start gap-2 text-label-sm">
                  <input type="checkbox" checked={chosen.includes(name)} onChange={({ target }) => keep({ parts: target.checked ? [...chosen, name] : chosen.filter((one) => one !== name) })} className="mt-0.5 size-4 shrink-0 accent-accent" data-split-part={name} />
                  <span dir="auto" className="min-w-0 wrap-anywhere">{nameOfPart(part)}{name === leader && <span className="text-secondary"> {t('companyMap.graph.edit.split.leads')}</span>}</span>
                </label>
              )
            })}
            <p id={`${id}-parts`} role="status" className="text-label-sm text-destructive empty:hidden">{both === 'none_goes' ? t('companyMap.graph.edit.split.noneGoes') : both === 'all_go' ? t('companyMap.graph.edit.split.allGo') : null}</p>
          </fieldset>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {(['stays', 'goes'] as const).map((which) => (
              <Labelled key={which} label={t(`companyMap.graph.edit.split.${which}`)}>
                {(ids) => <input {...ids} type="text" dir="auto" maxLength={200} aria-required="true" value={names[which]} onChange={({ target }) => keep({ [which]: target.value })} className={INPUT} data-split-name={which} />}
              </Labelled>
            ))}
          </div>
          {plan && <Effects effects={plan.effects} names={{ stays: written(names.stays), follows: written(names.goes) }} of="split" choices={kept.choices} onChoose={(choices) => keep({ choices })} />}
          {closed && <ClosedNote names={closed} />}
        </>
      )}
    </SettingsDialog>
  )
}
