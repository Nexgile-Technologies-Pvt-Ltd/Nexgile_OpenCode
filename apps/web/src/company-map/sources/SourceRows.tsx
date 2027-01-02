/**
 * Who sees which rows of a source, and a try as somebody (ACR-5, docs/cloud/data-rows.md): the two cards that stand under Settings, Databases, for whoever looks after the databases, and beside
 * them what was tried to get around it (PRV-3). A source that is connected twice in Cowork has the first one for each connection. A source that only a Runtime reaches has none: its area says there who gets what.
 */
import type { CompanySource, DataConnection, DataConnectionPatch } from '@nexgile/platform-client'
import { NotRead } from '../../cloud/data/parts'
import { RowsCard } from '../../cloud/data/RowsCard'
import { TryCard } from '../../cloud/data/TryCard'
import { dataProblem } from '../../cloud/data/words'
import { useAnswer } from '../../cloud/use-answer'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { REREAD_MS } from './SourceList'
import { TriedCards } from './TriedCards'

/** `onChanged`: which tables are closed is another thing now, so what the page says of them above is old. */
export default function SourceRows({ source, onChanged }: { source: CompanySource; onChanged(): void }) {
  const { orgId, personal } = useCurrentOrg()
  const read = useAnswer(orgId, (signal) => platform.call('data.list', { params: { orgId } }, { signal }))
  const { value } = read
  usePeriodicRefresh(() => { if (!read.reading) read.again() }, REREAD_MS)
  if (!value) return read.error !== null && !dataProblem(read.error).isOff ? <NotRead error={read.error} reading={read.reading} onRetry={read.again} /> : read.error === null ? <div data-answer-waits="" /> : null
  // alone in their space nobody has to tell people apart. A rule that is there can be changed all the same
  const own = source.ways.flatMap(({ connectionId }) => value.items.filter((one) => one.id === connectionId && one.may.manage && (!personal || one.rows.by !== 'everyone')))
  const save = async ({ id, version }: DataConnection, body: Omit<DataConnectionPatch, 'expectedVersion'>) => {
    try {
      const { connection } = await platform.call('data.update', { params: { orgId, connectionId: id }, body: { ...body, expectedVersion: version } })
      read.put({ ...value, items: value.items.map((one) => (one.id === id ? connection : one)) })
      onChanged()
    } catch (refused) {
      // what is on the page is old: the next answer has what somebody else did
      if (dataProblem(refused).isOld) read.again()
      throw refused
    }
  }
  return own.length === 0 ? null : (
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="flex min-w-0 flex-col gap-4" data-source-rows={own.length}>
        {own.map((one, at) => <RowsCard key={one.id} id={at === 0 ? undefined : `data-rows-${at + 1}`} connection={one} isReading={read.reading} onSave={(body) => save(one, body)} onOld={read.again} />)}
        <TryCard connection={own[0]!} connections={value.items} />
      </div>
      <TriedCards isAlone={personal} />
    </div>
  )
}
