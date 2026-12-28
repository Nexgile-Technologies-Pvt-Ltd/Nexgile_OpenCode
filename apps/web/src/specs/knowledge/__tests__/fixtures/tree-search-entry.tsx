/** Browser fixture of ../tree-search.browser.test.ts: the search on top of the Knowledge tree, with the page's address and nothing below it. */
import { useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { useShellSearch } from '../../../../shell/router'
import { TreeFilterFields } from '../../../contents/TreeHead'
import { knowledgeAddressOf, knowledgeSearchPath } from '../../../paths'
import type { KnowledgeOnly } from '../../use-found-files'
import { useTreeSearch } from '../../use-tree-search'

export interface TreeSearchPage {
  /** How often the files were searched for the same words again. */
  again: number
  /** Each address the page went to, in order. */
  went: string[]
}

const page = window as unknown as TreeSearchPage
page.again = 0
page.went = []

setupI18n([initReactI18next])

function Fixture() {
  const address = knowledgeAddressOf(useShellSearch())
  const search = useTreeSearch(
    address.is === 'search' ? address.text : null,
    useCallback((text: string) => {
      const path = knowledgeSearchPath('acme', 'SHOP', text)
      page.went.push(decodeURIComponent(path))
      return path
    }, []),
    () => {
      page.again += 1
    },
  )
  return (
    <>
      <button type="button" onClick={() => search.setOpen(!search.isOpen)}>Search</button>
      <output>{search.filter.only}</output>
      {search.isOpen && (
        <TreeFilterFields
          id="filter"
          text={search.filter.text}
          only={search.filter.only}
          label="Search the files"
          hint="Search"
          maxChars={200}
          choicesLabel="Which files show"
          choices={[{ id: 'all', words: 'All files' }, { id: 'old', words: 'Old' }]}
          said=""
          onText={(text) => search.change({ text })}
          onOnly={(only) => search.change({ only: only as KnowledgeOnly })}
          onClose={() => search.setOpen(false)}
          onEnter={search.searchNow}
        />
      )}
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Fixture />)
