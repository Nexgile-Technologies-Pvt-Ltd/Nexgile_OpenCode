/**
 * Browser fixture of ../words-kept.browser.test.ts: a title that saves when it is left, on a page that a colleague
 * changes too (`window.colleague`), a picture of a file that the agent describes too (`window.agent`), and a search box
 * whose search stands in the address (`window.back`).
 */
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { KnowledgePicture } from '@nexgile/platform-client'
import { useTypedSearch } from '../../../shell/use-typed-search'
import { TextSave } from '../../components/TextSave'
import { PictureItem } from '../../knowledge/FilePictures'

setupI18n([initReactI18next])

export interface WordsKeptPage {
  colleague(title: string | null): void
  agent(text: string): void
  saves: [title: string, version: number][]
  searches: string[]
  back(words: string): void
}
const page = window as unknown as WordsKeptPage
page.saves = []
page.searches = []

function Title() {
  const [item, setItem] = useState({ title: 'Sign in', version: 1 })
  const [isSaving, setSaving] = useState(false)
  // null: another field of the same item changes
  page.colleague = (title) => void setTimeout(() => setItem((now) => ({ title: title ?? now.title, version: now.version + 1 })))
  const onSave = (title: string, version: number) => {
    page.saves.push([title, version])
    setSaving(true)
    setTimeout(() => {
      // as the platform answers: another version is refused, and a title is stored with single spaces
      setItem((now) => (now.version === version ? { title: title.replace(/\s+/g, ' '), version: version + 1 } : now))
      setSaving(false)
    }, 50)
  }
  return <TextSave id="title" className="" value={item.title} version={item.version} disabled={isSaving} required onSave={onSave} data-title="" />
}

function Picture() {
  const [description, setDescription] = useState<KnowledgePicture['description']>(null)
  const describe = (text: string, state: 'proposed' | 'confirmed') => void setTimeout(() => setDescription({ text, state, byAgent: state === 'proposed', inText: true, decidedBy: null, decidedAt: null }), 50)
  page.agent = (text) => describe(text, 'proposed')
  return <PictureItem picture={{ key: 'p1', number: 1, place: '', viewable: false, description }} src="" canManage busy={false} problem={null} onSave={(text) => describe(text.replace(/\s+/g, ' '), 'confirmed')} onRemove={() => void setTimeout(() => setDescription(null), 50)} />
}

function Search() {
  const [asked, setAsked] = useState('')
  page.back = (words) => void setTimeout(() => setAsked(words))
  const [words, setWords] = useTypedSearch(asked, (next) => {
    page.searches.push(next)
    setAsked(next)
  })
  return <input type="search" aria-label="Search" value={words} onChange={(event) => setWords(event.target.value)} data-search="" data-asked={asked} />
}

createRoot(document.getElementById('root')!).render(<><Title /><Picture /><Search /></>)
