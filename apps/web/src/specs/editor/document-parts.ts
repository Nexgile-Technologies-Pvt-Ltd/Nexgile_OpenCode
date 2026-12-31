/**
 * Everything that adds a tab, a button or a bar to the document page (`registries.ts`), for the pages that show a
 * document: a spec's, a project document's, a shared document's and a knowledge note's. Each of them loads by itself
 * (`routes.tsx`), so each imports this one list: whichever a person opens first, a document has the same tabs and
 * buttons in the same order. Tabs and buttons of the same `order` keep the order of the lines here. Which of them show
 * on a document is each one's `visible`, `shared` and `guest`.
 */
// SGN-3: Download as Word or PDF
import '../doc-files'
// DPH-6: the Depth tab
import '../depth'
// SPC-04: Suggesting, the Suggestions tab and the review bar
import '../suggestions'
// SPC-08: the Checks tab and Insert EARS criterion
import '../checks'
import '../quality'
// DSI-7: AI behaviour
import '../ai'
// SGN-6: Insert a shared requirement, and For other projects
import '../shared-requirements'
import '../variants'
import '../standards'
// SPC-17: Insert image
import './attachments'
// EDT-4: Insert table
import './tables'
// SAG-01: Draft with agent, Refine with agent, Ask agent and the Agent tab
import '../agent'
// SPC-05: Comments
import '../comments'
// PGE-2: a work item from selected text
import '../items'
// TRC-9: the mark of a document that rests on restricted sources
import '../restricted'
// SPC-07: the Approvals tab
import '../approvals'
// TRC-1.3: the Sources tab and Add source
import '../sources'
import '../demands'
// SCP-14: Goals
import '../goals'
// SPC-06: the History tab
import '../versions'
// SPC-13: Download as Markdown
import '../repo'
// EDT-7: Share
import '../shares'
// SPC-09: the Links, Linked from and Design level tabs, and Link to code
import '../design-docs'
// MAP-5: Mark as do not touch
import '../do-not-touch'
// IMP-3: the Rule changes tab of requirements and bugfix documents, the Rules tab of a feature document
import '../feature-rules'
// the Front matter tab of a steering document
import '../product-docs/index'
// SSK-1: the Skill tab (description and category) of a skill
import '../skills'
// PGE-7: One-page summary, and the bar of one
import '../summaries'
import '../summaries/shared-look'
// KNW-5: Make a clickable design, Make slides, and the ones of the document
import '../drawings'
// DOC-1: the Changes tab of a feature (the specs that change it)
import '../features'
// KNW-2: "/page" in a page of Knowledge
import '../knowledge/use-page-in-text'
