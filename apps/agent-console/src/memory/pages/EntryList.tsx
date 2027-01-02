/**
 * What agents and programs have written in the area: all entries, or those that say what somebody asks, and below them what belongs to the memory. The
 * address has the search in it.
 */
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { fromAsked, growthOf, nameOfWord, wordOfAgent, wordOfSource } from '../from.ts'
import { GrowthCard, MineCard } from './AroundMemory.tsx'
import { Entries } from './Entries.tsx'
import { FoundEntries } from './FoundEntries.tsx'
import { KindChips } from './KindChips.tsx'
import { OldKinds } from './OldKinds.tsx'
import { ProgramCards } from './ProgramCards.tsx'
import { RepairCard } from './RepairCard.tsx'
import { TryCard } from './TryCard.tsx'
import { WaitingCard } from './WaitingCard.tsx'
import { WhereKept } from './WhereKept.tsx'

const PAGE = 20
/** One that has nothing any more is still what the address asks for. */
const withAsked = (all: readonly string[], asked: string | undefined): string[] => [...new Set([...all, ...(asked === undefined ? [] : [asked])])].sort((a, b) => a.localeCompare(b))

export function EntryList({ area: ofPerson, me }: { area: AreaOfMe; me: { name: string } }) {
  const area = ofPerson.id
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, after] = [asked.get('search')?.trim() ?? '', asked.get('after') ?? '']
  const { from, which } = fromAsked(asked)
  const kind = startOfMaybe(asked.get('kind')?.trim(), 60) ?? ''
  const isFinding = search !== ''
  const known = useAnswer<'memory.entries' | 'memory.find'>(isFinding ? 'memory.find' : 'memory.entries', { params: { area }, query: { ...which, ...(kind && { kind }), ...(isFinding ? { search } : { ...(after && { after }), limit: PAGE }) } })
  const { data } = known
  const kinds = useAnswer('memory.kinds', { params: { area }, query: { ...which } })
  const found = data && 'without' in data ? data : null
  const listed = data && 'next' in data ? data : null
  const pathOf = (query: Record<string, string>): string => {
    const text = new URLSearchParams(Object.entries({ search, from, kind, ...query }).filter(([, value]) => value !== '')).toString()
    return areaPath(area, 'memory') + (text && `?${text}`)
  }
  const go = (query: Record<string, string>): void => address.go(pathOf(query))
  const nothing = nothingOn(t, after, t(isFinding || from || kind ? 'memories.list.nothing' : 'memories.list.empty'))
  const shown = found ? { count: found.entries.length + found.about.length, hasMore: found.more, nothing } : listed && { count: listed.entries.length, hasMore: listed.next !== null, nothing }
  return (
    <>
      <ListForm values={{ search, from }} from={after} found={shown} send={t('runs.list.find')} onSend={go} className="max-w-4xl">
        <ListField label={t('memories.found.label')} className="min-w-0 flex-1 basis-64">
          <input name="search" type="search" maxLength={500} className={FIELD} />
        </ListField>
        <ListField label={t('memories.list.from')} className="min-w-0 basis-64">
          <select name="from" className={FIELD}>
            <option value="">{t('memories.list.everybody')}</option>
            <optgroup label={t('memories.programs')}>
              <option value="programs">{t('memories.list.allPrograms')}</option>
              {withAsked(data?.sources ?? [], which.source).map((source) => (
                <option key={source} value={wordOfSource(source)}>
                  {visible(source)}
                </option>
              ))}
            </optgroup>
            <optgroup label={t('memories.list.fromAgents')}>
              <option value="agents">{t('memory.agent.all')}</option>
              {withAsked(data?.agents.map(wordOfAgent) ?? [], which.agent === undefined ? undefined : from).map((word) => (
                <option key={word} value={word}>
                  {nameOfWord(word)}
                </option>
              ))}
            </optgroup>
          </select>
        </ListField>
      </ListForm>
      <KindChips area={area} which={which} chosen={kind} isFinding={isFinding} pathOf={(one) => pathOf({ kind: one })} />
      <OldKinds area={ofPerson} onNews={() => void Promise.all([kinds.refresh(), known.refresh()])} />
      <KnownPart known={known}>
        {shown?.count === 0 && <Notice>{nothing}</Notice>}
        {found && <FoundEntries area={area} search={search} found={found} />}
        {listed && listed.entries.length > 0 && <Entries area={area} entries={listed.entries} timeZone={listed.timeZone} />}
        {/* also without an entry: a card below says when all was looked at */}
        {listed && <AreaClock timeZone={listed.timeZone} />}
        {listed && (
          <ListPages
            label={t('memories.list.pages')}
            back={after ? { text: t('memory.newest'), go: () => go({}) } : null}
            on={listed.next === null ? null : { text: t('agents.list.more'), go: () => go({ after: listed.next! }) }}
          />
        )}
      </KnownPart>
      <WaitingCard area={ofPerson} />
      <div className="mt-6 grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        <div className="min-w-0 space-y-4">
          <RepairCard area={ofPerson} />
          <WhereKept area={ofPerson} />
        </div>
        <div className="min-w-0 space-y-4">
          <TryCard area={area} />
          <GrowthCard area={area} agent={growthOf(which)} />
        </div>
        <div className="min-w-0 space-y-4">
          <ProgramCards area={ofPerson} kinds={kinds.data?.kinds.flatMap(({ kind, isGone }) => (isGone ? [] : [kind]))} />
          <MineCard area={ofPerson} me={me} />
        </div>
      </div>
    </>
  )
}
