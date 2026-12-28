/** The card of the word that a page is about, above what the page shows (HLP-3). An empty page has it beside its ways on (`PlaceEmpty`). */
import { useContext } from 'react'
import { WordTip } from '../components/WordTip'
import { PlaceWordContext } from './place-word'

export function PlaceTip() {
  const about = useContext(PlaceWordContext)
  if (!about || about.isEmpty || !about.tip.isOpen) return null
  return <div className="max-w-xl"><WordTip tip={about.tip} words={about.words} /></div>
}
