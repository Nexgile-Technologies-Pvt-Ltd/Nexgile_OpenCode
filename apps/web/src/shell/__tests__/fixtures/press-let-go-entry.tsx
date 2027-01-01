/** A row of a list, a field that proposes something, and the menu of the editor: what they have heard stands below them. */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { EntityRow } from '@/components/ui/entity-row'
import { InlineMenuSurface } from '../../../../../../packages/ui/src/components/ui/InlineMenuSurface'
import { Combo } from '../../../company-map/write/Combo'

const PEOPLE = ['Ada', 'Ben', 'Cleo']
const find = async (words: string) => PEOPLE.filter((one) => one.toLowerCase().includes(words.toLowerCase()))

function Page() {
  const [heard, setHeard] = useState<string[]>([])
  const hear = (what: string) => setHeard((before) => [...before, what])
  const openMenu = () => {
    const menu = new InlineMenuSurface<string>({
      className: 'menu',
      render: (element, items) => element.replaceChildren(...items.map((item, index) => {
        const line = Object.assign(document.createElement('div'), { textContent: item, className: 'item' })
        line.dataset.index = String(index)
        return line
      })),
      onSelect: (item) => hear(`menu ${item}`),
    })
    menu.mount()
    menu.element.style.top = '420px'
    menu.update(['Heading', 'Table'])
  }
  return (
    <main style={{ width: 400 }}>
      {PEOPLE.map((name) => <EntityRow key={name} title={`Chat with ${name}`} onPress={(event) => hear(`row ${name}${event.shiftKey ? ' shift' : ''}${event.button === 2 ? ' menu' : ''}`)} />)}
      <Combo id="who" label="Who" placeholder="Who" none="Nobody" value="" picked="" disabled={false} find={find} keyOf={(one) => one} optionOf={(one) => one} onChoose={(one) => hear(`field ${one}`)} />
      <button type="button" onClick={openMenu}>Menu</button>
      <p data-heard>{heard.join(', ')}</p>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(<Page />)
