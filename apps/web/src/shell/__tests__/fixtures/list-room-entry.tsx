/** A filter, a field that proposes something and a field for a person, each of them near the lower edge of a window that is low. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Member } from '@nexgile/platform-client'
import { Combo } from '../../../company-map/write/Combo'
import { PersonInput } from '../../../specs/components/PersonPicker'
import { FilterMenu } from '../../../studio/agents/register/FilterMenu'

const MANY = Array.from({ length: 20 }, (_, at) => `Part ${String(at + 1).padStart(2, '0')}`)
const find = async (words: string) => MANY.filter((one) => one.toLowerCase().includes(words.toLowerCase()))
const people = MANY.map((displayName, at) => ({ userId: `u${at}`, displayName, email: `part${at}@acme.test`, accountDeleted: false })) as unknown as Member[]

function Page() {
  const [now, setNow] = useState<string>()
  const [person, setPerson] = useState<Member | null>(null)
  return (
    <main style={{ width: 400, paddingTop: 260, paddingBottom: 900 }}>
      <FilterMenu name="part" label="Part" options={MANY.map((label) => ({ key: label, label }))} now={now} onChoose={setNow} most={MANY.length} />
      <Combo id="which" label="Which" placeholder="Which" none="Nothing" value="" picked="" disabled={false} find={find} keyOf={(one) => one} optionOf={(one) => one} onChoose={() => undefined} />
      <PersonInput<Member> people={{ status: 'ready', value: { people, truncated: false } } as never} exclude={new Set()} busy={false} label="Who" value={person} onChange={setPerson} />
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
