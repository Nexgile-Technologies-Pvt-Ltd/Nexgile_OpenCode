/**
 * HND-01 step 8: the Specs MCP tools' schemas, which platform-api registers and the desktop (HND-03) parses results
 * with. Inputs and outputs are strict (an unknown key is refused), the input limits hold, and the exported lists agree.
 */
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'
import {
  commentPlaceOf,
  doneWorkItemsRange,
  isSpecsMcpToolName,
  SPECS_MCP_AGENT_ONLY_TOOLS,
  SPECS_MCP_CHAT_ONLY_TOOLS,
  SPECS_MCP_ERROR_CODES,
  SPECS_MCP_LIMITS,
  SPECS_MCP_READ_TOOLS,
  SPECS_MCP_PROGRAM_ONLY_TOOLS,
  SPECS_MCP_STUDIO_ONLY_TOOLS,
  SPECS_MCP_TEST_ONLY_TOOLS,
  SPECS_MCP_TOOL_NAMES,
  SPECS_MCP_TOOLS,
  SPECS_MCP_WRITE_TOOLS,
  SpecsMcpToolError,
  type SpecsMcpToolDefinition,
  testLinesOf,
} from '../src/mcp-tools.ts'
import { CODE_COVERAGE_LIMITS, coveredPercent } from '../src/schemas/specs-design-docs.ts'
import { REVERSE_ENGINEERING_STEPS, ReverseEngineeringState, WORKFLOW_STATE_LIMITS, WORKFLOW_STATE_SCHEMAS, WorkflowState } from '../src/schemas/specs-workflows.ts'
import { WIREFRAME_LIMITS } from '../src/schemas/specs-attachments.ts'
import { DEMAND_LIMITS } from '../src/schemas/specs-demands.ts'
import { DIFFERENCE_LIMITS } from '../src/schemas/specs-differences.ts'

const ITEM = 'NEX-2'
const DOC = '01900000-0000-7000-8000-000000000001'

/** A valid input of each tool. */
const VALID: Record<string, Record<string, unknown>> = {
  whoami: {},
  list_projects: { organisation: 'acme' },
  list_work_items: { project: 'NEX', assignee: 'anyone', status: ['in_progress'], limit: 10 },
  list_done_work_items: { organisation: 'acme', project: 'NEX', from: '2026-12-01', to: '2026-12-15T18:00:00+05:30', spec: 'sign-in', limit: 100, cursor: 'next-page' },
  get_work_item: { item: ITEM },
  list_spec_documents: { project: 'NEX' },
  read_spec_index: { project: 'NEX', headings: true },
  read_spec_document: { document: DOC, offset: 0, limit: 1000 },
  search_specs: { project: 'NEX', query: 'in:comments lockout decided', type: 'comment', limit: 10 },
  search_knowledge: { project: 'NEX', query: 'session expiry', limit: 5 },
  read_knowledge_outline: { fileId: DOC, section: '4711:3-9', cursor: '300' },
  read_knowledge_file: { fileId: DOC, section: 'Login', cursor: '50000' },
  list_knowledge_folders: { organisation: 'acme', project: 'NEX' },
  view_knowledge_image: { organisation: 'acme', fileId: DOC },
  read_chat_attachment: { organisation: 'acme', attachmentId: DOC, cursor: '50000' },
  read_wireframe: { organisation: 'acme', document: DOC, wireframe: DOC, cursor: '100000' },
  read_frames: { organisation: 'acme', document: DOC, place: '2.1', cursor: '10' },
  read_config_tables: { organisation: 'acme', project: 'NEX', table: 'T_LIMITS', system: 'ERP', search: 'NEW', cursor: '100' },
  read_connected_system: { system: 'Policy library', tool: 'search', arguments: { query: 'retention', limit: 5, filter: { state: ['valid'] } } },
  list_skills: { organisation: 'acme', project: 'NEX' },
  read_skill: { organisation: 'acme', project: 'NEX', skill: 'review-requirements', cursor: '100000' },
  get_spec_impact: { organisation: 'acme', project: 'NEX', spec: 'export', group: 'work_items' },
  read_programme_state: {},
  list_open_points: { organisation: 'acme', project: 'NEX', state: 'all', spec: 'export', point: 'OP-12' },
  list_change_requests: { organisation: 'acme', project: 'NEX', state: 'decided', request: 'CR-12', cursor: '40' },
  list_terms: { organisation: 'acme', project: 'NEX', query: 'client', meanings: true },
  list_quality_questions: { organisation: 'acme', project: 'NEX', system: 'web_shop', language: 'de', document: DOC },
  list_measurements: { organisation: 'acme', project: 'NEX', system: 'batch' },
  list_parity: { project: 'NEX', plan: 'The old shop', show: 'open', query: 'refund' },
  list_live_features: { project: 'NEX', place: 'Côte d’Ivoire', query: 'pay an invoice', cursor: '10' },
  list_tracker_items: { organisation: 'acme', project: 'NEX', tracker: 'SHOP', groupBy: 'component', group: 'Kasse & Zahlung', show: 'open', cursor: '10042' },
  read_tracker_item: { organisation: 'acme', project: 'NEX', tracker: 'SHOP', ticket: 'SHOP-14', cursor: '51' },
  read_ticket_file: { organisation: 'acme', project: 'NEX', tracker: 'SHOP', ticket: 'SHOP-14', file: '40001', requestId: 'req-12345678' },
  list_repository_templates: { organisation: 'acme', project: 'NEX', template: 'acme/service-template', name: 'shop-api' },
  read_repository_wiki: { organisation: 'acme', repository: 'acme/shop', page: 'how-the-parts-fit', query: 'refund' },
  read_shared_chats: { organisation: 'acme', item: ITEM, cursor: '100000' },
  search_web: { query: 'GDPR data retention period ⏳' },
  read_web_page: { url: 'https://gdpr-info.eu/art-5-gdpr/' },
  get_next_work_item: { organisation: 'acme', project: 'NEX', phase: 'Saved baskets' },
  start_next_work_item: { organisation: 'acme', project: 'NEX', phase: 'Saved baskets', requestId: 'req_0001' },
  look_what_follows: { organisation: 'acme', project: 'NEX', question: 'What follows from the new prices?\nThey hold from 1 March.', requestId: 'req_0001' },
  update_work_item_status: { item: ITEM, status: 'blocked', note: 'Needs the staging database password', requestId: 'req_0001' },
  link_pull_request: { item: ITEM, url: 'https://github.com/acme/app/pull/12' },
  add_comment: { item: ITEM, body: 'Which branch?' },
  suggest_spec_change: { document: DOC, kind: 'replace', quote: { exact: 'old text' }, text: 'new text', note: 'clearer' },
  list_feedback_themes: { project: 'NEX', status: 'open' },
  list_document_comments: { organisation: 'acme', document: DOC, status: 'all', limit: 100, cursor: 'next-page' },
  report_difference: {
    project: 'NEX',
    question: 'How long is a basket kept?',
    documents: [{ document: DOC, quote: 'The shop SHALL keep a saved basket for 90 days.', place: 'AC-002.2', value: '90 days' }],
    code: [{ repository: 'acme/shop', commit: 'a'.repeat(40), path: 'jobs/clear-baskets.ts', line: 14, extract: 'const KEEP_DAYS = 60', value: '60 days' }],
    opinion: { side: 'text', reason: '60 days appears in no document and in no meeting.' },
  },
  comment_on_document: { document: DOC, quote: { exact: 'old text', prefix: 'the ', suffix: ' here' }, body: 'Is this still true? 🙂' },
  list_test_cases: { project: 'NEX', query: 'checkout', status: 'active', workItem: 'NEX-2', criterion: 'cart:2.3', limit: 20 },
  get_test_case: { project: 'NEX', case: 'TC-12' },
  get_code_coverage: { organisation: 'acme', project: 'NEX' },
  get_code_index_status: { organisation: 'acme', project: 'NEX' },
  get_push_changes: { repository: 'acme/app', before: '6113728f27ae82c7b1a177c8d03f9e96e0adf246', after: '0d1a26e67d8f5eaf1f6ba5c57fc3c7d91ac0fd1c' },
  list_linked_documents: { project: 'NEX', repository: DOC, paths: ['src/api/limits.ts', 'README.md'] },
  get_document_changes: { organisation: 'acme', document: DOC, sinceVersion: '01900000-0000-7000-8000-000000000002' },
  list_backlinks: { organisation: 'acme', document: DOC },
  get_connections: { organisation: 'acme', project: 'NEX', of: `criterion:${DOC}/1.2`, depth: 3, group: 'test', offset: 200 },
  submit_feedback: { project: 'NEX', title: 'Export button does nothing', body: 'Clicking Export on Safari 18 shows no file.', metadata: { app: '2.4.1', beta: true, retries: 2 } },
  propose_document: { type: 'system_design', title: 'Billing service', name: 'billing-service', scope: 'service', markdown: '## Overview\n\nCharges cards.', summary: 'A design document for billing' },
  propose_work_items: { spec: 'sign-in', items: [{ title: 'Lock after five tries', purpose: 'Stop guessing', type: 'feature' }], summary: 'Track the lockout' },
  propose_rename: { item: ITEM, title: 'Lock the account after five tries', summary: 'A clearer title' },
  propose_structure: { folders: [{ path: ['Shop', 'Checkout'], description: 'From the cart to the order', parts: ['guest-checkout'], specs: [{ title: 'Card payments', type: 'feature', about: 'Paying by card.' }] }], summary: 'Checkout has a folder of its own' },
  propose_move: { item: ITEM, parent: null, summary: 'Make it a top-level item' },
  propose_delete: { comment: DOC, summary: 'My comment is answered' },
  propose_work_item_changes: {
    changes: [
      { item: ITEM, phase: 'Foundations', reason: 'The sign-in page needs it first' },
      { item: 'NEX-3', phase: null, reason: 'Not planned yet' },
      { item: 'NEX-4', cancel: true, duplicateOf: 'NEX-5', reason: 'The same export as NEX-5 🙂' },
    ],
    summary: 'Plan the first phase',
  },
  propose_wireframe: { document: DOC, quote: { exact: 'at its top' }, label: 'Wireframe: sign-in 🔐', html: '<!doctype html><main><button disabled>Sign in</button></main>', note: 'The three states of Requirement 1' },
  propose_contract: { spec: 'sign-in', name: 'sign-in.yaml', text: 'openapi: 3.1.0\ninfo: { title: Sign in 🔐, version: 1.0.0 }\npaths: {}\n', summary: 'The routes of sign-in' },
  read_parity_folder: { plan: 'Old shop to new shop', folder: null },
  propose_parity: { features: [{ item: DOC, with: [DOC], note: 'Both take a code.', rules: [{ old: DOC, new: [DOC], result: 'different', note: '7 instead of 5.' }] }] },
  propose_difference_reasons: { field: 'Shipping cost', reasons: [{ difference: DOC, state: 'expected', reason: 'REQ-SHIP-004: free from the new warehouse 🚚', item: DOC }] },
  propose_cutover: { steps: [{ name: 'Close the old shop', kind: 'work', minutes: 15, waitsFor: [], conditions: [], undo: 'Open it again.' }] },
  propose_closing: { points: [{ kind: 'data_keep', name: 'Invoices', keepYears: 10, why: 'Tax law', unknown: 'Who may read them.', sources: [{ documentId: DOC, quote: 'Invoices are kept for ten years 🧾' }] }] },
  propose_question_sets: { sets: [{ title: 'Orders 🛒', role: 'Dispatch', intro: 'Two minutes.\nThank you.', questions: [{ kind: 'number', text: 'How long may an order be changed?', unit: 'hours', becomes: 'WHEN {answer} have passed, THE SYSTEM SHALL refuse a change.', documentId: DOC, openPoint: 12 }, { kind: 'choice', text: 'Who may change it?', options: ['Only the customer', 'Dispatch too'] }] }] },
  check_platform_upgrade: { upgrade: "Winter '27 ❄", findings: [{ component: DOC, verdict: 'touched', reason: 'It posts to the feed', fileId: DOC, quote: 'Posts to a feed stop 🧾' }], requestId: '01hzy-upgrade' },
  propose_merge: { merge: 'Two shops 🛒', rows: [{ row: DOC, difference: 'One takes cards. The other takes cash only.', rules: [DOC] }] },
  read_demand_section: { list: DOC, section: DOC },
  list_demands: { list: DOC, requirement: 'none', state: 'open', query: 'orders', cursor: 'x' },
  list_topics: { systems: ['web_shop'], cursor: 'undo' },
  record_topics: { systems: ['web_shop'], topics: [{ topic: 'undo', state: 'partly', note: 'Not for a paid order.', proofs: [{ document: DOC, quote: 'can be undone for 30 seconds' }] }] },
  record_requirement_cases: { document: DOC, cases: [{ requirement: 'REQ-PAY-003', case: 'taken_back', state: 'answered', criteria: ['003.2'] }, { requirement: 'REQ-PAY-003', case: 'no_right', state: 'not_needed', reason: 'Everybody may do it.' }] },
  propose_demands: { list: DOC, section: DOC, demands: [{ place: 1, kind: 'must' }, { quote: 'The system must list orders.', number: '1.1', kind: 'must' }] },
  propose_goal_links: { links: [{ goal: 3, document: DOC, place: '4', reason: 'Without it no clinic can order.' }] },
  propose_demand_links: { list: DOC, links: [{ demand: DOC, document: DOC, place: '1.2', reason: 'It lists the orders.' }] },
  suggest_quality_targets: {
    document: DOC,
    system: 'web_shop',
    called: 'shop',
    targets: [{ question: 'answer-time', answers: { people: '500', action: 'search', share: '95', requests: 'searches', time: '800' }, measuredBy: 'nightly load test' }],
    notRelevant: [{ question: 'languages', reason: 'Everyone who uses it reads German.' }],
    note: 'Your answers to the questions about speed',
  },
  suggest_measured_targets: {
    document: DOC,
    called: 'the new system',
    targets: [{ measurement: 'PAYRUN01: end', margin: 30, what: 'the pay run', measuredBy: 'the scheduler’s report' }],
    note: 'Your answer about the pay run',
  },
  suggest_from_copy: {
    document: DOC,
    copy: '01900000-0000-7000-8000-000000000002',
    variant: 'DE',
    suggest: [{ id: 'a1b2c3d', names: ['Days to return'] }, { id: 'e4f5a6b' }],
  },
  propose_open_point: {
    title: 'Which refund limit holds?',
    sides: [{ fileId: DOC, section: 'Refunds', quote: 'Refunds over €50 need an approval.' }, { documentId: '01900000-0000-7000-8000-000000000002', quote: 'Refunds over €100 need an approval.', date: '2026-03-01' }],
    note: 'Requirement 1 needs one limit.',
    concerns: [{ spec: 'sign-in' }, { documentId: DOC, place: '1.2' }],
  },
  propose_test_links: { links: [{ case: 'TC-12', document: DOC, rule: 'REQ-PAY-003', reason: 'Step 2 pays the limit and one more.' }] },
  propose_test_data: { name: 'Rule 4117', plan: { day: '2026-12-28', tables: [], rules: [] }, set: DOC },
  propose_drawing: { kind: 'clickable', title: 'The basket', document: DOC, requirement: '1', html: '<h1 data-criterion="1.2">The basket</h1>' },
  read_drawing: { drawing: DOC, version: 2 },
  propose_summary: { spec: 'sign-in', statements: [{ part: 'what', text: 'People sign in with one account.', sources: [`doc:${DOC}#overview`, 'SHOP-12'] }] },
  propose_terms: {
    terms: [{ term: 'customer', meaning: 'A person or company that buys from us.', allowed: ['buyer'], avoid: ['client'], exceptions: ['HTTP client'], codeName: 'Customer', language: 'en' }, { term: 'Vertrag', meaning: 'Was wir mit einem Kunden vereinbaren.' }],
  },
  propose_test_cases: {
    spec: 'sign-in',
    cases: [{ title: 'Locks after five wrong passwords', preconditions: 'An active account `user@acme.test`', steps: [{ action: 'Sign in five times with a wrong password', expected: 'The fifth answer says the account is locked' }], criteria: ['2.1', '2.3'] }],
    summary: 'Cases for the lockout criteria',
  },
  ask_questions: { questions: [{ question: 'Which database?', options: ['PostgreSQL', 'SQLite'], recommended: 0, other: true }, { question: 'Anything else? 🙂' }] },
  read_code_file_as_rules: { organisation: 'acme', project: 'NEX', repository: 'acme/shop', path: 'src/main/resources/割引.dmn', commit: '6113728f27ae82c7b1a177c8d03f9e96e0adf246', cursor: '240' },
  open_repository: { repository: 'acme/billing' },
  search_code_all: { query: 'applyVat' },
  open_code_release: { release: 'Release 5', query: 'session timeout' },
  compare_code_releases: { from: 'Release 4', to: 'Release 5', repository: 'acme/shop', area: 'src/billing', paths: ['src/billing/tax.ts'] },
  read_what_waits: { organisation: 'acme', project: 'NEX', kind: 'approval', skip: [`approval:${DOC}`, `comment:${DOC}`] },
  report_security_finding: { project: 'NEX', title: 'Anyone can change a price', description: 'The handler does not check the role.\n\nAdd the check of the delete route.', kind: 'access_check', severity: 'high', evidence: [{ repository: 'acme/shop', path: 'src/prices.ts', startLine: 40, endLine: 52, place: 'updatePrice' }, { path: 'src/routes.ts' }] },
  get_workflow_state: { organisation: 'acme', project: 'NEX', workflow: 'get_started' },
  set_workflow_state: { project: 'NEX', workflow: 'get_started', state: { step: 'requirements', product: 'new', scope: 'one', features: [{ name: 'Checkout 🛒', step: 'requirements', spec: 'checkout' }], note: 'Ask about refunds next.' } },
  file_bug: { execution: DOC, title: 'Checkout total is wrong', description: '## What went wrong\n\nThe total ignores the coupon.\n\n1. Add a coupon\n2. Open checkout' },
  read_program: {},
  record_screen: { name: 'New invoice', address: 'https://invoices.test/new', fields: [{ name: 'Amount', kind: 'number', maxLength: 6 }], buttons: [{ name: 'Save', leadsTo: 'Invoice saved' }], messages: [{ text: 'Enter an amount.', when: 'Save without an amount' }] },
  record_try: { screen: 'New invoice', field: 'Amount', value: '', taken: false, answer: 'Enter an amount.' },
  note_program: { kind: 'question', text: 'Who may cancel an invoice?' },
  read_package: { paths: ['agent-package.yaml', 'workflows/Rückzahlung.yaml'] },
  read_package_format: { parts: ['workflows', 'expressions'] },
  read_business_map: { entries: ['object/invoice', 'action/pay_invoice'] },
  read_documents: { document: 'Rückzahlung 2026.pdf', part: 2 },
  read_test_report: {},
  read_ready_connections: { find: 'send a mail' },
  propose_systems: { needs: [{ sentence: 'tell the customer by mail', fits: ['todoist/make-task', 'action/send-mail'] }] },
  propose_package_change: { summary: 'Pays money back up to 200 euros.\nMore needs a person.', found: { entries: ['rule/refund-limit', 'object/invoice'], owner: 'role:finance-head', valid_from: '2026-03-01' }, files: [{ path: 'rules/refund.yaml', content: 'id: refund\n' }], deleted: ['rules/old.yaml'] },
  record_test_result: { execution: DOC, result: 'fail', comment: '**Expected:** the total drops by 10 %\n**Actual:** it stays the same 🙁', evidence: ['recording.webm', 'final-screenshot.png'] },
  create_work_item: { project: 'NEX', spec: 'sign-in', title: 'Rotate the signing key 🔑', purpose: 'The key is old.', acceptance: ['The old key is revoked'], outOfScope: 'The database password.', type: 'chore', priority: 'high', labels: ['security'], parent: ITEM, dependsOn: ['NEX-3'] },
  update_work_item: { item: ITEM, title: 'Rotate the signing key', acceptance: ['Revoked', 'Verified'], labels: [], addDependencies: ['NEX-4'], removeDependencies: ['NEX-3'], expectedVersion: 3 },
  create_knowledge_note: { project: 'NEX', name: 'Deploy runbook', markdown: '# Deploy\n\n## Before\n\nFreeze merges.' },
  suggest_knowledge_change: { file: DOC, kind: 'replace', quote: { exact: 'within 15 minutes' }, text: 'within 5 minutes', note: 'The policy changed' },
  create_feedback_theme: { project: 'NEX', title: 'Dark mode 🌙', description: 'People read at night.', items: ['FB-1', 'FB-2'] },
  get_feedback_item: { project: 'NEX', item: 'FB-12' },
  get_feedback_theme: { organisation: 'acme', project: 'NEX', theme: 'THM-3' },
  write_programme_week: { markdown: 'The bank has 3 open points.', requestId: 'week-52-page' },
  note_for_next_run: { changes: [{ part: 'decided', text: 'Adam, 12 December: the rounding is not a problem.' }, { note: 3, text: 'The export takes 4 s.' }, { note: 4 }], requestId: 'notes-of-run-7' },
  read_run_page: { page: 'Returns and refunds', cursor: '50000' },
  note_only_on_paper: { promises: [{ says: 'A refund is paid within 30 days.', fileId: '0b9ad7f5-9d57-4d3f-8c38-0d6f4f4f2c11', section: 'Refunds', quote: 'We pay a refund within 30 days.' }], requestId: 'promises-of-area-7' },
  read_learning_places: { from: 26 },
  note_learning_patterns: { patterns: [{ saw: 'People asked to add what happens when a step fails.', skill: 'write-requirements', places: [1, 4, 9] }, { pattern: 1, places: [30] }], requestId: 'patterns-of-run-7' },
  propose_improvement: { kind: 'change_skill', skill: 'write-requirements', saw: 'People asked to add what happens when a step fails.', places: [1, 4, 9, 30], edits: [{ find: '- Ask once.', put: '- Ask once.\n- Say what happens when a step fails.' }], requestId: 'proposal-of-run-7' },
  triage_feedback: { project: 'NEX', item: 'FB-12', theme: 'THM-3', quote: 'the spinner keeps going 🌀', coveredBy: 'NEX-7', reason: 'It asks what THM-3 asks.' },
  update_feedback_theme: { project: 'NEX', theme: 'THM-3', brief: '## What people say\n\nPaying is slow.', priority: 'high', reason: 'Five people say so.' },
  merge_feedback_themes: { project: 'NEX', themes: ['THM-4'], into: 'THM-1', reason: 'Both ask for a faster checkout.' },
}

describe('SPECS_MCP_TOOLS', () => {
  test("a hundred and thirty-six tools (NXT-1's one, WIS-3's one, WHL-3's one, DPH-6's one, SOU-1's one, PGE-7's one, CWK-8's two, KNW-5's two, CNX-12's two, OLD-8's one, SHL-3's one, DFT-2's one, LNK-1's one, LRN-4's three, LRN-3's one, DOC-7's two, the one that asks other systems, SCP-3's one, STU-3's six, SCP-14's one, SCP-10's one, IMP-9's one, DBR-7's one, SCP-6's one, DBR-10's four, DBR-2's one, RPO-10's two, RPL-8's one, IMP-8's two, RPL-9's one, SCP-12's two, JSY-3's two, DSI-5's one, CIX-8's one, IMP-1's one, HND-01's ten, SPC-14's one, SAG-02's two, KB-2's one, SAG-05's two, KB-1's one, AGT-2's two, TST-1's two, BRN-2's one, SYNC-1.1's two, SYNC-3's two, AGT-2.2's five, TST-2's one, GRN-2's one, AGT-4.2's one, AGT-3.1's two, GRN-1.1's two, TST-5's one, AGT-6's one, BRN-1.1's one, TST-4's one, AGT-8's two, CAG-1's five, KB-4's one, WI-2's one, UX-1's one, DSI-1's one, FB-3's five, UX-3's one, IMP-10's one, DSI-4's two, SCP-5's two, SCP-1's four, SCP-9's one, RPL-1's three, RPL-5's one, RPL-6's one, RPL-7's one, SGN-4.2's two, REG-1's two, JSY-1's one, RPO-5.1's one, RPO-5.2's one and TRC-8's one), snake_case, each read or write, with a title and a description", () => { 
    expect(SPECS_MCP_TOOL_NAMES).toEqual([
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
      'list_knowledge_folders',
      'view_knowledge_image',
      'read_wireframe',
      'read_frames',
      'read_config_tables',
      'read_connected_system',
      'read_chat_attachment',
      'list_skills',
      'read_skill',
      'list_terms',
      'list_quality_questions',
      'list_measurements',
      'list_topics',
      'read_parity_folder',
      'list_parity',
      'list_live_features',
      'list_tracker_items',
      'read_tracker_item',
      'read_ticket_file',
      'list_repository_templates',
      'read_demand_section',
      'get_spec_impact',
      'read_programme_state',
      'list_open_points',
      'list_change_requests',
      'list_demands',
      'read_shared_chats',
      'search_web',
      'read_web_page',
      'list_feedback_themes',
      'get_feedback_item',
      'get_feedback_theme',
      'list_document_comments',
      'list_test_cases',
      'get_test_case',
      'get_code_coverage',
      'get_code_index_status',
      'read_code_file_as_rules',
      'open_repository',
      'search_code_all',
      'open_code_release',
      'compare_code_releases',
      'get_push_changes',
      'list_linked_documents',
      'get_document_changes',
      'list_backlinks',
      'get_connections',
      'read_repository_wiki',
      'start_next_work_item',
      'look_what_follows',
      'update_work_item_status',
      'link_pull_request',
      'add_comment',
      'suggest_spec_change',
      'comment_on_document',
      'report_difference',
      'propose_document',
      'propose_structure',
      'propose_work_items',
      'propose_rename',
      'propose_move',
      'propose_delete',
      'propose_work_item_changes',
      'propose_wireframe',
      'propose_contract',
      'propose_test_cases',
      'propose_test_links',
      'propose_test_data',
      'propose_drawing',
      'propose_summary',
      'suggest_quality_targets',
      'suggest_from_copy',
      'suggest_measured_targets',
      'record_topics',
      'record_requirement_cases',
      'propose_demands',
      'propose_demand_links',
      'propose_parity',
      'propose_difference_reasons',
      'propose_cutover',
      'propose_closing',
      'check_platform_upgrade',
      'propose_merge',
      'propose_question_sets',
      'propose_goal_links',
      'propose_open_point',
      'propose_terms',
      'ask_questions',
      'read_drawing',
      'read_what_waits',
      'report_security_finding',
      'get_workflow_state',
      'set_workflow_state',
      'file_bug',
      'record_test_result',
      'read_program',
      'record_screen',
      'record_try',
      'note_program',
      'read_package',
      'read_package_format',
      'read_business_map',
      'read_documents',
      'read_test_report',
      'read_ready_connections',
      'propose_systems',
      'propose_package_change',
      'submit_feedback',
      'create_work_item',
      'update_work_item',
      'create_knowledge_note',
      'suggest_knowledge_change',
      'create_feedback_theme',
      'write_programme_week',
      'note_for_next_run',
      'note_only_on_paper',
      'read_run_page',
      'read_learning_places',
      'note_learning_patterns',
      'propose_improvement',
      'triage_feedback',
      'update_feedback_theme',
      'merge_feedback_themes',
    ])
    expect(SPECS_MCP_TOOL_NAMES.length).toBe(136)
    for (const name of SPECS_MCP_TOOL_NAMES) {
      const def = SPECS_MCP_TOOLS[name]
      expect(name).toMatch(/^[a-z][a-z_]*[a-z]$/)
      expect(def.title.length).toBeGreaterThan(0)
      expect(def.description.length).toBeGreaterThan(20)
      expect(def.description.length).toBeLessThanOrEqual(500)
      expect(['read', 'write']).toContain(def.access)
    }
    expect([...SPECS_MCP_READ_TOOLS, ...SPECS_MCP_WRITE_TOOLS].sort()).toEqual([...SPECS_MCP_TOOL_NAMES].sort())
    expect(isSpecsMcpToolName('whoami')).toBe(true)
    expect(isSpecsMcpToolName('toString')).toBe(false)
  })

  test('every input and output is a strict object: an unknown key is refused', () => {
    for (const name of SPECS_MCP_TOOL_NAMES) {
      const def = SPECS_MCP_TOOLS[name]
      expect({ name, valid: def.input.safeParse(VALID[name]).success }).toEqual({ name, valid: true })
      expect({ name, extra: def.input.safeParse({ ...VALID[name], unexpected: true }).success }).toEqual({ name, extra: false })
      expect(def.input).toBeInstanceOf(z.ZodObject)
      expect(def.output).toBeInstanceOf(z.ZodObject)
      // JSON Schema for tools/list: objects that refuse additional properties
      const schema = z.toJSONSchema(def.input, { io: 'input' }) as { type: string; additionalProperties?: unknown }
      expect({ name, type: schema.type, additional: schema.additionalProperties }).toEqual({ name, type: 'object', additional: false })
      expect(JSON.stringify(schema)).not.toContain('\\p{')
      const output = def.output as unknown as z.ZodObject
      expect(output.safeParse({ unexpected: true }).success).toBe(false)
    }
  })

  test('LRN-3: a change of an automation\'s notes adds (part and text), changes (note and text) or removes (note alone), one line of at most 500 characters, 1 to 20 at once', () => {
    const ok = (...changes: unknown[]) => SPECS_MCP_TOOLS.note_for_next_run.input.safeParse({ changes }).success
    expect([ok({ part: 'open', text: 'x' }), ok({ note: 1, text: 'x' }), ok({ note: 1 })]).toEqual([true, true, true])
    for (const bad of [{}, { part: 'open' }, { text: 'x' }, { note: 1, part: 'open', text: 'x' }, { note: 1, part: 'open' }, { note: 0 }, { note: 1.5 }, { part: 'other', text: 'x' }, { part: 'open', text: '   ' }, { part: 'open', text: 'x'.repeat(501) }, { part: 'open', text: 'a\u202eb' }, { note: 1, by: 'me' }]) {
      expect([bad, ok(bad)]).toEqual([bad, false])
    }
    expect([ok(), ok(...Array.from({ length: 20 }, () => ({ note: 1 }))), ok(...Array.from({ length: 21 }, () => ({ note: 1 })))]).toEqual([false, true, false])
  })

  test('write tools take an optional requestId of 8 to 64 letters, digits, _ or -; read tools take none', () => {
    for (const name of SPECS_MCP_WRITE_TOOLS) {
      const input = SPECS_MCP_TOOLS[name].input
      expect(input.safeParse({ ...VALID[name], requestId: 'a1_b2-c3' }).success).toBe(true)
      expect(input.safeParse({ ...VALID[name], requestId: 'short' }).success).toBe(false)
      expect(input.safeParse({ ...VALID[name], requestId: 'x'.repeat(65) }).success).toBe(false)
      expect(input.safeParse({ ...VALID[name], requestId: 'has space!' }).success).toBe(false)
    }
    for (const name of SPECS_MCP_READ_TOOLS) expect(SPECS_MCP_TOOLS[name].input.safeParse({ ...VALID[name], requestId: 'abcdefgh' }).success).toBe(false)
  })

  test('the input limits: quote.exact at most 2000, prefix and suffix 64, text 20000, note 2000, url 500 and https only', () => {
    const suggest = SPECS_MCP_TOOLS.suggest_spec_change.input
    const base = VALID.suggest_spec_change!
    expect(suggest.safeParse({ ...base, quote: { exact: 'x'.repeat(2000) } }).success).toBe(true)
    expect(suggest.safeParse({ ...base, quote: { exact: 'x'.repeat(2001) } }).success).toBe(false)
    expect(suggest.safeParse({ ...base, quote: { exact: 'a', prefix: 'p'.repeat(65) } }).success).toBe(false)
    expect(suggest.safeParse({ ...base, text: 't'.repeat(20_001) }).success).toBe(false)
    expect(suggest.safeParse({ ...base, note: 'n'.repeat(2001) }).success).toBe(false)
    expect(suggest.safeParse({ ...base, note: undefined }).success).toBe(false)
    const link = SPECS_MCP_TOOLS.link_pull_request.input
    expect(link.safeParse({ item: ITEM, url: 'javascript:alert(1)' }).success).toBe(false)
    expect(link.safeParse({ item: ITEM, url: 'http://github.com/acme/app/pull/1' }).success).toBe(false)
    expect(link.safeParse({ item: ITEM, url: `https://github.com/${'a'.repeat(500)}` }).success).toBe(false)
    const status = SPECS_MCP_TOOLS.update_work_item_status.input
    expect(status.safeParse({ item: ITEM, status: 'canceled' }).success).toBe(false)
    expect(status.safeParse({ item: ITEM, status: 'in_progress', note: 'bad\u0000note' }).success).toBe(false)
    expect(status.safeParse({ item: ITEM, status: 'in_progress', note: 'two\nlines\tok' }).success).toBe(true)
    const comment = SPECS_MCP_TOOLS.add_comment.input
    expect(comment.safeParse({ item: ITEM, body: 'b'.repeat(SPECS_MCP_LIMITS.commentChars + 1) }).success).toBe(false)
    expect(comment.safeParse({ item: ITEM, body: '' }).success).toBe(false)
  })

  test('RUL-1: suggest_spec_change and propose_document take the code their rules rest on', () => {
    const E = { rule: 'REQ-BIL-001', path: './src/refund.ts', lineFrom: 41, lineTo: 43, quote: 'const LIMIT = 14' }
    const suggest = SPECS_MCP_TOOLS.suggest_spec_change.input
    const base = VALID.suggest_spec_change!
    const parsed = suggest.parse({ ...base, evidence: [{ ...E, commit: 'A'.repeat(40), repository: 'octo-org/shop', routine: 'mayRefund', part: 'the limit' }] }) as { evidence: Array<Record<string, unknown>> }
    expect(parsed.evidence[0]).toMatchObject({ path: 'src/refund.ts', commit: 'a'.repeat(40) })
    expect(SPECS_MCP_TOOLS.propose_document.input.safeParse({ ...VALID.propose_document!, evidence: [E] }).success).toBe(true)
    for (const wrong of [{ rule: '' }, { path: '../x' }, { path: undefined }, { lineFrom: 0 }, { lineFrom: undefined }, { quote: '' }, { quote: undefined }, { commit: 'main' }, { routine: 'a\nb' }, { url: 'https://example.test' }])
      expect([wrong, suggest.safeParse({ ...base, evidence: [{ ...E, ...wrong }] }).success]).toEqual([wrong, false])
    expect(suggest.safeParse({ ...base, kind: 'delete', text: undefined, evidence: [E] }).success).toBe(false)
    const many = (count: number, chars: number) => suggest.safeParse({ ...base, evidence: Array.from({ length: count }, () => ({ ...E, quote: 'x'.repeat(chars) })) }).success
    expect([many(SPECS_MCP_LIMITS.evidencePerCall, 10), many(SPECS_MCP_LIMITS.evidencePerCall + 1, 10)]).toEqual([true, false])
    expect([many(25, 8000), many(26, 8000)]).toEqual([true, false])
  })

  test('KB-4: list_done_work_items takes a project and a range of days or times; suggest_spec_change appends with at: end', () => {
    const done = SPECS_MCP_TOOLS.list_done_work_items.input
    expect(done.safeParse({ project: 'NEX', from: '2026-12-01' }).success).toBe(true)
    expect(done.safeParse({ project: 'NEX', from: '2026-12-01T09:30:00Z', to: '2026-12-02T09:30:00.123+01:00' }).success).toBe(true)
    for (const bad of [
      { project: 'NEX' },
      { from: '2026-12-01' },
      { project: 'NEX', from: '' },
      { project: 'NEX', from: 'last week' },
      { project: 'NEX', from: '2026-02-30' },
      { project: 'NEX', from: '2026-12-01T09:30:00' },
      { project: 'NEX', from: '1969-12-31' },
      { project: 'NEX', from: '2026-12-01', to: 'now' },
      { project: 'NEX', from: '2026-12-01', limit: 0 },
      { project: 'NEX', from: '2026-12-01', limit: 101 },
      { project: 'NEX', from: '2026-12-01', limit: 1.5 },
      { project: 'NEX', from: '2026-12-01', cursor: '' },
      { project: 'NEX', from: '2026-12-01', cursor: 'c'.repeat(513) },
      { project: 'NEX', from: `2026-12-01${' '.repeat(40)}` },
    ]) expect({ bad, ok: done.safeParse(bad).success }).toEqual({ bad, ok: false })
    const now = new Date('2026-12-19T12:00:00.000Z')
    expect(doneWorkItemsRange({ from: '2026-12-01' }, now)).toEqual({ from: new Date('2026-12-01T00:00:00.000Z'), to: now })
    // a day as `to` takes the whole day; a time is the moment itself
    expect(doneWorkItemsRange({ from: '2026-12-01', to: '2026-12-01' }, now)).toEqual({ from: new Date('2026-12-01T00:00:00.000Z'), to: new Date('2026-12-02T00:00:00.000Z') })
    expect(doneWorkItemsRange({ from: '2026-12-01T10:00:00+02:00', to: '2026-12-01T09:00:00Z' }, now)).toEqual({ from: new Date('2026-12-01T08:00:00.000Z'), to: new Date('2026-12-01T09:00:00.000Z') })
    expect(doneWorkItemsRange({ from: '2026-12-02', to: '2026-12-01' }, now)).toEqual({ problem: 'to: must come after from' })
    expect(doneWorkItemsRange({ from: '2026-12-01T09:00:00Z', to: '2026-12-01T09:00:00Z' }, now)).toEqual({ problem: 'to: must come after from' })
    expect(doneWorkItemsRange({ from: '2026-12-20' }, now)).toEqual({ problem: 'from: is not in the past' })
    expect(doneWorkItemsRange({ from: 'yesterday' }, now)).toEqual({ problem: expect.stringContaining('from:') })

    const suggest = SPECS_MCP_TOOLS.suggest_spec_change.input
    const end = { document: DOC, kind: 'insert', at: 'end', text: '## 2026-12-19: Use PostgreSQL\n\nDecided by Dana.', note: 'From the meeting' }
    expect(suggest.safeParse(end).success).toBe(true)
    for (const [bad, path] of [
      [{ ...end, quote: { exact: 'old text' } }, []],
      [{ ...end, kind: 'replace' }, ['at']],
      [{ ...end, kind: 'delete' }, ['at']],
      [{ ...end, text: '  \n ' }, ['text']],
      [{ ...end, at: 'start' }, ['at']],
      [{ document: DOC, kind: 'insert', text: 'x', note: 'n' }, []],
    ] as const) {
      const res = suggest.safeParse(bad)
      expect({ bad, ok: res.success }).toEqual({ bad, ok: false })
      expect(res.error?.issues.some((i) => JSON.stringify(i.path) === JSON.stringify(path))).toBe(true)
    }
  })

  test('AGT-2: comment_on_document and list_document_comments limits', () => {
    const c = SPECS_MCP_TOOLS.comment_on_document.input
    const base = VALID.comment_on_document!
    // without a quote the comment is on the whole document
    expect(c.safeParse({ document: DOC, body: 'On the whole document' }).success).toBe(true)
    expect(c.safeParse({ ...base, body: 'b'.repeat(SPECS_MCP_LIMITS.commentChars) }).success).toBe(true)
    expect(c.safeParse({ ...base, body: 'b'.repeat(SPECS_MCP_LIMITS.commentChars + 1) }).success).toBe(false)
    expect(c.safeParse({ ...base, body: '' }).success).toBe(false)
    expect(c.safeParse({ ...base, body: ' \n\t ' }).success).toBe(false)
    expect(c.safeParse({ ...base, body: 'bad\u0000body' }).success).toBe(false)
    expect(c.safeParse({ ...base, body: 'two\nlines\tok' }).success).toBe(true)
    expect(c.safeParse({ ...base, quote: { exact: '' } }).success).toBe(false)
    expect(c.safeParse({ ...base, quote: { exact: 'x'.repeat(2001) } }).success).toBe(false)
    expect(c.safeParse({ ...base, quote: { exact: 'a', suffix: 's'.repeat(65) } }).success).toBe(false)
    expect(c.safeParse({ ...base, quote: { exact: 'a', other: 'x' } }).success).toBe(false)
    expect(c.safeParse({ ...base, document: 'not-an-id' }).success).toBe(false)
    const l = SPECS_MCP_TOOLS.list_document_comments.input
    expect(l.safeParse({ document: DOC }).success).toBe(true)
    for (const status of ['open', 'resolved', 'all']) expect(l.safeParse({ document: DOC, status }).success).toBe(true)
    expect(l.safeParse({ document: DOC, status: 'deleted' }).success).toBe(false)
    expect(l.safeParse({ document: DOC, limit: 0 }).success).toBe(false)
    expect(l.safeParse({ document: DOC, limit: SPECS_MCP_LIMITS.commentThreadsPageMax + 1 }).success).toBe(false)
    expect(l.safeParse({ document: DOC, cursor: '' }).success).toBe(false)
    expect(l.safeParse({ document: DOC, cursor: 'c'.repeat(513) }).success).toBe(false)
  })

  test('RVW-1: a finding of comment_on_document has a kind of the five, a change with its words, and one other place', () => {
    const c = SPECS_MCP_TOOLS.comment_on_document.input
    const base = VALID.comment_on_document!
    const offer = { change: 'replace', text: 'new text', label: 'Use the new text' }
    for (const kind of ['contradicts', 'missing', 'unclear', 'twice', 'differs']) expect(c.safeParse({ ...base, kind, offer }).success).toBe(true)
    for (const kind of ['conflict', 'none', '', null]) expect(c.safeParse({ ...base, kind }).success).toBe(false)
    expect(c.safeParse({ ...base, offer: { change: 'delete', text: '', label: 'Take it out' } }).success).toBe(true)
    for (const wrong of [{ change: 'delete' }, { text: '' }, { text: ' \n' }, { text: 'x'.repeat(4001) }, { label: '' }, { label: 'x'.repeat(41) }, { label: 'two\nlines' }, { change: 'rewrite' }]) {
      expect([wrong, c.safeParse({ ...base, offer: { ...offer, ...wrong } }).success]).toEqual([wrong, false])
    }
    // which of the three places it is follows from what names it
    const places = [
      [{ documentId: DOC, quote: 'the old text', offer }, 'document'],
      [{ documentId: DOC, anchor: '1.2' }, 'document'],
      [{ documentId: DOC }, 'document'],
      [{ fileId: DOC, quote: '30 days, said Ben' }, 'file'],
      [{ path: 'src/returns.ts', line: 12 }, 'code'],
      [{ path: 'src/returns.ts', line: 12, endLine: 14, repository: 'acme/shop' }, 'code'],
    ] as const
    for (const [other, type] of places) {
      expect([other, c.safeParse({ ...base, other }).success]).toEqual([other, true])
      expect(commentPlaceOf(other)).toEqual({ type, ...other } as never)
    }
    const problems = (other: Record<string, unknown>) => c.safeParse({ ...base, other }).error?.issues.map((i) => [i.path.join('.'), i.message]) ?? []
    for (const other of [{}, { quote: 'the old text' }, { documentId: DOC, fileId: DOC }, { documentId: DOC, path: 'a.ts', line: 1 }]) expect(problems(other)).toEqual([['other', 'must name one place: documentId, fileId, ticket or path']])
    expect(problems({ documentId: DOC, offer })).toEqual([['other.quote', 'needs the words it changes']])
    expect(problems({ fileId: DOC })).toEqual([['other.quote', expect.any(String)]])
    expect(problems({ path: 'src/returns.ts' })).toEqual([['other.line', expect.any(String)]])
    for (const other of [{ path: '../secret', line: 1 }, { path: 'a.ts', line: 0 }, { fileId: DOC, quote: 'x', anchor: '1.1' }, { documentId: DOC, line: 3 }, { documentId: 'not-an-id' }, { documentId: DOC, quote: 'x'.repeat(1001) }, { documentId: DOC, type: 'document' }]) {
      expect([other, problems(other).length > 0]).toEqual([other, true])
    }
    const l = SPECS_MCP_TOOLS.list_document_comments.input
    for (const kind of ['twice', 'none']) expect(l.safeParse({ document: DOC, kind }).success).toBe(true)
    expect(l.safeParse({ document: DOC, kind: 'gap' }).success).toBe(false)
  })

  test('list_test_cases and get_test_case: a project, filters, and a case by key (with its project) or id', () => {
    const list = SPECS_MCP_TOOLS.list_test_cases.input
    expect(list.safeParse({ project: 'NEX' }).success).toBe(true)
    expect(list.safeParse({}).success).toBe(false)
    expect(list.safeParse({ project: 'NEX', status: 'done' }).success).toBe(false)
    expect(list.safeParse({ project: 'NEX', criterion: '2.3' }).success).toBe(false)
    expect(list.safeParse({ project: 'NEX', limit: SPECS_MCP_LIMITS.testCasesPageMax + 1 }).success).toBe(false)
    expect(list.safeParse({ project: 'NEX', query: 'x'.repeat(201) }).success).toBe(false)
    expect(list.safeParse({ project: 'NEX', query: 'bad\u0000' }).success).toBe(false)
    const get = SPECS_MCP_TOOLS.get_test_case.input
    expect(get.safeParse({ case: DOC }).success).toBe(true)
    expect(get.safeParse({ case: 'tc-3', project: 'NEX' }).success).toBe(true)
    expect(get.safeParse({ case: 'NEX-3', project: 'NEX' }).success).toBe(false)
    expect(get.safeParse({ case: 'TC-0', project: 'NEX' }).success).toBe(false)
    expect(SPECS_MCP_ERROR_CODES).toContain('feature_disabled')
  })

  test('BRN-2: get_code_coverage takes a project and answers the Code coverage panel\'s numbers', () => {
    const input = SPECS_MCP_TOOLS.get_code_coverage.input
    expect(input.safeParse({ project: DOC }).success).toBe(true)
    expect(input.safeParse({}).success).toBe(false)
    expect(input.safeParse({ project: 'not a key' }).success).toBe(false)
    expect(SPECS_MCP_TOOLS.get_code_coverage.access).toBe('read')
    const output = SPECS_MCP_TOOLS.get_code_coverage.output
    const repository = {
      repositoryId: DOC,
      fullName: 'acme/shop',
      defaultBranch: 'main',
      commitSha: 'a'.repeat(40),
      files: 3,
      covered: 2,
      rootFiles: { files: 1, covered: 0 },
      leftOut: { files: 301, groups: [{ reason: 'unknown_type', label: '.xyz', files: 300 }, { reason: 'project_document', label: null, files: 1 }], asText: [{ label: 'BPMN', files: 2 }], manyUnknown: true },
      newlyLeftOut: { folders: 3, files: 15_000 },
      documents: 1,
      links: 4,
      folders: [
        { path: 'src', depth: 1, files: 2, covered: 2 },
        { path: 'src/a', depth: 2, files: 2, covered: 2 },
      ],
      foldersTruncated: false,
      uncovered: [],
      uncoveredTruncated: false,
      truncated: false,
      partlyIndexed: { files: 2, total: 3, areas: [{ folder: 'src/a', open: false, files: 2, indexed: 2 }] },
      error: null,
    }
    const answer = { project: { id: DOC, key: 'NEX', name: 'Nexgile' }, repositories: [repository], totals: { files: 3, covered: 2, documents: 1 }, paused: false, url: 'https://app.test/o/acme/specs/NEX/design' }
    expect(output.safeParse(answer).success).toBe(true)
    // a repository that could not be read has no counts, and says why
    const unread = { ...repository, commitSha: null, files: null, covered: null, rootFiles: null, leftOut: null, newlyLeftOut: null, documents: null, folders: [], error: 'rate_limited' }
    expect(output.safeParse({ ...answer, repositories: [unread] }).success).toBe(true)
    expect(output.safeParse({ ...answer, repositories: [{ ...repository, error: 'nope' }] }).success).toBe(false)
    // CIX-1: a reason nobody knows, and a row of no files
    for (const group of [{ reason: 'other', label: null, files: 1 }, { reason: 'binary', label: null, files: 0 }]) {
      expect(output.safeParse({ ...answer, repositories: [{ ...repository, leftOut: { files: 1, groups: [group], asText: [], manyUnknown: false } }] }).success).toBe(false)
    }
    // CIX-8: a row of files searched as plain text has a type and at least one file
    for (const row of [{ label: 'BPMN', files: 0 }, { label: 'BPMN', files: 1, path: 'a.bpmn' }]) {
      expect(output.safeParse({ ...answer, repositories: [{ ...repository, leftOut: { files: 0, groups: [], asText: [row], manyUnknown: false } }] }).success).toBe(false)
    }
    expect(output.safeParse({ ...answer, repositories: [{ ...repository, folders: [{ path: 'a/b/c', depth: 3, files: 1, covered: 0 }] }] }).success).toBe(false)
    expect(output.safeParse({ ...answer, repositories: [{ ...repository, uncovered: Array.from({ length: CODE_COVERAGE_LIMITS.uncovered + 1 }, (_, i) => `f${i}`) }] }).success).toBe(false)
    expect(coveredPercent(2, 3)).toBe(66)
    expect(coveredPercent(995, 1000)).toBe(99)
    expect(coveredPercent(0, 0)).toBe(0)
  })

  test('BRN-1.1: get_code_index_status takes a project and answers each repository\'s index state', () => {
    const def = SPECS_MCP_TOOLS.get_code_index_status
    expect(def.access).toBe('read')
    expect(SPECS_MCP_AGENT_ONLY_TOOLS).not.toContain('get_code_index_status')
    expect(def.input.safeParse({ project: 'NEX' }).success).toBe(true)
    expect(def.input.safeParse({}).success).toBe(false)
    expect(def.input.safeParse({ project: 'not a key' }).success).toBe(false)
    const repository = {
      repositoryId: DOC,
      fullName: 'acme/shop',
      provider: 'github',
      removed: false,
      onDemand: false,
      state: 'ready',
      filesIndexed: 1234,
      filesTotal: 9000,
      truncated: true,
      areas: [{ folder: 'src/billing', open: true, files: 40, indexed: 12 }],
      leftOut: { files: 12, groups: [{ reason: 'too_large', label: '.json', files: 12 }], asText: [{ label: 'DMN', files: 1 }] },
      commit: 'c'.repeat(40),
      pendingPushes: 0,
      lastError: null,
      indexedAt: '2026-12-19T10:00:00.000Z',
    }
    const answer = { project: { id: DOC, key: 'NEX', name: 'Nexgile' }, ready: true, paused: false, cached: false, repositories: [repository] }
    expect(def.output.safeParse(answer).success).toBe(true)
    // a project without a repository, a repository not indexed yet, one that failed
    expect(def.output.safeParse({ ...answer, ready: false, repositories: [] }).success).toBe(true)
    const notIndexed = { ...repository, state: 'not_indexed', filesIndexed: 0, commit: null, indexedAt: null }
    expect(def.output.safeParse({ ...answer, ready: false, repositories: [notIndexed] }).success).toBe(true)
    // RPO-5.1: one the agent opens when it needs it
    expect(def.output.safeParse({ ...answer, repositories: [repository, { ...notIndexed, onDemand: true, state: 'on_demand' }] }).success).toBe(true)
    const failed = { ...repository, state: 'error', lastError: { code: 'clone_failed', message: 'The repository could not be cloned.' } }
    expect(def.output.safeParse({ ...answer, ready: false, repositories: [failed] }).success).toBe(true)
    expect(def.output.safeParse({ ...answer, repositories: [{ ...repository, state: 'stale' }] }).success).toBe(false)
    expect(def.output.safeParse({ ...answer, repositories: [{ ...repository, extra: 1 }] }).success).toBe(false)
    const many = Array.from({ length: SPECS_MCP_LIMITS.codeIndexRepositories + 1 }, () => repository)
    expect(def.output.safeParse({ ...answer, repositories: many }).success).toBe(false)
  })

  test('CIX-8: read_code_file_as_rules takes a file of a project, and answers its lines in words with their place in the file', () => {
    const def = SPECS_MCP_TOOLS.read_code_file_as_rules
    expect(def.access).toBe('read')
    expect(SPECS_MCP_AGENT_ONLY_TOOLS).not.toContain('read_code_file_as_rules')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('read_code_file_as_rules')
    const ask = (over: Record<string, unknown>) => def.input.safeParse({ project: 'NEX', path: 'rules/a.dmn', ...over }).success
    expect(ask({})).toBe(true)
    for (const over of [{ path: undefined }, { path: '' }, { path: 'a\nb' }, { path: 'x'.repeat(1025) }, { project: undefined }, { commit: 'main' }, { commit: 'abc123' }, { cursor: '' }, { cursor: '-1' }, { cursor: '12345678' }, { cursor: 'x' }, { line: 3 }]) expect([over, ask(over)]).toEqual([over, false])
    const line = { text: '| 1 | < 100 | 0 |', lineFrom: 20, lineTo: 30, rule: true }
    const entry = { kind: 'decision', name: 'Discount', id: 'd', lineFrom: 4, lineTo: 155, rules: 12 }
    const answer = { project: { id: DOC, key: 'NEX', name: 'Nexgile' }, repository: { id: DOC, fullName: 'acme/shop' }, commit: 'a'.repeat(40), path: 'rules/a.dmn', language: 'DMN', entries: [entry], entriesTotal: 1, rules: 12, lines: [line], next: null }
    expect(def.output.safeParse(answer).success).toBe(true)
    expect(def.output.safeParse({ ...answer, language: 'Drools', entries: [{ ...entry, kind: 'rule', id: null }], next: '240' }).success).toBe(true)
    for (const over of [{ language: 'COBOL' }, { entries: [{ ...entry, kind: 'table' }] }, { lines: [{ ...line, lineFrom: 0 }] }, { lines: [{ ...line, xml: '<rule/>' }] }, { entries: Array.from({ length: SPECS_MCP_LIMITS.ruleFileEntries + 1 }, () => entry) }]) expect(def.output.safeParse({ ...answer, ...over }).success).toBe(false)
  })

  test("TST-4: record_test_result is the test agent's alone: one execution, a recordable result, the turn's evidence names", () => {
    expect(SPECS_MCP_TEST_ONLY_TOOLS).toEqual(['record_test_result'])
    const def = SPECS_MCP_TOOLS.record_test_result
    expect(def.access).toBe('write')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('record_test_result')
    const input = def.input
    expect(input.safeParse({ execution: DOC, result: 'pass' }).success).toBe(true)
    for (const result of ['pass', 'fail', 'blocked', 'skipped', 'invalid']) expect(input.safeParse({ execution: DOC, result, comment: 'why' }).success).toBe(true)
    // Untested is never the agent's to record, and the execution is an id
    expect(input.safeParse({ execution: DOC, result: 'untested' }).success).toBe(false)
    expect(input.safeParse({ execution: 'TC-12', result: 'pass' }).success).toBe(false)
    expect(input.safeParse({ result: 'pass' }).success).toBe(false)
    // the comment's limit, and multi-line text with other scripts and emoji
    expect(input.safeParse({ execution: DOC, result: 'fail', comment: 'x'.repeat(20_000) }).success).toBe(true)
    expect(input.safeParse({ execution: DOC, result: 'fail', comment: 'x'.repeat(20_001) }).success).toBe(false)
    expect(input.safeParse({ execution: DOC, result: 'blocked', comment: 'Шаг 2: 登录失败 🚫\nsecond line' }).success).toBe(true)
    // evidence: the runner's file names only, at most six
    expect(input.safeParse({ execution: DOC, result: 'pass', evidence: ['recording.webm', 'recording-2.gif', 'final-screenshot.jpg'] }).success).toBe(true)
    for (const name of ['../etc/passwd', 'recording.mp4', 'recording-1.webm', 'recording-10.webm', 'final-screenshot.webp', 'RECORDING.webm', '']) { // gitleaks:allow: file names the evidence check must refuse, not a secret (#839)
      expect({ name, ok: input.safeParse({ execution: DOC, result: 'pass', evidence: [name] }).success }).toEqual({ name, ok: false })
    }
    expect(input.safeParse({ execution: DOC, result: 'pass', evidence: Array.from({ length: 7 }, () => 'recording.webm') }).success).toBe(false)
    const output = def.output
    expect(output.safeParse({ execution: { id: DOC, result: 'fail', recordedSource: 'agent' }, evidence: ['recording.webm'] }).success).toBe(true)
    expect(output.safeParse({ execution: { id: DOC, result: 'fail', recordedSource: 'person' }, evidence: [] }).success).toBe(false)
  })

  test('DBR-10: the four tools of a session through a program without source are its alone, and take one screen, one value, one note', () => {
    expect(SPECS_MCP_PROGRAM_ONLY_TOOLS).toEqual(['read_program', 'record_screen', 'record_try', 'note_program'])
    for (const name of SPECS_MCP_PROGRAM_ONLY_TOOLS) {
      expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain(name)
      expect(SPECS_MCP_TEST_ONLY_TOOLS).not.toContain(name)
    }
    const screen = SPECS_MCP_TOOLS.record_screen.input
    expect(screen.parse({ name: 'Menu' })).toEqual({ name: 'Menu', fields: [], buttons: [], messages: [] })
    expect(screen.safeParse({ name: '' }).success).toBe(false)
    expect(screen.safeParse({ name: 'Menu', messages: [{ text: 'two\nlines' }] }).success).toBe(false)
    expect(screen.safeParse({ name: 'Menu', fields: [{ name: 'Amount', kind: 'money' }] }).success).toBe(false)
    const tried = SPECS_MCP_TOOLS.record_try.input
    // a field that was left empty is a tried value, and its answer may be nothing
    expect(tried.safeParse({ screen: 'Menu', field: 'Name', value: '', taken: true }).success).toBe(true)
    expect(tried.safeParse({ screen: 'Menu', field: 'Name', value: '' }).success).toBe(false)
    expect(SPECS_MCP_TOOLS.note_program.input.safeParse({ kind: 'aside', text: 'x' }).success).toBe(false)
  })

  test("STU-3: the five tools of Studio's assistant are its alone, and they only read: a draft waits for a person", () => {
    expect(SPECS_MCP_STUDIO_ONLY_TOOLS).toEqual(['read_package', 'read_package_format', 'read_business_map', 'read_documents', 'read_test_report', 'read_ready_connections', 'propose_systems', 'propose_package_change'])
    for (const name of SPECS_MCP_STUDIO_ONLY_TOOLS) {
      expect(SPECS_MCP_TOOLS[name].access).toBe('read')
      expect(SPECS_MCP_AGENT_ONLY_TOOLS).toContain(name)
      expect([...SPECS_MCP_CHAT_ONLY_TOOLS, ...SPECS_MCP_TEST_ONLY_TOOLS, ...SPECS_MCP_PROGRAM_ONLY_TOOLS]).not.toContain(name)
    }
    const map = SPECS_MCP_TOOLS.read_business_map.input
    expect(map.safeParse({}).success).toBe(true)
    expect(map.safeParse({ find: 'invoice', entries: ['object/invoice'] }).success).toBe(false)
    expect(map.safeParse({ entries: ['invoice'] }).success).toBe(false)
    expect(SPECS_MCP_TOOLS.read_package_format.input.safeParse({ parts: ['everything'] }).success).toBe(false)
    const propose = SPECS_MCP_TOOLS.propose_package_change.input
    expect(propose.safeParse({ summary: ' ', deleted: ['a.yaml'] }).success).toBe(false)
    expect(propose.safeParse({ summary: 'Take it away', deleted: ['a.yaml'] }).success).toBe(true)
    expect(propose.safeParse({ summary: 'A', files: [{ path: 'a\n.yaml', content: '' }] }).success).toBe(false)
    expect(propose.safeParse({ summary: 'A', files: Array.from({ length: 201 }, (_, n) => ({ path: `${n}.yaml`, content: '' })) }).success).toBe(false)
  })

  test('DFT-2: report_difference takes a question, two places or more with their words, and what the agent thinks', () => {
    const input = SPECS_MCP_TOOLS.report_difference.input
    const one = VALID.report_difference as { project: string; question: string; documents: Array<Record<string, unknown>>; code: Array<Record<string, unknown>>; opinion: Record<string, unknown> }
    const [passage, lines] = [one.documents[0]!, one.code[0]!]
    const ok = (change: Record<string, unknown>) => input.safeParse({ ...one, ...change }).success
    // two documents that contradict each other, without code; a document that says nothing, by the place where it should
    expect(ok({ code: undefined, documents: [passage, { ...passage, place: undefined, value: undefined }] })).toBe(true)
    expect(ok({ documents: [{ document: DOC, place: 'AC-002.2' }] })).toBe(true)
    // one place alone is no difference, and nothing says anything when no document and no code does
    expect(ok({ code: [] })).toBe(false)
    expect(ok({ code: undefined })).toBe(false)
    expect(ok({ documents: [] })).toBe(false)
    expect(ok({ code: undefined, documents: [{ document: DOC, place: 'AC-1' }, { document: DOC, place: 'AC-2' }] })).toBe(false)
    expect(ok({ documents: [{ document: DOC }] })).toBe(false)
    // at most what one difference has
    const { places, questionChars, textChars, codeChars, opinionChars, valueChars } = DIFFERENCE_LIMITS
    expect(ok({ documents: Array.from({ length: places - 1 }, () => passage) })).toBe(true)
    expect(ok({ documents: Array.from({ length: places }, () => passage) })).toBe(false)
    expect(ok({ code: Array.from({ length: places }, () => lines) })).toBe(false)
    expect([ok({ question: 'q'.repeat(questionChars) }), ok({ question: 'q'.repeat(questionChars + 1) }), ok({ question: '  ' }), ok({ question: 'How\nlong?' })]).toEqual([true, false, false, false])
    expect([ok({ documents: [{ ...passage, quote: 'q'.repeat(textChars) }] }), ok({ documents: [{ ...passage, quote: 'q'.repeat(textChars + 1) }] })]).toEqual([true, false])
    expect([ok({ documents: [{ ...passage, quote: 'Two lines\nof it' }] }), ok({ documents: [{ ...passage, quote: 'a\u0000b' }] })]).toEqual([true, false])
    expect([ok({ code: [{ ...lines, extract: 'c'.repeat(codeChars) }] }), ok({ code: [{ ...lines, extract: 'c'.repeat(codeChars + 1) }] })]).toEqual([true, false])
    expect([ok({ documents: [{ ...passage, value: 'v'.repeat(valueChars + 1) }] }), ok({ code: [{ ...lines, value: 'a\nb' }] })]).toEqual([false, false])
    for (const wrong of [{ commit: 'main' }, { commit: 'abc1234' }, { line: 0 }, { line: 1.5 }, { path: '../secret' }, { path: 'src\\a.ts' }, { repository: 'shop' }]) expect([wrong, ok({ code: [{ ...lines, ...wrong }] })]).toEqual([wrong, false])
    // what it thinks, never a decision
    for (const side of ['code', 'text', 'unsure']) expect([side, ok({ opinion: { side, reason: 'Because.' } })]).toEqual([side, true])
    expect([ok({ opinion: undefined }), ok({ opinion: { side: 'code' } }), ok({ opinion: { side: 'code_wrong', reason: 'x' } }), ok({ opinion: { side: 'code', reason: ' ' } }), ok({ opinion: { side: 'code', reason: 'r'.repeat(opinionChars + 1) } })]).toEqual([false, false, false, false, false])
    const answer = { difference: { number: 12, url: 'https://app.test/o/acme/specs/SHOP/differences/12', state: 'open' }, is: 'known' }
    const output = SPECS_MCP_TOOLS.report_difference.output
    expect([output.safeParse(answer).success, output.safeParse({ ...answer, notRead: 1 }).success, output.safeParse({ ...answer, is: 'decided' }).success]).toEqual([true, true, false])
  })

  test('LRN-4: a proposal takes the fields of its kind and no other; a pattern is new (saw) or there already (its number)', () => {
    const ok = (tool: 'propose_improvement' | 'note_learning_patterns', input: unknown) => SPECS_MCP_TOOLS[tool].input.safeParse(input).success
    const base = { saw: 'People asked for the failure of each step.', places: [1, 2, 3] }
    const newSkill = { name: 'failure-cases', title: 'Failure cases', description: 'When a step can fail.', category: 'requirements', text: 'Ask what happens.' }
    const newAutomation = { name: 'News', instructions: 'Tell what is new.', cron: '0 8 * * 1-5' }
    const right = [{ kind: 'change_skill', skill: 'review', edits: [{ find: '', put: 'x' }] }, { kind: 'new_skill', newSkill }, { kind: 'new_automation', newAutomation }, { kind: 'remove_skill', skill: 'review' }, { kind: 'remove_automation', automation: '01a2273d-97a2-7000-9e62-918f72541c90' }]
    for (const change of right) expect([change.kind, ok('propose_improvement', { ...base, ...change })]).toEqual([change.kind, true])
    for (const [i, change] of right.entries()) {
      // the kind of its neighbour: a field too many and one too few
      expect(ok('propose_improvement', { ...base, ...change, kind: right[(i + 1) % right.length]!.kind })).toBe(false)
      expect(ok('propose_improvement', { ...base, kind: change.kind })).toBe(false)
    }
    for (const over of [{ saw: 'Too short' }, { saw: 'x'.repeat(301) }, { saw: 'Two lines of words.\nHere.' }, { saw: 'Turned \u202e around words.' }, { places: [] }, { places: [0] }, { places: [1.5] }, { places: Array.from({ length: 201 }, (_, i) => i + 1) }, { skill: 'Not A Name' }, { edits: [] }, { edits: [{ find: 'x' }] }, { state: 'accepted' }]) {
      expect([over, ok('propose_improvement', { ...base, ...right[0], ...over })]).toEqual([over, false])
    }
    const pattern = (p: unknown) => ok('note_learning_patterns', { patterns: [p] })
    expect([pattern(base), pattern({ pattern: 1, places: [4] }), pattern({ ...base, pattern: 1, skill: 'review' })]).toEqual([true, true, true])
    expect([pattern({ places: [4] }), pattern({ ...base, places: [] }), pattern({ pattern: 11, places: [4] }), ok('note_learning_patterns', { patterns: [] }), ok('note_learning_patterns', { patterns: Array.from({ length: 11 }, () => base) })]).toEqual([false, false, false, false, false])
  })

  test('SOU-1: note_only_on_paper names a file or a ticket for each promise, and takes promises, what the code does after all, or both', () => {
    const ok = (input: unknown) => SPECS_MCP_TOOLS.note_only_on_paper.input.safeParse(input).success
    const promise = { says: 'A refund is paid within 30 days.', quote: 'We pay within 30 days.' }
    const inCode = [{ promise: DOC, where: 'src/refunds/pay.ts:10-14' }]
    expect([ok({ promises: [{ ...promise, fileId: DOC }] }), ok({ promises: [{ ...promise, fileId: DOC, section: 'Refunds' }], inCode }), ok({ promises: [{ ...promise, ticket: 'SHOP-14', comment: 2 }] }), ok({ inCode })]).toEqual([true, true, true, true])
    expect([ok({}), ok({ promises: [] }), ok({ promises: [promise] }), ok({ promises: [{ ...promise, fileId: DOC, ticket: 'SHOP-14' }] }), ok({ promises: [{ ...promise, fileId: DOC, comment: 2 }] })]).toEqual([false, false, false, false, false])
    expect([ok({ promises: [{ ...promise, fileId: DOC, says: 'Two\nlines' }] }), ok({ promises: [{ ...promise, fileId: DOC, quote: '' }] }), ok({ inCode: [{ promise: DOC, where: '' }] }), ok({ promises: Array.from({ length: 21 }, () => ({ ...promise, fileId: DOC })) })]).toEqual([false, false, false, false])
  })

  test("AGT-4.2: read_chat_attachment is a read of the chat's own client, by a file id and a cursor", () => {
    expect(SPECS_MCP_AGENT_ONLY_TOOLS).toEqual(['read_connected_system', 'read_chat_attachment', 'list_skills', 'read_skill', 'read_programme_state', 'open_repository', 'search_code_all', 'open_code_release', 'compare_code_releases', 'report_difference', 'report_security_finding', 'get_workflow_state', 'set_workflow_state', 'file_bug', 'record_test_result', 'read_program', 'record_screen', 'record_try', 'note_program', 'read_package', 'read_package_format', 'read_business_map', 'read_documents', 'read_test_report', 'read_ready_connections', 'propose_systems', 'propose_package_change', 'write_programme_week', 'note_for_next_run', 'note_only_on_paper', 'read_run_page', 'read_learning_places', 'note_learning_patterns', 'propose_improvement', 'triage_feedback', 'update_feedback_theme', 'merge_feedback_themes'])
    expect(SPECS_MCP_TOOLS.read_chat_attachment.access).toBe('read')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('read_chat_attachment')
    const input = SPECS_MCP_TOOLS.read_chat_attachment.input
    expect(input.safeParse({ attachmentId: DOC }).success).toBe(true)
    expect(input.safeParse({ attachmentId: 'not-an-id' }).success).toBe(false)
    expect(input.safeParse({ attachmentId: DOC, cursor: '-1' }).success).toBe(false)
    expect(input.safeParse({ attachmentId: DOC, cursor: '1234567890' }).success).toBe(false)
    const output = SPECS_MCP_TOOLS.read_chat_attachment.output
    const image = { attachmentId: DOC, name: 'screen.png', contentType: 'image/png', sizeBytes: 10, width: 4, height: 3, text: null, total: null, next: null, shown: true, notShown: null }
    expect(output.safeParse(image).success).toBe(true)
    expect(output.safeParse({ ...image, shown: false, notShown: 'too_large' }).success).toBe(true)
    expect(output.safeParse({ ...image, notShown: 'not_ready' }).success).toBe(false)
    expect(output.safeParse({ ...image, contentType: 'text/markdown', width: null, height: null, text: 'x'.repeat(50_000), total: 60_000, next: '50000', shown: false }).success).toBe(true)
    expect(output.safeParse({ ...image, text: 'x'.repeat(50_001) }).success).toBe(false)
    expect(output.safeParse({ ...image, contentType: 'application/x-msdownload' }).success).toBe(false)
  })

  test('LNK-1: get_connections takes one thing of a project and reads; what cannot be asked is refused', () => {
    const { access, input, output } = SPECS_MCP_TOOLS.get_connections
    expect(access).toBe('read')
    expect(input.safeParse({ project: 'NEX', of: 'work_item:NEX-12' }).success).toBe(true)
    for (const wrong of [{ project: 'NEX' }, { of: 'work_item:NEX-12' }, { project: 'NEX', of: '' }, { project: 'NEX', of: 'x'.repeat(601) }, { project: 'NEX', of: 'test:TC-1', depth: 4 }, { project: 'NEX', of: 'test:TC-1', group: 'people' }, { project: 'NEX', of: 'test:TC-1', offset: -1 }]) expect(input.safeParse(wrong).success).toBe(false)
    const hidden = { ref: 'hidden:1', kind: 'knowledge', hidden: true }
    const answer = { project: { id: DOC, key: 'NEX', name: 'Next' }, of: `page:${DOC}`, nodes: [{ ref: `page:${DOC}`, kind: 'page', key: null, title: 'Vision', state: 'open', fact: null, place: {} }, hidden], edges: [{ from: `page:${DOC}`, to: 'hidden:1', meaning: 'refers_to' }], groups: [{ kind: 'knowledge', count: 1, shown: 1, states: {} }], missing: [], closed: [] }
    expect(output.safeParse(answer).success).toBe(true)
    // a thing that may not be opened has nothing but that
    expect(output.safeParse({ ...answer, nodes: [answer.nodes[0], { ...hidden, title: 'Salaries' }] }).success).toBe(false)
  })

  test('SYNC-3: get_document_changes takes a document and an optional version; list_backlinks a document; both read', () => {
    const changes = SPECS_MCP_TOOLS.get_document_changes
    const backlinks = SPECS_MCP_TOOLS.list_backlinks
    expect([changes.access, backlinks.access]).toEqual(['read', 'read'])
    expect(changes.input.safeParse({ document: DOC }).success).toBe(true)
    expect(backlinks.input.safeParse({ document: DOC }).success).toBe(true)
    for (const bad of ['NEX-1', 'design', '', 'x'.repeat(37)]) {
      expect(changes.input.safeParse({ document: bad }).success).toBe(false)
      expect(changes.input.safeParse({ document: DOC, sinceVersion: bad }).success).toBe(false)
      expect(backlinks.input.safeParse({ document: bad }).success).toBe(false)
    }
    expect(changes.input.safeParse({}).success).toBe(false)
    expect(backlinks.input.safeParse({ organisation: 'acme' }).success).toBe(false)
    // a diff of the whole budget passes; a hunk with an empty side (text added at the end) starts on a line
    const doc = { id: DOC, kind: 'system_design', title: 'Billing', spec: null, url: 'https://x.test/o/acme/specs/NEX', revision: 3 }
    const out = {
      document: doc,
      from: { versionId: DOC, kind: 'auto', name: null, revision: 2, createdAt: '2026-12-19T10:00:00.000Z' },
      hunks: [{ from: { startLine: 4, lineCount: 0 }, to: { startLine: 4, lineCount: 1 }, diff: '+'.repeat(SPECS_MCP_LIMITS.documentChangesBytes) }],
      stats: { addedLines: 1, removedLines: 0, changedLines: 0, changedBlocks: 1 },
      complete: true,
    }
    expect(changes.output.safeParse(out).success).toBe(true)
    expect(changes.output.safeParse({ ...out, from: null, hunks: [] }).success).toBe(true)
    expect(changes.output.safeParse({ ...out, hunks: [{ ...out.hunks[0], from: { startLine: 0, lineCount: 0 } }] }).success).toBe(false)
    const { revision: _r, ...plain } = doc
    const dependant = { ...plain, id: '01900000-0000-7000-8000-000000000003', links: [{ href: '../billing.md', lines: { from: 3, to: null } }], mentions: ['BillingService'], dependsOn: [{ component: 'Checkout', on: 'BillingService' }] }
    expect(backlinks.output.safeParse({ document: plain, components: [{ name: 'BillingService', kind: 'component' }], documents: [dependant], truncated: false }).success).toBe(true)
    expect(backlinks.output.safeParse({ document: plain, components: [{ name: 'Billing', kind: 'service' }], documents: [], truncated: false }).success).toBe(false)
  })

  test('SYNC-1.1: get_push_changes takes a repository and two commits; list_linked_documents a project and 1 to 500 paths', () => {
    const push = SPECS_MCP_TOOLS.get_push_changes.input
    const base = VALID.get_push_changes!
    expect(SPECS_MCP_TOOLS.get_push_changes.access).toBe('read')
    expect(SPECS_MCP_TOOLS.list_linked_documents.access).toBe('read')
    expect(push.safeParse({ ...base, repository: DOC }).success).toBe(true)
    expect(push.safeParse({ ...base, repository: 'group/sub/project' }).success).toBe(true)
    // RPO-3.2: Azure DevOps' names
    expect(push.safeParse({ ...base, repository: 'contoso/Fabrikam Fiber/Web & Shop Österreich' }).success).toBe(true)
    for (const repository of ['contoso', 'contoso/', '/contoso/web', 'contoso// web', 'a/ b', 'https://dev.azure.com/contoso', 'a/b\nc', 'a\\b/c']) expect([repository, push.safeParse({ ...base, repository }).success]).toEqual([repository, false])
    expect(push.safeParse({ ...base, before: 'A'.repeat(40) }).success).toBe(true)
    expect(push.safeParse({ ...base, after: 'a'.repeat(64) }).success).toBe(true)
    for (const bad of ['main', 'HEAD~1', 'a'.repeat(39), 'a'.repeat(41), 'g'.repeat(40), '']) expect(push.safeParse({ ...base, before: bad }).success).toBe(false)
    for (const bad of ['app', 'acme/', '/app', 'acme app/x', 'x'.repeat(SPECS_MCP_LIMITS.repositoryRefChars + 1), '']) expect(push.safeParse({ ...base, repository: bad }).success).toBe(false)
    expect(push.safeParse({ repository: 'acme/app', after: base.after }).success).toBe(false)
    const linking = SPECS_MCP_TOOLS.list_linked_documents.input
    expect(linking.safeParse({ project: 'NEX', paths: ['a.ts'] }).success).toBe(true)
    expect(linking.safeParse({ project: 'NEX', paths: ['/src/a.ts', './b.ts', 'docs/日本語 🙂.md'] }).success).toBe(true)
    expect(linking.safeParse({ project: 'NEX', paths: Array.from({ length: SPECS_MCP_LIMITS.linkingPaths }, (_, i) => `f${i}`) }).success).toBe(true)
    expect(linking.safeParse({ project: 'NEX', paths: Array.from({ length: SPECS_MCP_LIMITS.linkingPaths + 1 }, (_, i) => `f${i}`) }).success).toBe(false)
    expect(linking.safeParse({ project: 'NEX', paths: [] }).success).toBe(false)
    expect(linking.safeParse({ paths: ['a.ts'] }).success).toBe(false)
    for (const bad of ['', '../etc/passwd', 'src/../../x', 'a\\b', 'line\nbreak', 'x'.repeat(SPECS_MCP_LIMITS.linkingPathChars + 1)]) {
      expect({ bad, ok: linking.safeParse({ project: 'NEX', paths: [bad] }).success }).toEqual({ bad, ok: false })
    }
    expect(linking.safeParse({ project: 'NEX', paths: ['x'.repeat(SPECS_MCP_LIMITS.linkingPathChars)] }).success).toBe(true)
  })

  test("AGT-3.1: list_skills and read_skill are reads of the chat's own client, by a project and a skill's name or id", () => {
    for (const name of ['list_skills', 'read_skill'] as const) {
      expect(SPECS_MCP_TOOLS[name].access).toBe('read')
      expect(SPECS_MCP_AGENT_ONLY_TOOLS).toContain(name)
      expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain(name)
    }
    const list = SPECS_MCP_TOOLS.list_skills.input
    expect(list.safeParse({ project: 'NEX' }).success).toBe(true)
    expect(list.safeParse({}).success).toBe(false)
    const read = SPECS_MCP_TOOLS.read_skill.input
    expect(read.safeParse({ project: 'NEX', skill: 'review-requirements' }).success).toBe(true)
    expect(read.safeParse({ project: DOC, skill: DOC }).success).toBe(true)
    for (const skill of ['', 'Review Requirements', '../etc', '-x', 'x'.repeat(65), 'review requirements', 'révision']) expect({ skill, ok: read.safeParse({ project: 'NEX', skill }).success }).toEqual({ skill, ok: false })
    expect(read.safeParse({ skill: 'review-requirements' }).success).toBe(false)
    expect(read.safeParse({ project: 'NEX', skill: 'x', cursor: '-1' }).success).toBe(false)
    expect(read.safeParse({ project: 'NEX', skill: 'x', cursor: '1234567890' }).success).toBe(false)
    const facts = { id: DOC, name: 'review-requirements', title: 'Review requirements', description: 'Use it to review a requirements document.', category: 'requirements' }
    const listed = SPECS_MCP_TOOLS.list_skills.output
    expect(listed.safeParse({ project: { id: DOC, key: 'NEX', name: 'Nexgile' }, skills: [facts, { ...facts, description: null }] }).success).toBe(true)
    expect(listed.safeParse({ project: { id: DOC, key: 'NEX', name: 'Nexgile' }, skills: Array.from({ length: SPECS_MCP_LIMITS.skills + 1 }, () => facts) }).success).toBe(false)
    expect(listed.safeParse({ project: { id: DOC, key: 'NEX', name: 'Nexgile' }, skills: [{ ...facts, category: 'other' }] }).success).toBe(false)
    expect(listed.safeParse({ project: { id: DOC, key: 'NEX', name: 'Nexgile' }, skills: [{ ...facts, description: 'x'.repeat(1025) }] }).success).toBe(false)
    const output = SPECS_MCP_TOOLS.read_skill.output
    const page = { ...facts, instructions: 'x'.repeat(100_000), total: 150_000, next: '100000' }
    expect(output.safeParse(page).success).toBe(true)
    expect(output.safeParse({ ...page, instructions: 'x'.repeat(100_001) }).success).toBe(false)
    expect(output.safeParse({ ...page, markdown: '' }).success).toBe(false)
  })

  test('DSI-1: propose_contract takes a drafted file or one of a repository, never both, under a file name of its own', () => {
    const contract = SPECS_MCP_TOOLS.propose_contract.input
    const base = VALID.propose_contract!
    const { text: _text, ...withoutText } = base
    const repository = { path: 'api/openapi.yaml' }
    expect(contract.safeParse(base).success).toBe(true)
    expect(contract.safeParse({ ...withoutText, repository }).success).toBe(true)
    expect(contract.safeParse({ ...withoutText, repository: { ...repository, repository: 'acme/shop', requirements: [{ route: 'GET /orders/{id}', requirements: ['1.1', '2'] }] } }).success).toBe(true)
    expect(contract.safeParse(withoutText).success).toBe(false)
    expect(contract.safeParse({ ...base, repository }).success).toBe(false)
    expect(contract.safeParse({ ...base, text: '' }).success).toBe(false)
    expect(contract.safeParse({ ...base, text: 'x'.repeat(100_000) }).success).toBe(true)
    expect(contract.safeParse({ ...base, text: 'x'.repeat(100_001) }).success).toBe(false)
    expect(contract.safeParse({ ...base, text: 'openapi: 3.1.0\u0000' }).success).toBe(false)
    for (const name of ['', 'orders', 'orders.txt', '../orders.yaml', 'a/b.yaml', 'a\\b.yaml', '.yaml', 'a..b.yaml', `${'x'.repeat(200)}.yaml`, 'two\nlines.yaml']) expect({ name, ok: contract.safeParse({ ...base, name }).success }).toEqual({ name, ok: false })
    for (const name of ['orders.yaml', 'orders.openapi.yml', 'Orders_v2-1.json']) expect({ name, ok: contract.safeParse({ ...base, name }).success }).toEqual({ name, ok: true })
    for (const path of ['', '/etc/passwd.yaml', '../openapi.yaml', 'api/../../x.yaml', 'https://example.test/openapi.yaml', 'api/openapi.txt']) expect({ path, ok: contract.safeParse({ ...withoutText, repository: { path } }).success }).toEqual({ path, ok: false })
    const routes = (requirements: unknown) => contract.safeParse({ ...withoutText, repository: { ...repository, requirements } }).success
    expect(routes([])).toBe(true)
    expect(routes([{ route: 'GET /a', requirements: [] }])).toBe(false)
    expect(routes([{ route: 'GET /a', requirements: ['1'] }, { route: 'GET /a', requirements: ['2'] }])).toBe(false)
    expect(routes(Array.from({ length: 200 }, (_, i) => ({ route: `GET /${i}`, requirements: ['1'] })))).toBe(true)
    expect(routes(Array.from({ length: 201 }, (_, i) => ({ route: `GET /${i}`, requirements: ['1'] })))).toBe(false)
  })

  test('AGT-2.2: the proposal tools are the chat\'s, with their limits and exactly one target', () => {
    // GRN-2's Questions card is the chat's too, and a read: it changes nothing of the project
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).toEqual(['list_topics', 'read_parity_folder', 'read_demand_section', 'list_demands', 'search_web', 'read_web_page', 'propose_document', 'propose_structure', 'propose_work_items', 'propose_rename', 'propose_move', 'propose_delete', 'propose_work_item_changes', 'propose_wireframe', 'propose_contract', 'propose_test_cases', 'propose_test_links', 'propose_test_data', 'propose_drawing', 'propose_summary', 'suggest_quality_targets', 'suggest_from_copy', 'suggest_measured_targets', 'record_topics', 'record_requirement_cases', 'propose_demands', 'propose_demand_links', 'propose_parity', 'propose_difference_reasons', 'propose_cutover', 'propose_closing', 'check_platform_upgrade', 'propose_merge', 'propose_question_sets', 'propose_goal_links', 'propose_open_point', 'propose_terms', 'ask_questions', 'read_drawing', 'read_what_waits'])
    for (const name of SPECS_MCP_CHAT_ONLY_TOOLS) expect(SPECS_MCP_TOOLS[name].access).toBe(['ask_questions', 'read_drawing', 'read_what_waits', 'search_web', 'read_web_page', 'read_demand_section', 'list_demands', 'list_topics', 'read_parity_folder'].includes(name) ? 'read' : 'write')
    expect(SPECS_MCP_LIMITS.proposalMarkdownChars).toBe(20_000)
    expect(SPECS_MCP_LIMITS.proposalSections).toBe(50)
    const doc = SPECS_MCP_TOOLS.propose_document.input
    const base = VALID.propose_document!
    expect(doc.safeParse({ ...base, markdown: 'x'.repeat(20_000) }).success).toBe(true)
    expect(doc.safeParse({ ...base, markdown: 'x'.repeat(20_001) }).success).toBe(false)
    expect(doc.safeParse({ ...base, markdown: '' }).success).toBe(true)
    expect(doc.safeParse({ ...base, markdown: 'tab\tand\nbreaks, 日本語 🙂' }).success).toBe(true)
    expect(doc.safeParse({ ...base, markdown: 'bell\u0007' }).success).toBe(false)
    expect(doc.safeParse({ ...base, title: '' }).success).toBe(false)
    expect(doc.safeParse({ ...base, title: '   ' }).success).toBe(false)
    expect(doc.safeParse({ ...base, title: 'x'.repeat(201) }).success).toBe(false)
    expect(doc.safeParse({ ...base, title: 'two\nlines' }).success).toBe(false)
    expect(doc.safeParse({ ...base, name: 'Billing Service' }).success).toBe(false)
    expect(doc.safeParse({ ...base, name: '-billing' }).success).toBe(false)
    expect(doc.safeParse({ ...base, type: 'bogus' }).success).toBe(false)
    // GRN-1.2: a living feature document is a type of its own
    expect(doc.safeParse({ type: 'feature', title: 'Borrow requests 🔧', markdown: '## Overview\n\nAsk to borrow a tool.', summary: 'Its feature document' }).success).toBe(true)
    // BRN-1.2: a feature document, under the feature it names; another type has no parent
    expect(doc.safeParse({ ...base, type: 'feature', name: 'card-payment', parent: 'checkout' }).success).toBe(true)
    expect(doc.safeParse({ ...base, type: 'feature', name: 'checkout' }).success).toBe(true)
    expect(doc.safeParse({ ...base, type: 'feature', name: 'card-payment', parent: 'Check Out' }).success).toBe(false)
    expect(doc.safeParse({ ...base, type: 'feature', name: 'card-payment', parent: 'x'.repeat(65) }).success).toBe(false)
    expect(doc.safeParse({ type: 'spec', title: 'Sign-in', specType: 'bugfix', markdown: '', summary: 'S' }).success).toBe(true)
    expect(doc.safeParse({ ...base, summary: '' }).success).toBe(false)
    expect(doc.safeParse({ ...base, summary: 'x'.repeat(301) }).success).toBe(false)
    const items = SPECS_MCP_TOOLS.propose_work_items.input
    expect(items.safeParse({ items: [], summary: 'S' }).success).toBe(false)
    expect(items.safeParse({ items: Array.from({ length: 20 }, (_, i) => ({ title: `t${i}` })), summary: 'S' }).success).toBe(true)
    expect(items.safeParse({ items: Array.from({ length: 21 }, (_, i) => ({ title: `t${i}` })), summary: 'S' }).success).toBe(false)
    expect(items.safeParse({ items: [{ title: 'x', purpose: 'p'.repeat(4001) }], summary: 'S' }).success).toBe(false)
    const rename = SPECS_MCP_TOOLS.propose_rename.input
    expect(rename.safeParse({ title: 'New', summary: 'S' }).success).toBe(false)
    expect(rename.safeParse({ spec: 'sign-in', item: ITEM, title: 'New', summary: 'S' }).success).toBe(false)
    expect(rename.safeParse({ document: DOC, title: 'New', summary: 'S' }).success).toBe(true)
    // a comment has no title to rename
    expect(rename.safeParse({ comment: DOC, title: 'New', summary: 'S' }).success).toBe(false)
    const move = SPECS_MCP_TOOLS.propose_move.input
    expect(move.safeParse({ item: ITEM, summary: 'S' }).success).toBe(false)
    expect(move.safeParse({ item: ITEM, parent: 'NEX-1', summary: 'S' }).success).toBe(true)
    expect(move.safeParse({ item: ITEM, parent: 'not a key', summary: 'S' }).success).toBe(false)
    // DOC-2.1: a feature document in the feature tree, before or after a feature there
    expect(move.safeParse({ feature: DOC, parent: null, summary: 'S' }).success).toBe(true)
    expect(move.safeParse({ feature: DOC, parent: DOC, before: DOC, summary: 'S' }).success).toBe(true)
    expect(move.safeParse({ feature: DOC, parent: null, after: DOC, summary: 'S' }).success).toBe(true)
    expect(move.safeParse({ feature: DOC, parent: 'NEX-1', summary: 'S' }).success).toBe(false)
    expect(move.safeParse({ feature: DOC, item: ITEM, parent: null, summary: 'S' }).success).toBe(false)
    expect(move.safeParse({ feature: DOC, parent: null, before: DOC, after: DOC, summary: 'S' }).success).toBe(false)
    expect(move.safeParse({ item: ITEM, parent: null, before: DOC, summary: 'S' }).success).toBe(false)
    expect(move.safeParse({ feature: 'checkout', parent: null, summary: 'S' }).success).toBe(false)
    expect(move.safeParse({ parent: null, summary: 'S' }).success).toBe(false)
    // KB-2: a knowledge file or folder into a knowledge folder (by id), or out of every folder; never before or after
    expect(move.safeParse({ knowledgeFile: DOC, parent: DOC, summary: 'S' }).success).toBe(true)
    expect(move.safeParse({ knowledgeFolder: DOC, parent: null, summary: 'S' }).success).toBe(true)
    expect(move.safeParse({ knowledgeFile: DOC, parent: 'Interviews', summary: 'S' }).success).toBe(false)
    expect(move.safeParse({ knowledgeFile: DOC, knowledgeFolder: DOC, parent: null, summary: 'S' }).success).toBe(false)
    expect(move.safeParse({ knowledgeFile: DOC, item: ITEM, parent: null, summary: 'S' }).success).toBe(false)
    expect(move.safeParse({ knowledgeFolder: DOC, parent: null, before: DOC, summary: 'S' }).success).toBe(false)
    expect(move.safeParse({ knowledgeFile: 'notes.md', parent: null, summary: 'S' }).success).toBe(false)
    const del = SPECS_MCP_TOOLS.propose_delete.input
    expect(del.safeParse({ summary: 'S' }).success).toBe(false)
    expect(del.safeParse({ spec: 'sign-in', comment: DOC, summary: 'S' }).success).toBe(false)
    for (const one of [{ spec: 'sign-in' }, { document: DOC }, { item: ITEM }, { comment: DOC }]) expect(del.safeParse({ ...one, summary: 'S' }).success).toBe(true)
    expect(SPECS_MCP_TOOLS.propose_delete.output.safeParse({ proposal: { id: 'p30', kind: 'delete' } }).success).toBe(true)
  })

  test('TST-2: propose_test_cases takes 1 to 20 cases with their steps and criterion ids; TST-1\'s limits are the tool\'s to say', () => {
    const input = SPECS_MCP_TOOLS.propose_test_cases.input
    const base = VALID.propose_test_cases as { spec: string; cases: Array<Record<string, unknown>>; summary: string }
    const one = base.cases[0]!
    expect(SPECS_MCP_LIMITS.proposalTestCases).toBe(20)
    expect(SPECS_MCP_LIMITS.proposalTestCasesChars).toBe(60_000)
    expect(input.safeParse({ ...base, cases: [] }).success).toBe(false)
    expect(input.safeParse({ ...base, cases: Array.from({ length: 20 }, () => one) }).success).toBe(true)
    expect(input.safeParse({ ...base, cases: Array.from({ length: 21 }, () => one) }).success).toBe(false)
    // without a spec (pasted cases) and without criteria
    const { spec: _spec, ...noSpec } = base
    expect(input.safeParse({ ...noSpec, cases: [{ title: 'Pasted', steps: [{ action: 'a', expected: 'b' }] }] }).success).toBe(true)
    // criterion ids (a reference with the spec's slug, `sign-in:2.3`, is one too: the tool takes the slug off); never repeated
    for (const criteria of [['2 3'], [''], ['.2'], ['2.3', '2.3'], ['x'.repeat(33)]]) expect({ criteria, ok: input.safeParse({ ...base, cases: [{ ...one, criteria }] }).success }).toEqual({ criteria, ok: false })
    for (const criteria of [['2.3'], ['A1', '1.2.3', 'R-2_b'], ['sign-in:2.3'], []]) expect({ criteria, ok: input.safeParse({ ...base, cases: [{ ...one, criteria }] }).success }).toEqual({ criteria, ok: true })
    // no status: the agent never chooses Active
    expect(input.safeParse({ ...base, cases: [{ ...one, status: 'active' }] }).success).toBe(false)
    // an empty title or no step passes the schema: the tool answers invalid_input naming the field with TST-1's rule
    expect(input.safeParse({ ...base, cases: [{ ...one, title: '', steps: [] }] }).success).toBe(true)
    expect(input.safeParse({ ...base, cases: [{ ...one, steps: Array.from({ length: 101 }, () => ({ action: 'a', expected: 'b' })) }] }).success).toBe(false)
    expect(input.safeParse({ ...base, summary: '' }).success).toBe(false)
    expect(SPECS_MCP_TOOLS.propose_test_cases.output.safeParse({ proposal: { id: 'p1', kind: 'test_cases' } }).success).toBe(true)
  })

  test('WI-2: propose_work_item_changes takes 1 to 100 changes, each of one item with a one-line reason', () => {
    const input = SPECS_MCP_TOOLS.propose_work_item_changes.input
    const base = VALID.propose_work_item_changes as { changes: Array<Record<string, unknown>>; summary: string }
    const one = base.changes[0]!
    expect(SPECS_MCP_LIMITS.proposalItemChanges).toBe(100)
    expect(SPECS_MCP_LIMITS.proposalItemChangeReasonChars).toBe(300)
    expect(SPECS_MCP_TOOLS.propose_work_item_changes.access).toBe('write')
    expect(input.safeParse({ ...base, changes: [] }).success).toBe(false)
    expect(input.safeParse({ ...base, changes: Array.from({ length: 100 }, () => one) }).success).toBe(true)
    expect(input.safeParse({ ...base, changes: Array.from({ length: 101 }, () => one) }).success).toBe(false)
    // the reason: one line, 1 to 300 characters
    for (const reason of ['', '   ', 'x'.repeat(301), 'two\nlines', 'bell\u0007']) expect({ reason, ok: input.safeParse({ ...base, changes: [{ ...one, reason }] }).success }).toEqual({ reason, ok: false })
    expect(input.safeParse({ ...base, changes: [{ ...one, reason: 'x'.repeat(300) }] }).success).toBe(true)
    const { reason: _reason, ...noReason } = one
    expect(input.safeParse({ ...base, changes: [noReason] }).success).toBe(false)
    // the item: a key in capitals or an id; the phase: a name or id of one line, or null
    expect(input.safeParse({ ...base, changes: [{ ...one, item: 'nex 2' }] }).success).toBe(false)
    expect(input.safeParse({ ...base, changes: [{ ...one, item: DOC }] }).success).toBe(true)
    for (const phase of ['', '   ', 'x'.repeat(101), 'a\nb']) expect({ phase, ok: input.safeParse({ ...base, changes: [{ ...one, phase }] }).success }).toEqual({ phase, ok: false })
    expect(input.safeParse({ ...base, changes: [{ ...one, phase: DOC }] }).success).toBe(true)
    expect(input.safeParse({ ...base, changes: [{ ...one, duplicateOf: 'nex 5' }] }).success).toBe(false)
    // phase and cancel together, or neither, pass the schema: the tool answers invalid_input naming the change
    expect(input.safeParse({ ...base, changes: [{ item: ITEM, reason: 'r' }] }).success).toBe(true)
    expect(input.safeParse({ ...base, changes: [{ ...one, cancel: true }] }).success).toBe(true)
    // strict: no status, title or other field of the item
    expect(input.safeParse({ ...base, changes: [{ ...one, status: 'done' }] }).success).toBe(false)
    expect(input.safeParse({ ...base, summary: '' }).success).toBe(false)
    expect(SPECS_MCP_TOOLS.propose_work_item_changes.output.safeParse({ proposal: { id: 'p1', kind: 'work_item_changes' } }).success).toBe(true)
  })

  test('RPL-1.2: propose_parity takes partners with the rules that lead to them, or none, and no decision', () => {
    for (const name of ['read_parity_folder', 'propose_parity'] as const) expect(SPECS_MCP_CHAT_ONLY_TOOLS).toContain(name)
    const feature = { item: DOC, with: [DOC], note: 'Both take a code.', rules: [{ old: 'REQ-VOU-001', new: ['REQ-GIF-001'], result: 'same' }] }
    const takes = (features: unknown) => SPECS_MCP_TOOLS.propose_parity.input.safeParse({ features }).success
    expect(takes([feature])).toBe(true)
    expect(takes([{ ...feature, with: [], rules: [] }])).toBe(true)
    expect(takes([])).toBe(false)
    expect(takes([{ ...feature, note: '' }])).toBe(false)
    expect(takes([{ ...feature, note: 'x'.repeat(501) }])).toBe(false)
    expect(takes([{ ...feature, rules: [{ old: 'REQ-VOU-001', new: [], result: 'same' }] }])).toBe(false)
    expect(takes([{ ...feature, rules: [{ old: 'REQ-VOU-001', new: ['REQ-GIF-001'], result: 'only_old' }] }])).toBe(false)
    expect(takes([{ ...feature, with: Array.from({ length: SPECS_MCP_LIMITS.parityPartners + 1 }, () => DOC) }])).toBe(false)
    expect(takes(Array.from({ length: SPECS_MCP_LIMITS.parityProposals + 1 }, () => feature))).toBe(false)
    // what becomes of a feature is a person's to say
    expect(takes([{ ...feature, state: 'kept' }])).toBe(false)
  })

  test('SCP-1: propose_demands takes a place or exact words for each demand, or none for a section that asks for nothing', () => {
    for (const name of ['read_demand_section', 'propose_demands'] as const) expect(SPECS_MCP_CHAT_ONLY_TOOLS).toContain(name)
    const takes = (demands: unknown) => SPECS_MCP_TOOLS.propose_demands.input.safeParse({ list: DOC, section: DOC, demands }).success
    expect(takes([])).toBe(true)
    expect(takes([{ place: 3, kind: 'should' }])).toBe(true)
    expect(takes([{ quote: 'x'.repeat(DEMAND_LIMITS.textChars), kind: 'information' }])).toBe(true)
    expect(takes([{ quote: 'x'.repeat(DEMAND_LIMITS.textChars + 1), kind: 'must' }])).toBe(false)
    expect(takes([{ kind: 'must' }])).toBe(false)
    expect(takes([{ place: 1, quote: 'both', kind: 'must' }])).toBe(false)
    expect(takes([{ place: 1, number: '1.1', kind: 'must' }])).toBe(false)
    expect(takes([{ place: 0, kind: 'must' }])).toBe(false)
    expect(takes([{ place: 1 }])).toBe(false)
    expect(takes(Array.from({ length: SPECS_MCP_LIMITS.proposedDemands + 1 }, () => ({ place: 1, kind: 'must' })))).toBe(false)
    // what a demand is met by is a person's to say
    expect(takes([{ place: 1, kind: 'must', state: 'met' }])).toBe(false)
  })

  test('SCP-1: propose_demand_links names a document, a place and a reason for each demand, and never a state', () => {
    const LINK = { demand: DOC, document: DOC, place: 'Payment rules', reason: 'It pays the refund.' }
    const takes = (links: unknown) => SPECS_MCP_TOOLS.propose_demand_links.input.safeParse({ list: DOC, links }).success
    expect(takes([LINK])).toBe(true)
    expect(takes([])).toBe(false)
    for (const bad of [{ place: '' }, { place: 'two\nlines' }, { reason: '' }, { reason: 'x'.repeat(DEMAND_LIMITS.linkReasonChars + 1) }, { document: 'orders' }, { state: 'met' }]) expect(takes([{ ...LINK, ...bad }])).toBe(false)
    expect(takes(Array.from({ length: SPECS_MCP_LIMITS.proposedDemandLinks + 1 }, () => LINK))).toBe(false)
  })

  test('SCP-12: record_topics takes a state for each topic, with at most 3 proofs, and no topic of its own making', () => {
    for (const name of ['list_topics', 'record_topics'] as const) expect(SPECS_MCP_CHAT_ONLY_TOOLS).toContain(name)
    const takes = (topics: unknown, systems?: unknown) => SPECS_MCP_TOOLS.record_topics.input.safeParse({ topics, ...(systems === undefined ? {} : { systems }) }).success
    const proof = { document: DOC, quote: 'x' }
    expect(takes([{ topic: 'undo', state: 'missing' }], ['web_shop', 'api'])).toBe(true)
    expect(takes([{ topic: DOC, state: 'covered', proofs: [proof, proof, proof] }])).toBe(true)
    for (const topics of [[], [{ topic: 'undo', state: 'open' }], [{ topic: 'Undo it', state: 'missing' }], [{ topic: 'undo', state: 'covered', proofs: Array(4).fill(proof) }], [{ topic: 'undo', state: 'missing', note: 'x'.repeat(501) }], [{ topic: 'undo', state: 'missing', name: 'Mine' }], Array(41).fill({ topic: 'undo', state: 'missing' })])
      expect(takes(topics)).toBe(false)
    for (const systems of [[], ['spaceship']]) expect(takes([{ topic: 'undo', state: 'missing' }], systems)).toBe(false)
  })

  test('DPH-6: record_requirement_cases takes a case of a requirement with what answers it, and nothing of its own making', () => {
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).toContain('record_requirement_cases')
    const one = { requirement: 'REQ-PAY-003', case: 'taken_back', state: 'answered', criteria: ['003.2'] }
    const takes = (cases: unknown) => SPECS_MCP_TOOLS.record_requirement_cases.input.safeParse({ document: DOC, cases }).success
    expect(takes([one])).toBe(true)
    expect(takes([{ requirement: 'Pay again', case: DOC, state: 'question', reason: 'Who is told? 🧾' }, { requirement: 'Pay again', case: 'limits', state: 'missing' }])).toBe(true)
    expect(takes(Array.from({ length: SPECS_MCP_LIMITS.recordedCases }, () => one))).toBe(true)
    for (const cases of [[], Array.from({ length: SPECS_MCP_LIMITS.recordedCases + 1 }, () => one), [{ ...one, state: 'unchecked' }], [{ ...one, state: 'open' }], [{ ...one, criteria: [] }], [{ ...one, criteria: ['  '] }], [{ ...one, case: '' }], [{ ...one, requirement: ' ' }], [{ ...one, reason: 'two\nlines' }], [{ ...one, reason: 'x'.repeat(501) }], [{ ...one, by: 'person' }]])
      expect(takes(cases)).toBe(false)
  })

  test('SCP-5: suggest_quality_targets takes answers or reasons, each for a question; list_quality_questions reads for every client', () => {
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).toContain('suggest_quality_targets')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('list_quality_questions')
    const input = SPECS_MCP_TOOLS.suggest_quality_targets.input
    const base = { document: DOC, system: 'web_shop', note: 'Your answers' }
    const target = { question: 'answer-time', answers: { time: '800' } }
    const takes = (over: Record<string, unknown>) => input.safeParse({ ...base, ...over }).success
    expect(takes({ targets: [target] })).toBe(true)
    expect(takes({ notRelevant: [{ question: 'languages', reason: 'All read German.' }] })).toBe(true)
    expect(takes({})).toBe(false)
    expect(takes({ targets: [], notRelevant: [] })).toBe(false)
    expect(takes({ targets: Array.from({ length: SPECS_MCP_LIMITS.qualityTargets + 1 }, () => target) })).toBe(false)
    expect(takes({ targets: [{ ...target, answers: { time: 'a\nb' } }] })).toBe(false)
    expect(takes({ targets: [{ ...target, answers: { 'Not an id': '1' } }] })).toBe(false)
    expect(takes({ targets: [target], system: 'spaceship' })).toBe(false)
    expect(takes({ notRelevant: [{ question: 'languages', reason: ' ' }] })).toBe(false)
    // the criterion's sentence is the catalogue's, not the agent's to write
    expect(takes({ targets: [{ ...target, text: 'THE shop SHALL be fast' }] })).toBe(false)
  })

  test('IMP-8: suggest_measured_targets takes names and margins, never a value; list_measurements reads for every client', () => {
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).toContain('suggest_measured_targets')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('list_measurements')
    const target = { measurement: 'Nightly run: end', margin: 30 }
    const takes = (targets: unknown[], over: Record<string, unknown> = {}) => SPECS_MCP_TOOLS.suggest_measured_targets.input.safeParse({ document: DOC, note: 'Your margins', targets, ...over }).success
    expect(takes([target])).toBe(true)
    expect(takes([{ ...target, margin: 0 }, { ...target, measurement: 'Search', margin: -12.5 }])).toBe(true)
    for (const wrong of [[], [{ measurement: 'Nightly run: end' }], [{ ...target, margin: '30' }], [{ ...target, margin: 1001 }], [{ ...target, value: '05:25' }], [{ ...target, text: 'WHEN the run' }], [{ ...target, what: 'a\nb' }], Array(21).fill(target)]) expect(takes(wrong)).toBe(false)
    expect(takes([target], { note: '' })).toBe(false)
  })

  test('DSI-4: propose_terms takes 1 to 30 terms, each with a word and a meaning; list_terms reads for every client', () => {
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).toContain('propose_terms')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('list_terms')
    expect(SPECS_MCP_AGENT_ONLY_TOOLS).not.toContain('list_terms')
    const input = SPECS_MCP_TOOLS.propose_terms.input
    const term = { term: 'customer', meaning: 'Who buys from us.' }
    const takes = (terms: unknown) => input.safeParse({ terms }).success
    expect(takes([term])).toBe(true)
    expect(takes(Array.from({ length: SPECS_MCP_LIMITS.proposedTerms }, (_, i) => ({ ...term, term: `word ${i}` })))).toBe(true)
    expect(takes([])).toBe(false)
    expect(takes(Array.from({ length: SPECS_MCP_LIMITS.proposedTerms + 1 }, (_, i) => ({ ...term, term: `word ${i}` })))).toBe(false)
    expect(takes([{ term: 'customer' }])).toBe(false)
    expect(takes([{ ...term, meaning: ' ' }])).toBe(false)
    expect(takes([{ ...term, term: '…' }])).toBe(false)
    expect(takes([{ ...term, avoid: ['client\nserver'] }])).toBe(false)
    expect(takes([{ ...term, language: 'it' }])).toBe(false)
    // the state is not the agent's to say
    expect(takes([{ ...term, state: 'agreed' }])).toBe(false)
    expect(SPECS_MCP_TOOLS.list_terms.input.safeParse({ project: 'NEX', query: '' }).success).toBe(false)
  })

  test('REG-1: propose_open_point takes two to six sides, each of one file or one document, and nothing that decides', () => {
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).toContain('propose_open_point')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('list_open_points')
    const base = VALID.propose_open_point as { sides: unknown[] }
    const takes = (over: Record<string, unknown>) => SPECS_MCP_TOOLS.propose_open_point.input.safeParse({ ...base, ...over }).success
    const [side] = base.sides
    expect(takes({})).toBe(true)
    expect(takes({ note: undefined, concerns: undefined })).toBe(true)
    expect(takes({ sides: Array.from({ length: 6 }, () => side) })).toBe(true)
    expect(takes({ sides: [side] })).toBe(false)
    expect(takes({ sides: Array.from({ length: 7 }, () => side) })).toBe(false)
    expect(takes({ sides: [side, { quote: 'No source.' }] })).toBe(false)
    expect(takes({ sides: [side, { fileId: DOC, documentId: DOC, quote: 'Two sources.' }] })).toBe(false)
    expect(takes({ sides: [side, { fileId: DOC, quote: 'A day', date: '2026-02-30' }] })).toBe(false)
    expect(takes({ title: ' ' })).toBe(false)
    expect(takes({ title: 'x'.repeat(301) })).toBe(false)
    expect(takes({ concerns: [{ spec: 'sign-in', documentId: DOC }] })).toBe(false)
    expect(takes({ concerns: [{ spec: 'sign-in', place: '1.2' }] })).toBe(false)
    // who settles it, until when, and what holds are a person's to say
    for (const own of [{ ownerId: DOC }, { dueOn: '2026-12-31' }, { state: 'open' }, { decision: '€50' }, { evenIfThere: true }]) expect(takes(own)).toBe(false)
  })

  test('DBR-7: a side can be lines of a test, named in one text; only of a rule that looks wrong', () => {
    expect(testLinesOf('src/pay.test.ts:12-14')).toEqual({ path: 'src/pay.test.ts', lineFrom: 12, lineTo: 14 })
    expect(testLinesOf('acme/api//src/pay.test.ts:12')).toEqual({ repository: 'acme/api', path: 'src/pay.test.ts', lineFrom: 12, lineTo: 12 })
    expect(testLinesOf('group/sub/api//tests/Pay Test.java:1-20')).toEqual({ repository: 'group/sub/api', path: 'tests/Pay Test.java', lineFrom: 1, lineTo: 20 })
    for (const bad of ['', 'src/pay.test.ts', 'src/pay.test.ts:0', 'src/pay.test.ts:a', ':3', '../secret.test.ts:1', 'https://a.test/x.ts:3', 'src\\pay.test.ts:3', 'src/pay.test.ts:3\nsrc/b.ts:4', 'src/pay.test.ts:123456789']) expect([bad, testLinesOf(bad)]).toEqual([bad, null])
    const RULE = { documentId: DOC, rule: 'REQ-BIL-014' }
    const takes = (over: Record<string, unknown>, side: Record<string, unknown> = {}) =>
      SPECS_MCP_TOOLS.propose_open_point.input.safeParse({ kind: 'behaviour', title: 'How many?', rule: RULE, sides: [{ test: 'src/pay.test.ts:12-14', quote: 'expect(pay(12)).toBe(true)', ...side }], ...over }).success
    expect(takes({})).toBe(true)
    expect(takes({}, { test: 'src/pay.test.ts' })).toBe(false)
    expect(takes({}, { fileId: DOC })).toBe(false)
    expect(takes({}, { quote: undefined })).toBe(false)
    expect(takes({ kind: 'contradiction', rule: undefined, sides: [1, 2].map((n) => ({ test: `src/pay.test.ts:${n}`, quote: 'expect' })) })).toBe(false)
  })

  test('RPO-5.1: open_repository takes a name or an id and one line only; its answer says open, on its way or why it failed', () => {
    const def = SPECS_MCP_TOOLS.open_repository
    expect(def.access).toBe('read')
    const takes = (repository: unknown) => def.input.safeParse({ repository }).success
    for (const ok of ['acme/billing', 'billing', DOC, 'group/sub/repo']) expect({ ok, takes: takes(ok) }).toEqual({ ok, takes: true })
    for (const bad of ['', 'x'.repeat(600), 7, null]) expect({ bad, takes: takes(bad) }).toEqual({ bad, takes: false })
    const open = { repository: { id: DOC, fullName: 'acme/billing' }, state: 'open', folder: 'acme/billing', commit: 'c'.repeat(40), files: 420, step: null, percent: null, closed: null, error: null }
    expect(def.output.safeParse(open).success).toBe(true)
    expect(def.output.safeParse({ ...open, state: 'opening', folder: null, commit: null, files: null, step: 'cloning', percent: 45 }).success).toBe(true)
    expect(def.output.safeParse({ ...open, state: 'failed', folder: null, commit: null, files: null, error: { code: 'low_disk', message: 'Less than 2 GB of disk space is free, so nothing more is opened.' } }).success).toBe(true)
    expect(def.output.safeParse({ ...open, state: 'failed', error: { code: 'at /data', message: 'x' } }).success).toBe(false)
    expect(def.output.safeParse({ ...open, path: '/data/workspace' }).success).toBe(false)
  })

  test('RPO-5.2: search_code_all takes words of one line and at most 20 repositories; a hit has its place, whether its repository is open, and text only when there is some', () => {
    const def = SPECS_MCP_TOOLS.search_code_all
    expect(def.access).toBe('read')
    const takes = (input: unknown) => def.input.safeParse(input).success
    for (const ok of [{ query: 'late invoice' }, { query: 'x'.repeat(300) }, { query: '東京 🎉', repositories: ['acme/billing', DOC] }]) expect({ ok, takes: takes(ok) }).toEqual({ ok, takes: true })
    for (const bad of [{}, { query: '' }, { query: 'a\nb' }, { query: 'x'.repeat(301) }, { query: 'x', repositories: [] }, { query: 'x', repositories: Array(21).fill('a/b') }, { query: 'x', project: 'NEX' }]) expect({ bad, takes: takes(bad) }).toEqual({ bad, takes: false })
    const hit = { repository: 'acme/billing', path: 'src/tax.ts', line: 12, startLine: 10, endLine: 40, symbols: ['applyVat'], matched: 2, open: false, commit: 'c'.repeat(40), indexedAt: '2026-12-20T00:00:00.000Z', text: null }
    const answer = { words: 2, repositories: { asked: 12, searched: 11 }, complete: false, hits: [hit], notSearched: [{ repository: 'acme/old', state: 'reading', reason: 'nobody opened it yet' }] }
    expect(def.output.safeParse(answer).success).toBe(true)
    expect(def.output.safeParse({ ...answer, hits: Array(31).fill(hit) }).success).toBe(false)
    expect(def.output.safeParse({ ...answer, hits: [{ ...hit, line: 0 }] }).success).toBe(false)
    expect(def.output.safeParse({ ...answer, hits: [{ ...hit, folder: '/data/workspace' }] }).success).toBe(false)
  })

  test('RPO-10: open_code_release takes a release by its name and words to look for; what it answers names the commit, and never where the runner keeps it', () => {
    const def = SPECS_MCP_TOOLS.open_code_release
    expect(def.access).toBe('read')
    const takes = (input: unknown) => def.input.safeParse(input).success
    for (const ok of [{ release: '5' }, { release: 'Veröffentlichung 5 🎉', repository: 'acme/shop' }, { release: DOC, query: 'x'.repeat(300) }]) expect({ ok, takes: takes(ok) }).toEqual({ ok, takes: true })
    for (const bad of [{}, { release: '' }, { release: 'x'.repeat(101) }, { release: 'a\nb' }, { release: '5', query: '' }, { release: '5', query: 'x'.repeat(301) }, { release: '5', ref: 'v5' }]) expect({ bad, takes: takes(bad) }).toEqual({ bad, takes: false })
    const open = { release: { id: DOC, name: 'Release 5' }, repository: { id: DOC, fullName: 'acme/shop' }, ref: { type: 'tag', name: 'v5' }, name: 'acme/shop@v5', state: 'open', folder: '.releases/acme/shop@v5', commit: 'c'.repeat(40), error: null, files: 3, closed: null, hits: null }
    expect(def.output.safeParse(open).success).toBe(true)
    expect(def.output.safeParse({ ...open, state: 'failed', folder: null, commit: null, error: { code: 'release_not_found', message: 'x' } }).success).toBe(true)
    expect(def.output.safeParse({ ...open, state: 'failed', error: { code: 'at /data', message: 'x' } }).success).toBe(false)
    expect(def.output.safeParse({ ...open, path: '/data/workspace' }).success).toBe(false)
  })

  test('RPO-10: compare_code_releases takes two releases, or one and the default branch, a folder and at most ten files', () => {
    const def = SPECS_MCP_TOOLS.compare_code_releases
    expect(def.access).toBe('read')
    const takes = (input: unknown) => def.input.safeParse(input).success
    for (const ok of [{ from: '4' }, { from: '4', to: '5', area: 'src', paths: Array(10).fill('a.ts') }]) expect({ ok, takes: takes(ok) }).toEqual({ ok, takes: true })
    for (const bad of [{}, { to: '5' }, { from: '4', to: '' }, { from: '4', area: '' }, { from: '4', paths: [] }, { from: '4', paths: Array(11).fill('a.ts') }, { from: '4', paths: ['a\nb'] }]) expect({ bad, takes: takes(bad) }).toEqual({ bad, takes: false })
  })

  test('SCP-9: list_repository_templates reads for every client, takes a template by id or path and any one-line name, and no tool creates a repository', () => {
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('list_repository_templates')
    expect(SPECS_MCP_AGENT_ONLY_TOOLS).not.toContain('list_repository_templates')
    const def = SPECS_MCP_TOOLS.list_repository_templates
    expect(def.access).toBe('read')
    const takes = (over: Record<string, unknown>) => def.input.safeParse({ project: 'NEX', ...over }).success
    expect(takes({})).toBe(true)
    expect(takes({ template: DOC })).toBe(true)
    // a name that does not fit is answered with why, not refused
    expect(takes({ name: 'Shop API' })).toBe(true)
    for (const over of [{ template: 'service-template' }, { template: '../x' }, { name: '' }, { name: 'a\nb' }, { name: 'x'.repeat(101) }]) expect({ over, takes: takes(over) }).toEqual({ over, takes: false })
    expect(Object.keys(SPECS_MCP_TOOLS).filter((name) => /repositor/.test(name))).toEqual(['list_repository_templates', 'open_repository', 'read_repository_wiki'])
  })

  test('WIS-3: read_repository_wiki reads for every client, takes a repository by id or path, and no tool changes a wiki', () => {
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('read_repository_wiki')
    expect(SPECS_MCP_AGENT_ONLY_TOOLS).not.toContain('read_repository_wiki')
    const def = SPECS_MCP_TOOLS.read_repository_wiki
    expect(def.access).toBe('read')
    const takes = (input: Record<string, unknown>) => def.input.safeParse(input).success
    for (const ok of [{}, { repository: DOC }, { repository: 'group/sub/shop' }, { page: 'zahlung-für-händler' }, { query: '返金' }, { repository: 'acme/shop', page: 'data' }]) expect({ ok, takes: takes(ok) }).toEqual({ ok, takes: true })
    for (const bad of [{ repository: 'shop' }, { repository: '../../x' }, { page: '' }, { page: 'x'.repeat(121) }, { query: ' ' }, { query: 'x'.repeat(201) }, { text: 'new' }]) expect({ bad, takes: takes(bad) }).toEqual({ bad, takes: false })
    expect(Object.keys(SPECS_MCP_TOOLS).filter((name) => /wiki/.test(name))).toEqual(['read_repository_wiki'])
  })

  test('RPL-1: list_parity reads for every client, takes a plan by id or name, and no tool decides', () => {
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('list_parity')
    expect(SPECS_MCP_AGENT_ONLY_TOOLS).not.toContain('list_parity')
    const def = SPECS_MCP_TOOLS.list_parity
    expect(def.access).toBe('read')
    const takes = (over: Record<string, unknown>) => def.input.safeParse({ project: 'NEX', ...over }).success
    for (const over of [{}, { plan: DOC }, { feature: DOC, show: 'look_again' }, { level: 'rule', show: 'not_proved' }]) expect({ over, takes: takes(over) }).toEqual({ over, takes: true })
    for (const over of [{ plan: '' }, { plan: 'a\nb' }, { feature: 'Orders' }, { show: 'done' }, { level: 'spec' }, { query: 'x'.repeat(201) }, { decision: 'kept' }]) expect({ over, takes: takes(over) }).toEqual({ over, takes: false })
    expect(Object.keys(SPECS_MCP_TOOLS).filter((name) => /parity/.test(name))).toEqual(['read_parity_folder', 'list_parity', 'propose_parity'])
  })

  test('JSY-1, JSY-3: list_tracker_items and read_tracker_item read for every client; nothing writes to a tracker', () => {
    expect([...SPECS_MCP_CHAT_ONLY_TOOLS, ...SPECS_MCP_AGENT_ONLY_TOOLS]).not.toContain('list_tracker_items')
    const def = SPECS_MCP_TOOLS.list_tracker_items
    expect(def.access).toBe('read')
    const takes = (over: Record<string, unknown>) => def.input.safeParse({ project: 'NEX', ...over }).success
    for (const over of [{}, { group: '(none)' }, { group: ' Kasse ' }, { ticket: 'SHOP-12' }, { show: 'done', group: 'SHOP-1' }]) expect({ over, takes: takes(over) }).toEqual({ over, takes: true })
    for (const over of [{ tracker: '' }, { group: 'a\nb' }, { groupBy: 'sprint' }, { show: 'left_out' }, { ticket: 'x'.repeat(256) }, { status: 'done' }]) expect({ over, takes: takes(over) }).toEqual({ over, takes: false })
    expect(Object.keys(SPECS_MCP_TOOLS).filter((name) => /tracker|jira/.test(name))).toEqual(['list_tracker_items', 'read_tracker_item'])
  })

  test('JSY-3: a ticket is read by its key, a page of comments at a time; a file of it by the number Jira gives it, once per requestId', () => {
    expect([...SPECS_MCP_CHAT_ONLY_TOOLS, ...SPECS_MCP_AGENT_ONLY_TOOLS]).not.toContain('read_tracker_item')
    expect([...SPECS_MCP_CHAT_ONLY_TOOLS, ...SPECS_MCP_AGENT_ONLY_TOOLS]).not.toContain('read_ticket_file')
    expect(SPECS_MCP_TOOLS.read_tracker_item.access).toBe('read')
    expect(SPECS_MCP_TOOLS.read_ticket_file.access).toBe('write')
    const reads = (over: Record<string, unknown>) => SPECS_MCP_TOOLS.read_tracker_item.input.safeParse({ project: 'NEX', ticket: 'SHOP-14', ...over }).success
    for (const over of [{}, { cursor: '51' }, { tracker: 'SHOP' }, { ticket: ' SHOP-14 ' }]) expect({ over, takes: reads(over) }).toEqual({ over, takes: true })
    for (const over of [{ ticket: '' }, { ticket: undefined }, { ticket: 'SHOP-14\nSHOP-15' }, { ticket: 'x'.repeat(256) }, { cursor: 'x' }, { cursor: '' }, { cursor: '1234567890' }, { comment: 14 }]) expect({ over, takes: reads(over) }).toEqual({ over, takes: false })
    const brings = (over: Record<string, unknown>) => SPECS_MCP_TOOLS.read_ticket_file.input.safeParse({ ...VALID.read_ticket_file, ...over }).success
    expect(brings({})).toBe(true)
    // neither an address nor a name: the file is one the copy lists
    for (const over of [{ file: 'https://jira.example/secure/attachment/1/a.docx' }, { file: '../1' }, { file: '' }, { file: undefined }, { requestId: 'x' }, { url: 'https://jira.example' }]) expect({ over, takes: brings(over) }).toEqual({ over, takes: false })
  })

  test('JSY-3: a source is a file, an open point or a ticket, never two of them, and a comment only of a ticket', () => {
    const takes = (source: Record<string, unknown>) => SPECS_MCP_TOOLS.propose_document.input.safeParse({ ...VALID.propose_document, sources: [{ anchor: '1.2', quote: 'Refunds over €50 need an approval.', ...source }] }).success
    for (const ok of [{ fileId: DOC }, { ticket: 'SHOP-14' }, { ticket: 'SHOP-14', comment: 14 }]) expect({ ok, takes: takes(ok) }).toEqual({ ok, takes: true })
    for (const bad of [{}, { comment: 14 }, { fileId: DOC, ticket: 'SHOP-14' }, { fileId: DOC, comment: 14 }, { ticket: 'SHOP-14', comment: 0 }, { ticket: 'SHOP-14', comment: 1.5 }, { ticket: '' }]) expect({ bad, takes: takes(bad) }).toEqual({ bad, takes: false })
    const side = (over: Record<string, unknown>) => SPECS_MCP_TOOLS.propose_open_point.input.safeParse({ ...VALID.propose_open_point, sides: [{ ticket: 'SHOP-14', quote: 'Refunds over €50 need an approval.' }, { quote: 'Refunds over €100 need an approval.', ...over }] }).success
    for (const ok of [{ ticket: 'SHOP-14', comment: 14 }, { fileId: DOC }]) expect({ ok, takes: side(ok) }).toEqual({ ok, takes: true })
    for (const bad of [{ comment: 14 }, { fileId: DOC, ticket: 'SHOP-14' }, { documentId: DOC, comment: 2 }]) expect({ bad, takes: side(bad) }).toEqual({ bad, takes: false })
  })

  test('DPH-4: the other place of a flag of a new page may name the heading above its words, as a source does; nothing else is taken', () => {
    const flag = { at: 'Rules', kind: 'contradicts', says: 'The email says 14 days.', question: 'How long is it?', quote: 'for 7 days', answers: [{ title: '7 days', change: 'keep' }, { title: '14 days', change: 'replace', text: 'for 14 days' }] }
    const read = (other: Record<string, unknown>) => SPECS_MCP_TOOLS.propose_document.input.safeParse({ ...VALID.propose_document, flags: [{ ...flag, other }] })
    const words = { fileId: DOC, quote: 'It is lent for 14 days.' }
    expect(read({ ...words, section: 'Lending' }).data).toEqual(read(words).data!)
    expect(read(words).data!.flags![0]!.other).toEqual(words)
    for (const bad of [{ ...words, heading: 'Lending' }, { section: 'Lending' }, { ...words, documentId: DOC, section: 'Lending' }]) expect({ bad, taken: read(bad).success }).toEqual({ bad, taken: false })
  })

  test('DPH-4: an answer that adds words needs no words to follow; one that changes some still does', () => {
    const flag = { at: 'AC-LND-001.2', kind: 'missing', says: 'Nobody says it.', question: 'Who may lend it on?' }
    const read = (answers: unknown[]) => SPECS_MCP_TOOLS.propose_document.input.safeParse({ ...VALID.propose_document, flags: [{ ...flag, answers }] })
    const nobody = { title: 'Nobody', change: 'keep' }
    const adds = { title: 'Its neighbours', change: 'insert', text: 'WHEN a neighbour asks THEN THE product SHALL lend it on.' }
    expect(read([nobody, adds]).data!.flags![0]!.answers).toEqual([nobody, adds] as never)
    for (const bad of [{ ...adds, change: 'replace' }, { title: 'Nobody', change: 'delete' }]) expect(JSON.stringify(read([nobody, bad]).error?.issues)).toContain('changes words: name them in quote')
    // a comment on a page that exists quotes its words, whatever its answers do
    const comment = SPECS_MCP_TOOLS.comment_on_document.input.safeParse({ ...VALID.comment_on_document, quote: undefined, kind: 'missing', question: flag.question, answers: [nobody, adds] })
    expect(JSON.stringify(comment.error?.issues)).toContain('changes words: name them in quote')
  })

  test('DPH-4: answers that only say what is decided stand as words in the flag, and the page is taken', () => {
    const flag = { at: 'AC-LND-001.2', kind: 'missing', says: 'Nobody says when', question: 'When is it told?', recommended: 1 }
    const read = (over: Record<string, unknown>) => SPECS_MCP_TOOLS.propose_document.input.safeParse({ ...VALID.propose_document, flags: [{ ...flag, ...over }] })
    const [only] = read({ answers: [{ title: 'At once, by email.' }, { title: 'Decided later', con: 'It stays open' }] }).data!.flags!
    expect(only).toEqual({ at: flag.at, kind: 'missing', says: 'Nobody says when. Possible answers: At once, by email; Decided later.', question: flag.question } as never)
    // one that a button can do beside one that it cannot: a choice of one is none
    const [mixed] = read({ says: 'Nobody says when.', answers: [{ title: 'Never', change: 'keep' }, { title: 'At once' }] }).data!.flags!
    expect(mixed).toMatchObject({ says: 'Nobody says when. Possible answers: Never; At once.' })
    expect(mixed).not.toHaveProperty('answers')
    // what the flag says has an end
    const [long] = read({ says: 'x'.repeat(490), answers: [{ title: 'At once' }, { title: 'Later' }] }).data!.flags!
    expect([long!.says.length, long!.says.endsWith('\u2026')]).toEqual([500, true])
    // a new text without a word on what becomes of it, and an answer for the other page, are not understood
    for (const bad of [{ title: 'At once', text: 'at once' }, { title: 'At once', side: 'there' }]) expect(JSON.stringify(read({ answers: [{ title: 'Never', change: 'keep' }, bad] }).error?.issues)).toContain('expected one of')
    // a contradiction is one that a person decides with a press
    expect(read({ kind: 'unclear', answers: [{ title: 'At once' }] }).success).toBe(false)
  })

  test('DPH-4: a rule that is called read may have its words in sources; one that nothing says is still refused', () => {
    const read = (states: unknown[], sources: unknown[] = [{ anchor: 'AC-LND-001.2', fileId: DOC, quote: 'Fourteen days.' }]) => SPECS_MCP_TOOLS.propose_document.input.safeParse({ ...VALID.propose_document, type: 'feature', sources, states })
    for (const rule of ['AC-LND-001.2', 'ac-lnd-001.2', 'REQ-LND-001']) expect({ rule, taken: read([{ rule, state: 'read' }]).success }).toEqual({ rule, taken: true })
    for (const rule of ['AC-LND-001.1', 'AC-LND-001.20', 'REQ-LND-0010', 'REQ-LND-002']) expect({ rule, said: JSON.stringify(read([{ rule, state: 'read' }]).error?.issues) }).toEqual({ rule, said: expect.stringContaining(`no evidence in this call is for ${rule}`) })
  })

  test('JSY-1.2: a proposed work item may say the status it starts in, but none that ends it', () => {
    const takes = (item: Record<string, unknown>) => SPECS_MCP_TOOLS.propose_work_items.input.safeParse({ items: [{ title: 'Pay by card', ...item }], summary: 's' }).success
    for (const status of ['backlog', 'ready', 'in_progress', 'in_review']) expect([status, takes({ status })]).toEqual([status, true])
    expect(takes({ status: 'blocked', blockedReason: 'Waits for the bank' })).toBe(true)
    for (const item of [{ status: 'done' }, { status: 'canceled' }, { status: 'open' }, { blockedReason: '' }, { blockedReason: 'x'.repeat(301) }, { blockedReason: 'a\nb' }]) expect({ item, takes: takes(item) }).toEqual({ item, takes: false })
  })

  test('UX-1: propose_wireframe takes a page of at most 1 MB, a one-line label of at most 200 characters, and where it goes or which wireframe it changes', () => {
    const def = SPECS_MCP_TOOLS.propose_wireframe
    const input = def.input
    const base = VALID.propose_wireframe as Record<string, unknown>
    expect(WIREFRAME_LIMITS).toEqual({ htmlBytes: 1024 * 1024, versions: 20, labelChars: 200 })
    expect(def.access).toBe('write')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).toContain('propose_wireframe')
    // the page: 1 to 1,048,576 characters (the tool counts its UTF-8 bytes)
    expect(input.safeParse({ ...base, html: '' }).success).toBe(false)
    expect(input.safeParse({ ...base, html: 'x'.repeat(WIREFRAME_LIMITS.htmlBytes) }).success).toBe(true)
    expect(input.safeParse({ ...base, html: 'x'.repeat(WIREFRAME_LIMITS.htmlBytes + 1) }).success).toBe(false)
    // the label: trimmed, 1 to 200 characters of one line, any script
    for (const label of ['', '   ', 'x'.repeat(201), 'two\nlines', 'tab\there', 'bell\u0007']) expect({ label, ok: input.safeParse({ ...base, label }).success }).toEqual({ label, ok: false })
    for (const label of ['x'.repeat(200), 'ログイン画面 🔐', `  ${'é'.repeat(200)}  `]) expect({ label, ok: input.safeParse({ ...base, label }).success }).toEqual({ label, ok: true })
    // quote, wireframe, or both; never neither; the wireframe is an attachment id
    const { quote: _quote, ...noQuote } = base
    expect(input.safeParse(noQuote).success).toBe(false)
    expect(input.safeParse({ ...noQuote, wireframe: DOC }).success).toBe(true)
    expect(input.safeParse({ ...base, wireframe: DOC }).success).toBe(true)
    expect(input.safeParse({ ...noQuote, wireframe: 'sign-in.html' }).success).toBe(false)
    // strict: no version or address of the caller's own
    expect(input.safeParse({ ...base, version: 2 }).success).toBe(false)
    expect(input.safeParse({ ...base, note: '' }).success).toBe(false)
    const answer = { wireframe: { id: DOC, version: 2, attachment: { id: DOC, url: `/api/v1/orgs/${DOC}/attachments/${DOC}` } }, suggestion: { id: DOC, status: 'pending', url: 'https://app.example.test/o/acme/specs/NEX/s/sign-in/requirements?suggestion=x' } }
    expect(def.output.safeParse(answer).success).toBe(true)
    expect(def.output.safeParse({ ...answer, wireframe: { ...answer.wireframe, version: 21 } }).success).toBe(false)
  })

  test('UX-3: read_wireframe is a read of every client, by a document, an attachment id and a cursor; it answers a page of at most 100,000 characters', () => {
    const def = SPECS_MCP_TOOLS.read_wireframe
    expect(def.access).toBe('read')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('read_wireframe')
    expect(SPECS_MCP_AGENT_ONLY_TOOLS).not.toContain('read_wireframe')
    expect(SPECS_MCP_LIMITS.wireframePageChars).toBe(100_000)
    const input = def.input
    expect(input.safeParse({ document: DOC, wireframe: DOC }).success).toBe(true)
    // both ids, never a file name or an address; a cursor is digits
    expect(input.safeParse({ wireframe: DOC }).success).toBe(false)
    expect(input.safeParse({ document: DOC }).success).toBe(false)
    expect(input.safeParse({ document: DOC, wireframe: 'sign-in-page.html' }).success).toBe(false)
    expect(input.safeParse({ document: DOC, wireframe: `/api/v1/orgs/${DOC}/attachments/${DOC}` }).success).toBe(false)
    for (const cursor of ['-1', '1234567890', 'abc', '']) expect({ cursor, ok: input.safeParse({ document: DOC, wireframe: DOC, cursor }).success }).toEqual({ cursor, ok: false })
    expect(input.safeParse({ document: DOC, wireframe: DOC, version: 2 }).success).toBe(false)
    const output = def.output
    const page = { attachmentId: DOC, name: 'wireframe-sign-in.html', wireframe: { id: DOC, version: 2, latest: 3 }, accepted: false, html: '<!doctype html>', total: 15, next: null }
    expect(output.safeParse(page).success).toBe(true)
    // a prototype a person added: no wireframe
    expect(output.safeParse({ ...page, wireframe: null, accepted: true }).success).toBe(true)
    expect(output.safeParse({ ...page, html: 'x'.repeat(100_000), total: 250_000, next: '100000' }).success).toBe(true)
    expect(output.safeParse({ ...page, html: 'x'.repeat(100_001) }).success).toBe(false)
    expect(output.safeParse({ ...page, wireframe: { id: DOC, version: 21, latest: 21 } }).success).toBe(false)
    expect(output.safeParse({ ...page, accepted: undefined }).success).toBe(false)
  })

  test('WI-2: list_work_items answers each item\'s phase and waitsFor, and the project\'s phases', () => {
    const output = SPECS_MCP_TOOLS.list_work_items.output
    const item = { organisation: 'acme', key: 'NEX-2', title: 'Lock', status: 'ready', statusName: 'Ready', priority: 'none', type: 'feature', assignee: null, spec: null, url: 'https://x.test/i', updatedAt: '2026-12-19T00:00:00.000Z' }
    const phase = { id: DOC, name: 'Foundations', startDate: '2026-12-07', targetDate: null, current: true }
    expect(output.safeParse({ items: [item], nextCursor: null }).success).toBe(true)
    expect(output.safeParse({ items: [{ ...item, phase: { id: DOC, name: 'Foundations' }, waitsFor: ['NEX-1'] }], nextCursor: null, phases: [phase] }).success).toBe(true)
    expect(output.safeParse({ items: [{ ...item, waitsFor: 'NEX-1' }], nextCursor: null }).success).toBe(false)
    expect(output.safeParse({ items: [item], nextCursor: null, phases: [{ ...phase, current: 'yes' }] }).success).toBe(false)
  })

  test('keys, ids, projects and documents', () => {
    const get = SPECS_MCP_TOOLS.get_work_item.input
    expect(get.safeParse({ item: DOC }).success).toBe(true)
    // people write a key in small letters, and an agent passes on what they wrote (#1865)
    expect(get.parse({ item: ' nex-2 ' }).item).toBe('NEX-2')
    for (const item of ['nex-02', 'nex', '2', 'nex-2 nex-3', `${DOC}-2`, 'nex_2']) expect({ item, ok: get.safeParse({ item }).success }).toEqual({ item, ok: false })
    expect(get.safeParse({ item: 'NEX-2', organisation: 'Not A Slug' }).success).toBe(false)
    const list = SPECS_MCP_TOOLS.list_work_items.input
    expect(list.safeParse({ project: DOC }).success).toBe(true)
    expect(list.parse({ project: 'nex' }).project).toBe('NEX')
    expect(list.parse({ project: DOC }).project).toBe(DOC)
    for (const project of ['n', 'nex-2', 'my project', '9nex']) expect({ project, ok: list.safeParse({ project }).success }).toEqual({ project, ok: false })
    expect(list.safeParse({ limit: 101 }).success).toBe(false)
    expect(list.safeParse({ status: [] }).success).toBe(false)
    const names = SPECS_MCP_TOOLS.list_spec_documents.input
    expect(names.safeParse({ project: 'NEX', kind: 'feature', cursor: '200' }).success).toBe(true)
    expect(names.safeParse({ project: 'NEX', cursor: '100' }).success).toBe(true)
    for (const wrong of [{ kind: 'skill' }, { kind: 'feature', cursor: '-1' }, { cursor: '' }]) expect({ wrong, ok: names.safeParse({ project: 'NEX', ...wrong }).success }).toEqual({ wrong, ok: false })
    const read = SPECS_MCP_TOOLS.read_spec_document.input
    expect(read.safeParse({ spec: 'demo', kind: 'tasks', project: 'NEX' }).success).toBe(true)
    expect(read.safeParse({ spec: 'demo' }).success).toBe(false)
    expect(read.safeParse({ document: DOC, spec: 'demo', kind: 'tasks' }).success).toBe(false)
    expect(read.safeParse({ document: DOC, limit: SPECS_MCP_LIMITS.documentPageChars + 1 }).success).toBe(false)
  })

  test("TST-5: file_bug is a write of the chat's own client: an execution id, a description of 1 to 20000 characters, an optional one-line title", () => {
    const input = SPECS_MCP_TOOLS.file_bug.input
    const base = VALID.file_bug!
    expect(SPECS_MCP_TOOLS.file_bug.access).toBe('write')
    expect(SPECS_MCP_AGENT_ONLY_TOOLS).toContain('file_bug')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('file_bug')
    expect(input.safeParse({ execution: DOC, description: 'x' }).success).toBe(true)
    expect(input.safeParse({ description: 'x' }).success).toBe(false)
    expect(input.safeParse({ execution: 'TC-3', description: 'x' }).success).toBe(false)
    expect(input.safeParse({ ...base, description: '' }).success).toBe(false)
    expect(input.safeParse({ ...base, title: 'two\nlines' }).success).toBe(false)
    expect(input.safeParse({ ...base, description: 'bell \u0007' }).success).toBe(false)
    expect(input.safeParse({ ...base, description: 'line one\n\tline two 🐞' }).success).toBe(true)
    // the server counts code points: twice the limit in UTF-16 units passes here, more does not
    expect(input.safeParse({ ...base, description: '🐞'.repeat(20_000) }).success).toBe(true)
    expect(input.safeParse({ ...base, description: 'x'.repeat(40_001) }).success).toBe(false)
    expect(input.safeParse({ ...base, title: 'x'.repeat(601) }).success).toBe(false)
    const output = SPECS_MCP_TOOLS.file_bug.output
    expect(output.safeParse({ bug: { id: DOC, key: 'BUG-3', status: 'unresolved', evidence: 2, url: 'https://app/o/acme/specs/NEX/tests/bugs/3' } }).success).toBe(true)
    expect(output.safeParse({ bug: { id: DOC, key: 'TC-3', status: 'unresolved', evidence: 2, url: 'x' } }).success).toBe(false)
  })

  test('submit_feedback: a one-line title, a body, flat metadata; list_feedback_themes: a project and a theme status', () => {
    const submit = SPECS_MCP_TOOLS.submit_feedback.input
    const base = VALID.submit_feedback!
    expect(SPECS_MCP_TOOLS.submit_feedback.access).toBe('write')
    expect(SPECS_MCP_TOOLS.list_feedback_themes.access).toBe('read')
    expect(submit.safeParse({ project: 'NEX', title: 't', body: 'b' }).success).toBe(true)
    // the project is required; an organisation narrows the lookup
    expect(submit.safeParse({ title: 't', body: 'b' }).success).toBe(false)
    expect(submit.safeParse({ ...base, organisation: 'acme' }).success).toBe(true)
    expect(submit.safeParse({ ...base, title: '' }).success).toBe(false)
    expect(submit.safeParse({ ...base, body: '' }).success).toBe(false)
    expect(submit.safeParse({ ...base, title: 'two\nlines' }).success).toBe(false)
    expect(submit.safeParse({ ...base, body: 'line one\nline two\ttabbed' }).success).toBe(true)
    expect(submit.safeParse({ ...base, body: 'bell \u0007' }).success).toBe(false)
    // the server counts code points (an emoji is one): twice the limit in UTF-16 units passes here, more does not
    expect(submit.safeParse({ ...base, title: '😀'.repeat(SPECS_MCP_LIMITS.feedbackTitleChars) }).success).toBe(true)
    expect(submit.safeParse({ ...base, title: 'x'.repeat(SPECS_MCP_LIMITS.feedbackTitleChars * 2 + 1) }).success).toBe(false)
    expect(submit.safeParse({ ...base, body: 'x'.repeat(SPECS_MCP_LIMITS.feedbackBodyChars * 2 + 1) }).success).toBe(false)
    // metadata: string, number and boolean values only
    expect(submit.safeParse({ ...base, metadata: { nested: { a: 1 } } }).success).toBe(false)
    expect(submit.safeParse({ ...base, metadata: { list: [1, 2] } }).success).toBe(false)
    expect(submit.safeParse({ ...base, metadata: { none: null } }).success).toBe(false)
    const themes = SPECS_MCP_TOOLS.list_feedback_themes.input
    expect(themes.safeParse({ project: 'NEX' }).success).toBe(true)
    expect(themes.safeParse({ project: DOC }).success).toBe(true)
    expect(themes.safeParse({}).success).toBe(false)
    expect(themes.safeParse({ project: 'NEX', status: 'closed' }).success).toBe(false)
    const out = SPECS_MCP_TOOLS.submit_feedback.output
    expect(out.safeParse({ item: { id: DOC, key: 'FB-3', url: 'https://app.example.com/o/acme/specs/NEX/feedback/FB-3' } }).success).toBe(true)
    expect(out.safeParse({ item: { id: DOC, key: 'NEX-3', url: 'https://x' } }).success).toBe(false)
  })

  test("CAG-1: the coding agents' writes: every client's but the chat's, the status kept out of update_work_item, the limits", () => {
    for (const name of ['create_work_item', 'update_work_item', 'create_knowledge_note', 'suggest_knowledge_change', 'create_feedback_theme'] as const) {
      const def = SPECS_MCP_TOOLS[name] as SpecsMcpToolDefinition
      expect({ name, access: def.access, chatOnly: def.chatOnly, agentOnly: def.agentOnly, testOnly: def.testOnly }).toEqual({ name, access: 'write', chatOnly: undefined, agentOnly: undefined, testOnly: undefined })
    }
    const create = SPECS_MCP_TOOLS.create_work_item.input
    expect(create.safeParse({ project: 'NEX', title: 'Only a title' }).success).toBe(true)
    expect(create.safeParse({ title: 'No project' }).success).toBe(false)
    expect(create.safeParse({ project: 'NEX', title: 'With a status', status: 'done' }).success).toBe(false)
    expect(create.safeParse({ project: 'NEX', title: 'x'.repeat(301) }).success).toBe(false)
    expect(create.safeParse({ project: 'NEX', title: 'two\nlines' }).success).toBe(false)
    expect(create.safeParse({ project: 'NEX', title: 'Labels', labels: Array.from({ length: SPECS_MCP_LIMITS.workItemLabels + 1 }, (_, i) => `l${i}`) }).success).toBe(false)
    expect(create.safeParse({ project: 'NEX', title: 'Deps', dependsOn: Array.from({ length: SPECS_MCP_LIMITS.workItemDependencies + 1 }, (_, i) => `NEX-${i + 1}`) }).success).toBe(false)
    expect(create.safeParse({ project: 'NEX', title: 'Criteria', acceptance: Array.from({ length: SPECS_MCP_LIMITS.workItemAcceptanceLines + 1 }, () => 'c') }).success).toBe(false)
    expect(create.safeParse({ project: 'NEX', title: 'Big', purpose: 'é'.repeat(SPECS_MCP_LIMITS.workItemSectionBytes / 2 + 1) }).success).toBe(false)
    expect(create.safeParse({ project: 'NEX', title: 'Type', type: 'epic' }).success).toBe(false)
    const update = SPECS_MCP_TOOLS.update_work_item.input
    // the status is update_work_item_status's: the refusal names it
    for (const extra of [{ status: 'done' }, { statusId: DOC }, { blockedReason: 'Waiting' }, { takeOver: true }]) {
      const res = update.safeParse({ item: ITEM, title: 'x', ...extra })
      expect(res.success).toBe(false)
      expect(JSON.stringify(res.error?.issues)).toContain('update_work_item_status')
    }
    // another unknown argument is refused as unknown
    const unknown = update.safeParse({ item: ITEM, title: 'x', assignee: 'me' })
    expect(unknown.success).toBe(false)
    expect(JSON.stringify(unknown.error?.issues)).not.toContain('update_work_item_status')
    // something must change
    expect(update.safeParse({ item: ITEM }).success).toBe(false)
    expect(update.safeParse({ item: ITEM, expectedVersion: 2, requestId: 'cag1-only-version' }).success).toBe(false)
    expect(update.safeParse({ item: ITEM, labels: [] }).success).toBe(true)
    expect(update.safeParse({ item: ITEM, removeDependencies: ['NEX-3'] }).success).toBe(true)
    expect(update.safeParse({ item: ITEM, priority: 'low', expectedVersion: 0 }).success).toBe(false)
    const note = SPECS_MCP_TOOLS.create_knowledge_note.input
    expect(note.safeParse({ project: 'NEX', name: 'N', markdown: '   ' }).success).toBe(false)
    expect(note.safeParse({ project: 'NEX', name: '', markdown: '# x' }).success).toBe(false)
    expect(note.safeParse({ project: 'NEX', name: 'N', markdown: 'x'.repeat(SPECS_MCP_LIMITS.noteMarkdownChars + 1) }).success).toBe(false)
    expect(note.safeParse({ project: 'NEX', name: 'N', markdown: 'bell \u0007' }).success).toBe(false)
    const suggest = SPECS_MCP_TOOLS.suggest_knowledge_change.input
    expect(suggest.safeParse({ ...VALID.suggest_knowledge_change, note: undefined }).success).toBe(false)
    expect(suggest.safeParse({ ...VALID.suggest_knowledge_change, file: 'Deploy runbook' }).success).toBe(false)
    expect(suggest.safeParse({ ...VALID.suggest_knowledge_change, kind: 'rewrite' }).success).toBe(false)
    const theme = SPECS_MCP_TOOLS.create_feedback_theme.input
    expect(theme.safeParse({ project: 'NEX', title: '🌙'.repeat(SPECS_MCP_LIMITS.themeTitleChars) }).success).toBe(true)
    expect(theme.safeParse({ project: 'NEX', title: 'x'.repeat(SPECS_MCP_LIMITS.themeTitleChars * 2 + 1) }).success).toBe(false)
    expect(theme.safeParse({ project: 'NEX', title: 'two\nlines' }).success).toBe(false)
    expect(theme.safeParse({ project: 'NEX', title: 't', items: ['FB-1', 'FB-1'] }).success).toBe(false)
    expect(theme.safeParse({ project: 'NEX', title: 't', items: ['NEX-1'] }).success).toBe(false)
    expect(theme.safeParse({ project: 'NEX', title: 't', items: [] }).success).toBe(false)
    expect(theme.safeParse({ project: 'NEX', title: 't', items: Array.from({ length: SPECS_MCP_LIMITS.themeItems + 1 }, (_, i) => `FB-${i + 1}`) }).success).toBe(false)
    // the answers
    const item = { id: DOC, key: 'NEX-7', title: 'Rotate', status: 'ready', statusName: 'Ready', type: 'chore', priority: 'high', spec: null, labels: ['security'], dependsOn: ['NEX-3'], version: 1, url: 'https://app.example.com/o/acme/specs/NEX/items/NEX-7' }
    expect(SPECS_MCP_TOOLS.create_work_item.output.safeParse({ item }).success).toBe(true)
    expect(SPECS_MCP_TOOLS.update_work_item.output.safeParse({ item, changed: ['title', 'labels'] }).success).toBe(true)
    expect(SPECS_MCP_TOOLS.update_work_item.output.safeParse({ item, changed: ['status'] }).success).toBe(false)
    expect(SPECS_MCP_TOOLS.create_knowledge_note.output.safeParse({ note: { fileId: DOC, documentId: DOC, name: 'Deploy runbook', url: 'https://app.example.com/o/acme/specs/knowledge/x' }, suggestions: 3, skipped: 0 }).success).toBe(true)
    expect(SPECS_MCP_TOOLS.create_feedback_theme.output.safeParse({ theme: { id: DOC, key: 'THM-4', url: 'https://app.example.com/o/acme/specs/NEX/feedback/themes/THM-4' }, items: ['FB-1'] }).success).toBe(true)
    expect(SPECS_MCP_TOOLS.create_feedback_theme.output.safeParse({ theme: { id: DOC, key: 'TH-4', url: 'https://x' }, items: [] }).success).toBe(false)
  })

  test("FB-3: the feedback reads are every client's; the three writes are the project agent's, with their rules and limits", () => {
    for (const name of ['get_feedback_item', 'get_feedback_theme'] as const) {
      const def = SPECS_MCP_TOOLS[name] as SpecsMcpToolDefinition
      expect({ name, access: def.access, chatOnly: def.chatOnly, agentOnly: def.agentOnly }).toEqual({ name, access: 'read', chatOnly: undefined, agentOnly: undefined })
    }
    for (const name of ['triage_feedback', 'update_feedback_theme', 'merge_feedback_themes'] as const) {
      const def = SPECS_MCP_TOOLS[name] as SpecsMcpToolDefinition
      expect({ name, access: def.access, agentOnly: def.agentOnly }).toEqual({ name, access: 'write', agentOnly: true })
    }
    const read = SPECS_MCP_TOOLS.get_feedback_item.input
    for (const key of ['fb-1', 'FB-0x', 'THM-1', 'FB-', '12']) expect({ key, ok: read.safeParse({ project: 'NEX', item: key }).success }).toEqual({ key, ok: false })
    expect(SPECS_MCP_TOOLS.get_feedback_theme.input.safeParse({ project: 'NEX', theme: 'FB-1' }).success).toBe(false)
    const triage = SPECS_MCP_TOOLS.triage_feedback.input
    // a theme or a new theme, never both nor neither
    expect(triage.safeParse({ project: 'NEX', item: 'FB-1' }).success).toBe(false)
    expect(triage.safeParse({ project: 'NEX', item: 'FB-1', theme: 'THM-1', newTheme: { title: 'Dark mode' } }).success).toBe(false)
    expect(triage.safeParse({ project: 'NEX', item: 'FB-1', newTheme: { title: 'Dark mode 🌙', description: 'At night.', feature: 'settings' } }).success).toBe(true)
    expect(triage.safeParse({ project: 'NEX', item: 'FB-1', newTheme: { title: 'two\nlines' } }).success).toBe(false)
    expect(triage.safeParse({ project: 'NEX', item: 'FB-1', newTheme: { title: 'T', colour: 'red' } }).success).toBe(false)
    expect(triage.safeParse({ project: 'NEX', item: 'FB-1', theme: 'THM-1', quote: '' }).success).toBe(false)
    expect(triage.safeParse({ project: 'NEX', item: 'FB-1', theme: 'THM-1', reason: '   ' }).success).toBe(false)
    expect(triage.safeParse({ project: 'NEX', item: 'FB-1', theme: 'THM-1', reason: 'bell \u0007' }).success).toBe(false)
    expect(triage.safeParse({ project: 'NEX', item: 'FB-1', theme: 'THM-1', reason: 'x'.repeat(SPECS_MCP_LIMITS.noteChars + 1) }).success).toBe(false)
    expect(triage.safeParse({ project: 'NEX', item: 'FB-1', theme: 'THM-1', coveredBy: 'not a key' }).success).toBe(false)
    // FDB-1: the further wishes of one message: each with one theme and its words, three at most
    const also = (wishes: unknown) => triage.safeParse({ project: 'NEX', item: 'FB-1', theme: 'THM-1', also: wishes }).success
    const wish = { theme: 'THM-2', quote: 'and a dark mode' }
    expect(also([wish])).toBe(true)
    expect(also([wish, { newTitle: 'Dark mode', quote: 'dark' }, { ...wish, theme: 'THM-3' }])).toBe(true)
    expect(also([wish, wish, wish, wish])).toBe(false)
    for (const bad of [[], wish, [{ theme: 'THM-2' }], [{ quote: 'dark' }], [{ ...wish, newTitle: 'Dark mode' }], [{ newTitle: 'two\nlines', quote: 'dark' }], [{ ...wish, quote: '' }], [{ ...wish, theme: 'FB-2' }], [{ ...wish, coveredBy: 'NEX-1' }]]) {
      expect({ bad, ok: also(bad) }).toEqual({ bad, ok: false })
    }
    const update = SPECS_MCP_TOOLS.update_feedback_theme.input
    // something must change; null clears the brief, the feature and the type
    expect(update.safeParse({ project: 'NEX', theme: 'THM-1', reason: 'r' }).success).toBe(false)
    expect(update.safeParse({ project: 'NEX', theme: 'THM-1', brief: null, feature: null, type: null }).success).toBe(true)
    expect(update.safeParse({ project: 'NEX', theme: 'THM-1', status: 'archived' }).success).toBe(true)
    expect(update.safeParse({ project: 'NEX', theme: 'THM-1', status: 'closed' }).success).toBe(false)
    expect(update.safeParse({ project: 'NEX', theme: 'THM-1', priority: null }).success).toBe(false)
    expect(update.safeParse({ project: 'NEX', theme: 'THM-1', title: 'Renamed' }).success).toBe(false)
    const merge = SPECS_MCP_TOOLS.merge_feedback_themes.input
    expect(merge.safeParse({ project: 'NEX', themes: [], into: 'THM-1' }).success).toBe(false)
    expect(merge.safeParse({ project: 'NEX', themes: ['THM-1'], into: 'THM-1' }).success).toBe(false)
    expect(merge.safeParse({ project: 'NEX', themes: ['THM-2', 'THM-2'], into: 'THM-1' }).success).toBe(false)
    expect(merge.safeParse({ project: 'NEX', themes: Array.from({ length: SPECS_MCP_LIMITS.mergeThemes }, (_, i) => `THM-${i + 2}`), into: 'THM-1' }).success).toBe(true)
    expect(merge.safeParse({ project: 'NEX', themes: Array.from({ length: SPECS_MCP_LIMITS.mergeThemes + 1 }, (_, i) => `THM-${i + 2}`), into: 'THM-1' }).success).toBe(false)
    // the answers: a chat's proposal has an id and changes nothing yet; an automation's has none
    const url = 'https://app.example.com/o/acme/specs/NEX/feedback/FB-12'
    const triaged = SPECS_MCP_TOOLS.triage_feedback.output
    expect(triaged.safeParse({ proposal: { id: 'p1' }, item: { key: 'FB-12', status: 'new', url }, theme: { key: null, title: 'Dark mode', created: true }, quoted: true, also: [], coveredBy: 'NEX-7' }).success).toBe(true)
    expect(triaged.safeParse({ proposal: null, item: { key: 'FB-12', status: 'triaged', url }, theme: { key: 'THM-3', title: 'Slow', created: false }, quoted: false, also: [{ key: 'THM-4', title: 'Dark mode', created: true }], coveredBy: null }).success).toBe(true)
    expect(triaged.safeParse({ proposal: { id: 'x1' }, item: { key: 'FB-12', status: 'new', url }, theme: { key: null, title: 'T', created: true }, quoted: true, also: [], coveredBy: null }).success).toBe(false)
    expect(SPECS_MCP_TOOLS.update_feedback_theme.output.safeParse({ proposal: null, theme: { key: 'THM-3', url }, fields: ['brief', 'status'] }).success).toBe(true)
    expect(SPECS_MCP_TOOLS.update_feedback_theme.output.safeParse({ proposal: null, theme: { key: 'THM-3', url }, fields: ['title'] }).success).toBe(false)
    expect(SPECS_MCP_TOOLS.merge_feedback_themes.output.safeParse({ proposal: null, into: { key: 'THM-1', url }, themes: ['THM-4'], items: 4, quotes: 3 }).success).toBe(true)
    expect(SPECS_MCP_TOOLS.merge_feedback_themes.output.safeParse({ proposal: null, into: { key: 'THM-1', url }, themes: ['THM-4'], items: -1, quotes: 0 }).success).toBe(false)
  })

  test('a tool error is { code, message, details? } with a known code', () => {
    expect(SpecsMcpToolError.safeParse({ code: 'not_found', message: 'Not found.' }).success).toBe(true)
    expect(SpecsMcpToolError.safeParse({ code: 'ambiguous_item', message: 'm', details: { organisations: ['acme', 'globex'] } }).success).toBe(true)
    expect(SpecsMcpToolError.safeParse({ code: 'nope', message: 'm' }).success).toBe(false)
    expect(SPECS_MCP_ERROR_CODES).toContain('needs_person')
    expect(new Set(SPECS_MCP_ERROR_CODES).size).toBe(SPECS_MCP_ERROR_CODES.length)
  })
})

describe('GRN-1.1: a workflow\'s progress', () => {
  const state = { step: 'design', product: 'new', scope: 'all', features: [{ name: 'Checkout', step: 'design', spec: 'checkout', featureDocument: 'checkout' }, { name: '登录 Sign-in', step: 'requirements' }], note: 'Refunds next.\nThen exports.' }

  test('the chat reads and saves it in its own client only: get is a read, set a write with a request id', () => {
    expect(SPECS_MCP_TOOLS.get_workflow_state.access).toBe('read')
    expect(SPECS_MCP_TOOLS.set_workflow_state.access).toBe('write')
    expect(SPECS_MCP_CHAT_ONLY_TOOLS).not.toContain('get_workflow_state')
    expect(SPECS_MCP_TOOLS.get_workflow_state.input.safeParse({ project: 'NEX', workflow: 'onboarding' }).success).toBe(false)
    expect(SPECS_MCP_TOOLS.get_workflow_state.input.safeParse({ project: 'NEX' }).success).toBe(false)
    const set = SPECS_MCP_TOOLS.set_workflow_state.input
    expect(set.safeParse({ project: 'NEX', workflow: 'get_started', state, requestId: 'req_0001' }).success).toBe(true)
    expect(set.safeParse({ project: 'NEX', workflow: 'get_started' }).success).toBe(false)
  })

  test('the state: known steps, each feature named once, no control characters, the limits', () => {
    expect(WorkflowState.parse(state) as unknown).toEqual(state)
    expect(WorkflowState.parse({ step: 'knowledge' })).toEqual({ step: 'knowledge' })
    // names are trimmed; a name may not be blank
    expect(WorkflowState.parse({ step: 'features', features: [{ name: '  Search  ', step: 'requirements' }] }).features![0]!.name).toBe('Search')
    expect(WorkflowState.safeParse({ step: 'features', features: [{ name: '   ', step: 'requirements' }] }).success).toBe(false)
    expect(WorkflowState.safeParse({ step: 'launch' }).success).toBe(false)
    expect(WorkflowState.safeParse({ step: 'design', extra: 1 }).success).toBe(false)
    expect(WorkflowState.safeParse({ step: 'design', features: [{ name: 'Checkout', step: 'features' }] }).success).toBe(false)
    // the same feature twice, also in another case or with an accent
    expect(WorkflowState.safeParse({ step: 'features', features: [{ name: 'Checkout', step: 'requirements' }, { name: 'checkout', step: 'design' }] }).success).toBe(false)
    expect(WorkflowState.safeParse({ step: 'features', features: [{ name: 'Café', step: 'requirements' }, { name: 'Cafe', step: 'design' }] }).success).toBe(false)
    expect(WorkflowState.safeParse({ step: 'design', features: [{ name: 'Check\u0007out', step: 'design' }] }).success).toBe(false)
    expect(WorkflowState.safeParse({ step: 'design', note: 'tab\tand\nbreak' }).success).toBe(true)
    expect(WorkflowState.safeParse({ step: 'design', note: 'bell\u0007' }).success).toBe(false)
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Feature ${i}`, step: 'requirements' as const }))
    expect(WorkflowState.safeParse({ step: 'features', features: many(WORKFLOW_STATE_LIMITS.features) }).success).toBe(true)
    expect(WorkflowState.safeParse({ step: 'features', features: many(WORKFLOW_STATE_LIMITS.features + 1) }).success).toBe(false)
    expect(WorkflowState.safeParse({ step: 'design', note: 'x'.repeat(WORKFLOW_STATE_LIMITS.noteChars) }).success).toBe(true)
    expect(WorkflowState.safeParse({ step: 'design', note: 'x'.repeat(WORKFLOW_STATE_LIMITS.noteChars + 1) }).success).toBe(false)
    expect(WorkflowState.safeParse({ step: 'design', features: [{ name: 'x'.repeat(WORKFLOW_STATE_LIMITS.nameChars + 1), step: 'design' }] }).success).toBe(false)
    // under each field's own limit, but over 48 KB as a whole: 50 features with long names in 4-byte characters
    const heavy = Array.from({ length: 50 }, (_, i) => ({ name: `${i} ${'🛒'.repeat(90)}`, step: 'design' as const, spec: '🛒'.repeat(100), featureDocument: '🛒'.repeat(100) }))
    expect(WorkflowState.safeParse({ step: 'design', features: heavy }).success).toBe(false)
  })
})

describe('BRN-1.1: a reverse engineering run\'s progress', () => {
  const area = { name: 'Billing 💳', paths: ['src/billing', 'apps/web/src/billing'], files: 120 }
  const scope = { areas: [area], covered: ['Sign-in'], leftOut: [{ name: 'Admin tools', paths: ['src/admin'] }], budgetUsd: 4.5, confirmed: true }
  const features = [
    { name: 'Billing 💳', paths: ['src/billing'], step: 'design' as const, featureDocument: 'billing' },
    { name: '請求書 Invoices', parent: 'billing 💳', step: 'feature_document' as const },
  ]
  const state = { step: 'features' as const, mode: 'cooperative' as const, scope, featureTreeConfirmed: true, features, steering: ['product', 'tech'], note: 'Invoices next.' }

  test('set_workflow_state takes it for reverse_engineering, and refuses it for get_started', () => {
    const set = SPECS_MCP_TOOLS.set_workflow_state.input
    expect(set.safeParse({ project: 'NEX', workflow: 'reverse_engineering', state }).success).toBe(true)
    expect(SPECS_MCP_TOOLS.get_workflow_state.input.safeParse({ project: 'NEX', workflow: 'reverse_engineering' }).success).toBe(true)
    const asGetStarted = set.safeParse({ project: 'NEX', workflow: 'get_started', state })
    expect(asGetStarted.success).toBe(false)
    expect(asGetStarted.error!.issues.some((i) => i.message.includes('(as get_started)'))).toBe(true)
    // a get started state is not a reverse engineering one either
    expect(set.safeParse({ project: 'NEX', workflow: 'reverse_engineering', state: { step: 'requirements' } }).success).toBe(false)
    // either fits the shared WorkflowState
    expect(WorkflowState.safeParse(state).success).toBe(true)
    // a refused reverse engineering state says why once, not again for the workflow named
    const early = set.safeParse({ project: 'NEX', workflow: 'reverse_engineering', state: { step: 'steering', mode: 'cooperative' } })
    expect(early.success).toBe(false)
    expect(early.error!.issues.map((i) => i.message)).toEqual(['the steps steering, features, report and done need the mode, a confirmed scope and a confirmed feature tree'])
  })

  test('the state: the writing steps need a mode, a confirmed scope and a confirmed tree; the tree has no stray parent or cycle', () => {
    expect(ReverseEngineeringState.parse(state) as unknown).toEqual(state)
    expect(ReverseEngineeringState.parse({ step: 'preconditions' })).toEqual({ step: 'preconditions' })
    expect(ReverseEngineeringState.safeParse({ step: 'scope', mode: 'autonomous', scope: { ...scope, confirmed: false } }).success).toBe(true)
    for (const missing of [{ mode: undefined }, { scope: { ...scope, confirmed: false } }, { featureTreeConfirmed: false }, { scope: undefined }]) {
      const s = { ...state, ...missing }
      expect(ReverseEngineeringState.safeParse(s).success).toBe(false)
      // the epic BRN (#615): the tree is saved unconfirmed, but with the mode and the confirmed scope
      expect(WORKFLOW_STATE_SCHEMAS.reverse_engineering.safeParse({ ...s, step: 'feature_tree' }).success).toBe('featureTreeConfirmed' in missing)
    }
    const noScope = WORKFLOW_STATE_SCHEMAS.reverse_engineering.safeParse({ step: 'feature_tree', mode: 'cooperative', features })
    expect(noScope.error!.issues.map((i) => i.message)).toEqual(['the step feature_tree needs the mode and the confirmed scope: save them with the tree'])
    // a tree saved so before that rule is still read
    expect(ReverseEngineeringState.safeParse({ step: 'feature_tree', mode: 'cooperative', features }).success).toBe(true)
    expect(ReverseEngineeringState.safeParse({ ...state, mode: 'manual' }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, steering: ['product', 'Product'] }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, steering: ['product', 'roadmap'] }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, features: [...features, { name: 'billing 💳', step: 'done' }] }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, features: [{ name: 'Invoices', parent: 'Payments', step: 'done' }] }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, features: [{ name: 'A', parent: 'B', step: 'done' }, { name: 'B', parent: 'A', step: 'done' }] }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, features: [{ name: 'A', parent: 'a', step: 'done' }] }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, features: [{ name: 'A', step: 'requirements' }] }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, scope: { ...scope, budgetUsd: -1 } }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, scope: { ...scope, budgetUsd: 1000.01 } }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, scope: { ...scope, areas: [{ name: 'X', paths: ['src/\u0007'] }] } }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, scope: { ...scope, areas: [{ name: 'X', paths: ['src\nother'] }] } }).success).toBe(false)
    // the limits (an autonomous run's: a cooperative one analyses one area)
    const areas = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Area ${i}` }))
    expect(ReverseEngineeringState.safeParse({ ...state, mode: 'autonomous', scope: { ...scope, areas: areas(WORKFLOW_STATE_LIMITS.areas) } }).success).toBe(true)
    expect(ReverseEngineeringState.safeParse({ ...state, mode: 'autonomous', scope: { ...scope, areas: areas(WORKFLOW_STATE_LIMITS.areas + 1) } }).success).toBe(false)
    const paths = (n: number) => Array.from({ length: n }, (_, i) => `src/${i}`)
    expect(ReverseEngineeringState.safeParse({ ...state, scope: { ...scope, areas: [{ name: 'X', paths: paths(WORKFLOW_STATE_LIMITS.pathsPerEntry) }] } }).success).toBe(true)
    expect(ReverseEngineeringState.safeParse({ ...state, scope: { ...scope, areas: [{ name: 'X', paths: paths(WORKFLOW_STATE_LIMITS.pathsPerEntry + 1) }] } }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...state, scope: { ...scope, areas: [{ name: 'X', paths: ['p'.repeat(WORKFLOW_STATE_LIMITS.pathChars + 1)] }] } }).success).toBe(false)
    const tree = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Feature ${i}`, step: 'done' as const }))
    expect(ReverseEngineeringState.safeParse({ ...state, features: tree(WORKFLOW_STATE_LIMITS.features) }).success).toBe(true)
    expect(ReverseEngineeringState.safeParse({ ...state, features: tree(WORKFLOW_STATE_LIMITS.features + 1) }).success).toBe(false)
    // under each field's limit, over 48 KB as a whole
    const heavy = Array.from({ length: 60 }, (_, i) => ({ name: `${i} ${'💳'.repeat(90)}`, paths: paths(20).map((p) => p + '/x'.repeat(10)) }))
    expect(ReverseEngineeringState.safeParse({ ...state, scope: { ...scope, areas: heavy } }).success).toBe(false)
  })

  test('RPO-5.2: areas by repository, the links between them and the overview; a run over 12 and over 40 repositories fits', () => {
    const saved = WORKFLOW_STATE_SCHEMAS.reverse_engineering
    const names = ['identity-service', 'billing-service', 'invoice-renderer', 'catalogue-api', 'checkout-web', 'order-service', 'payments-gateway', 'shipping-service', 'notification-hub', 'reporting-jobs']
    const repository = (i: number) => `northwind-retail/${names[i % 10]}-${i}`
    const run = (repositories: number, features: number) => ({
      step: 'report',
      mode: 'autonomous',
      scope: {
        areas: Array.from({ length: repositories }, (_, i) => ({ name: `Area ${names[i % 10]} ${i}`, repository: repository(i), paths: [`${repository(i)}//src/main/java/com/northwind/${names[i % 10]}`], files: 100 })),
        leftOut: [{ name: 'Tests', paths: Array.from({ length: 20 }, (_, i) => `${repository(i % repositories)}//src/test/${i}`) }],
        budgetUsd: 24,
        confirmed: true,
      },
      featureTreeConfirmed: true,
      features: Array.from({ length: features }, (_, i) => ({ name: `${names[i % 10]}-feature-${i}`, paths: [`${repository(i % repositories)}//src/main/java/com/northwind/${names[i % 10]}/part${i}`, `${repository(i % repositories)}//src/main/resources/templates/part${i}`], step: 'done', featureDocument: `${names[i % 10]}-feature-${i}`, designDocument: `${names[i % 10]}-feature-${i}-design` })),
      links: Array.from({ length: repositories }, (_, i) => ({ from: `${repository(i)}//src/main/java/com/northwind/Client${i}.java#L12`, to: `${repository(i + 1)}//src/main/java/com/northwind/Server${i}.java#L40`, what: `POST /v1/things-${i}` })),
      overview: 'services-overview',
      note: 'x'.repeat(2000),
    })
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
    // what a run held before, 16 KB, is too little for three features in each of 12 repositories
    for (const [repositories, features, over] of [[12, 36, 16_384], [40, 50, 32_768]] as const) {
      const state = run(repositories, features)
      expect(bytes(state)).toBeGreaterThan(over)
      expect(saved.parse(state) as unknown).toEqual(state)
    }

    const small = run(2, 1)
    const refused = (over: object) => saved.safeParse({ ...small, ...over }).error?.issues.map((i) => [i.path.join('.'), i.message]) ?? []
    // an area is one repository or a part of it, whatever the case of its name
    const [one] = small.scope.areas
    expect(refused({ scope: { ...small.scope, areas: [{ ...one!, repository: repository(0).toUpperCase() }, { name: 'Whole', repository: repository(1) }, { name: 'Without', paths: ['src'] }] } })).toEqual([])
    expect(refused({ scope: { ...small.scope, areas: [{ ...one!, paths: ['src/main', `${repository(1)}//src`] }] } })).toEqual([['scope.areas.0.paths', `"${repository(1)}//src" is not in ${repository(0)}: an area is one repository or a part of it, so make another area of it`]])
    expect(refused({ scope: { ...small.scope, leftOut: [{ name: 'Tests', repository: repository(0), paths: [`${repository(1)}//test`] }] } })[0]![0]).toBe('scope.leftOut.0.paths')
    // a link is between two repositories; one end may be unknown, and each names a file of a repository
    const link = { from: 'acme/web//src/pay.ts#L12', to: 'acme/payments//src/routes.ts#L8', what: 'POST /charges' }
    expect(refused({ links: [link, { from: link.from, what: 'POST /risk 💳' }] })).toEqual([])
    expect(refused({ links: [{ ...link, to: 'ACME/web//src/routes.ts#L8' }] })).toEqual([['links', 'a link is between two repositories: leave out what one repository calls in itself']])
    for (const from of ['src/pay.ts', 'acme//src/pay.ts', 'acme/web//', 'https://acme.test/web//x', '/acme/web//src/pay.ts']) expect([from, refused({ links: [{ ...link, from }] })]).toEqual([from, [['links.0.from', 'must name a file of a repository, such as acme/web//src/pay.ts#L12']]])
    expect(refused({ links: [{ from: link.from, to: link.to }] })[0]![0]).toBe('links.0.what')
    expect(refused({ links: Array(WORKFLOW_STATE_LIMITS.links).fill(link) })).toEqual([])
    expect(refused({ links: Array(WORKFLOW_STATE_LIMITS.links + 1).fill(link) })[0]![0]).toBe('links')
  })

  test('BRN-2.2: one area a run (the others left for a later run), the report step after the features, and the name of the report', () => {
    const later = { name: 'Accounts', paths: ['src/accounts'], files: 2, later: true }
    const oneArea = { ...scope, leftOut: [later, { name: 'Its own specs', paths: ['.nexgile'], later: false }] }
    const reported = { ...state, scope: oneArea, step: 'report' as const, report: 'Reverse engineering report 2026-12-19, Catalogue' }
    expect(ReverseEngineeringState.parse(reported) as unknown).toEqual(reported)
    expect(ReverseEngineeringState.parse({ ...reported, step: 'done' }).step).toBe('done')
    // the report step writes: it needs what the other writing steps need
    expect(ReverseEngineeringState.safeParse({ ...reported, featureTreeConfirmed: false }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...reported, scope: { ...oneArea, leftOut: [{ ...later, later: 'yes' }] } }).success).toBe(false)
    // an area the run analyses is not left for later: only what is left out has `later`
    expect(ReverseEngineeringState.safeParse({ ...reported, scope: { ...oneArea, areas: [{ ...area, later: true }] } }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...reported, scope: { ...oneArea, leftOut: [{ ...later, extra: 1 }] } }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...reported, report: '' }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...reported, report: 'r'.repeat(WORKFLOW_STATE_LIMITS.nameChars + 1) }).success).toBe(false)
    expect(ReverseEngineeringState.safeParse({ ...reported, report: 'Report\nSecond line' }).success).toBe(false)
    expect(REVERSE_ENGINEERING_STEPS.indexOf('report')).toBe(REVERSE_ENGINEERING_STEPS.indexOf('features') + 1)
  })

  test('the epic BRN (#615): a cooperative scope saved holds one area, at every step; an autonomous one any number; one saved before is still read', () => {
    const save = WORKFLOW_STATE_SCHEMAS.reverse_engineering
    const two = { ...scope, areas: [area, { name: 'Accounts', paths: ['src/accounts'] }] }
    for (const step of ['scope', 'feature_tree', 'features'] as const) {
      const r = save.safeParse({ ...state, step, scope: { ...two, confirmed: step !== 'scope' } })
      expect(r.success).toBe(false)
      expect(r.error!.issues.map((i) => [i.path.join('.'), i.message])).toEqual([['scope.areas', 'a cooperative run analyses one area: keep the one the person named (else the first not covered) and save each other area in leftOut with later: true, for a later run']])
      expect(save.safeParse({ ...state, step, mode: 'autonomous', scope: { ...two, confirmed: step !== 'scope' } }).success).toBe(true)
      // read as stored (get_workflow_state's answer)
      expect(ReverseEngineeringState.safeParse({ ...state, step, scope: { ...two, confirmed: step !== 'scope' } }).success).toBe(true)
    }
    // none (everything is covered) and one are a cooperative scope
    expect(save.safeParse({ ...state, scope: { ...scope, areas: [] } }).success).toBe(true)
    expect(save.safeParse({ ...state, scope: { ...scope, areas: [area], leftOut: [{ name: 'Accounts', later: true }] } }).success).toBe(true)
    // set_workflow_state says it once, for the workflow named
    const said = SPECS_MCP_TOOLS.set_workflow_state.input.safeParse({ project: 'NEX', workflow: 'reverse_engineering', state: { ...state, scope: { ...two, confirmed: true } } })
    expect(said.error!.issues.map((i) => [i.path.join('.'), i.message])).toEqual([['state.scope.areas', 'a cooperative run analyses one area: keep the one the person named (else the first not covered) and save each other area in leftOut with later: true, for a later run (as reverse_engineering)']])
  })
})
