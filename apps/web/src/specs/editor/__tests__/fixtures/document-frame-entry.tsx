/** Browser fixture of ../document-frame.browser.test.ts: the page of a document that learns late which agent it has. */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { openForPage, setAgentProject } from '../../../agent/chat/drawer-state'
import { DocumentFrame, useDocumentFrame } from '../../DocumentFrame'

export interface DocumentFramePage {
  reveal: NonNullable<ReturnType<typeof useDocumentFrame>>['reveal']
  /** The page knows its project's agent now. */
  agentIsKnown(): void
  /** Beside the specification it opens by itself for who never chose, as `useAgentDrawerOpenHere` does once the page is there. */
  agentOpensByItself(): void
}

const page = window as unknown as DocumentFramePage

setupI18n([initReactI18next])
page.agentIsKnown = () => setAgentProject({ orgId: 'org', orgSlug: 'acme', projectId: 'project', projectKey: 'SHOP' }, null)
page.agentOpensByItself = () => openForPage(true, 1600)

function Text() {
  const frame = useDocumentFrame()
  if (frame) page.reveal = frame.reveal
  return <p>Text</p>
}

createRoot(document.getElementById('root')!).render(<DocumentFrame label="Requirements" tree={<p>Tree</p>}><Text /></DocumentFrame>)
