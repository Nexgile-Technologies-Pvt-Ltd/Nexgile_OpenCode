/**
 * The roadmap on paper (`usePrinting`). The chart is months wide and draws only the bars in view, so a sheet would hold its first weeks
 * and no name: paper gets the same items as a list, lane by lane, with their dates.
 */
import { useTranslation } from 'react-i18next'
import type { ProjectPerson } from '../project-people'
import { statusLabel } from '../items/statuses'
import { valueName } from './BoardView'
import type { RoadmapLayout } from './model/roadmap-layout'
import type { Lanes } from './model/query-url'

export interface RoadmapOnPaperProps {
  label: string
  /** The time that the chart shows, in words. */
  range: string
  lanes: Lanes
  layout: Pick<RoadmapLayout, 'lanes' | 'bars'>
  people?: readonly Pick<ProjectPerson, 'userId'>[] | undefined
  /** A day in words. */
  dayOf(date: string): string
  /** The dates of a lane that is a phase, in words. */
  datesOf(laneId: string): string | null
}

export function RoadmapOnPaper({ label, range, lanes, layout, people, dayOf, datesOf }: RoadmapOnPaperProps) {
  const { t } = useTranslation()
  return (
    <table className="w-full border-collapse text-label-sm [&_:is(td,th)]:px-2 [&_:is(td,th)]:py-1 [&_:is(td,th)]:text-start [&_:is(td,th)]:align-top" data-roadmap-paper={layout.bars.length}>
      <caption className="px-2 pb-2 text-start font-medium">{label}: {range}</caption>
      <thead>
        <tr className="border-b border-border">
          {(['title', 'status', 'startDate', 'dueDate'] as const).map((field) => <th key={field} scope="col" className="font-medium">{t(`specs.workItems.field.${field}`)}</th>)}
        </tr>
      </thead>
      {layout.lanes.map((lane) => {
        const dates = datesOf(lane.id)
        const bars = layout.bars.filter((bar) => bar.laneId === lane.id)
        if (bars.length === 0 && dates === null) return null
        return (
          <tbody key={lane.id} data-roadmap-paper-lane={lane.id}>
            <tr className="border-b border-border">
              <th scope="colgroup" colSpan={4}><span className="font-semibold">{valueName(t, lanes, lane, people)}</span>{dates && <span className="font-normal"> · {dates}</span>}</th>
            </tr>
            {bars.map(({ item, start, end }) => (
              <tr key={item.id} data-roadmap-paper-item={item.key}>
                <td className="wrap-anywhere">{item.key} <span dir="auto">{item.title}</span></td>
                <td>{item.status && statusLabel(t, { status: item.status, statusName: item.statusName ?? null })}</td>
                <td className="whitespace-nowrap">{item.startDate && dayOf(start)}</td>
                <td className="whitespace-nowrap">{item.dueDate && dayOf(end)}</td>
              </tr>
            ))}
          </tbody>
        )
      })}
    </table>
  )
}
