/**
 * SGN-7: the tools somebody with a role on a part of a project may call for it (docs/adr/0027-project-areas.md), as
 * `authz/area-routes.ts` says it for the routes. In a call of any other tool such a person has no role on the project, so it is
 * not found; a new tool is closed until it is put here.
 *
 * What a tool here answers is held to their parts by the database (the policy `area_limit`), like a route's answer.
 * `src/specs/areas/__tests__/area-agent.integration.ts` calls each of them as a supplier and looks for what is outside.
 *
 * Not here on purpose: everything about the code (an agent of theirs gets no repository), what makes, moves or deletes
 * something that is not in a part yet, and what reads something of the whole project only, such as its places: it would tell
 * them that the project has none.
 */
export const AREA_TOOLS: ReadonlySet<string> = new Set([
  'whoami',
  'list_projects',
  'list_work_items',
  'list_done_work_items',
  'get_next_work_item',
  'get_work_item',
  'list_spec_documents',
  'read_spec_index',
  'read_spec_document',
  'search_specs',
  'search_knowledge',
  'read_knowledge_outline',
  'read_knowledge_file',
  'view_knowledge_image',
  'read_wireframe',
  'read_chat_attachment',
  'read_shared_chats',
  'list_skills',
  'read_skill',
  'search_web',
  'read_web_page',
  'list_document_comments',
  'list_test_cases',
  'get_test_case',
  'list_linked_documents',
  'list_backlinks',
  'get_document_changes',
  'start_next_work_item',
  'update_work_item_status',
  'add_comment',
  'comment_on_document',
  'suggest_spec_change',
  'propose_work_items',
  'propose_work_item_changes',
  'ask_questions',
  'read_what_waits',
  'create_work_item',
  'update_work_item',
])
