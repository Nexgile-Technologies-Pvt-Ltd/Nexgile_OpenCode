/** What the company map says of a text that stands on another page (CMP-6): `shell/on-company-map.tsx` loads it, with the texts of the map, where there is something to say. */
import type { ComponentProps } from 'react'
import { KnownWord } from './KnownWord'
import { InMapNotice, OnMap } from './OnMap'

export type BesideTextProps = ({ show: 'state' } & ComponentProps<typeof OnMap>) | ({ show: 'change-there' } & ComponentProps<typeof InMapNotice>) | ({ show: 'known' } & ComponentProps<typeof KnownWord>)

export default function BesideText(props: BesideTextProps) {
  if (props.show === 'known') return <KnownWord client={props.client} orgId={props.orgId} orgSlug={props.orgSlug} word={props.word} className={props.className} />
  return props.show === 'state' ? <OnMap map={props.map} orgSlug={props.orgSlug} /> : <InMapNotice id={props.id} map={props.map} orgSlug={props.orgSlug} />
}
