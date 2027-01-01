/**
 * OPS-16 step 7: the registry's hygiene. Every flag has an owner; a flag that is not a kill switch has `expires` at
 * most 180 days after it was created; every gate names a route of `ROUTES` or an RPC channel of channels.ts; the keys
 * are platform-client's `FLAG_KEYS`. Each rule is shown failing on a fixture.
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FLAG_KEYS, FLAG_KEY_PATTERN, ROUTES, STUDIO_COMPANY_MAP_ROUTES, STUDIO_GAPS_GROUPS } from '@nexgile/platform-client'
import { getAllChannelValues } from '@nexgile/shared/protocol'
import { channelGates, definitionProblems, expiredFlags, FLAGS, MAX_FLAG_DAYS, REGISTERED_KEYS, routeGates, SPECS_ROUTE_IDS, STUDIO_ROUTE_IDS, type FlagDefinition } from '../registry.ts'

const known = { routes: new Set(Object.keys(ROUTES)), channels: new Set(getAllChannelValues()) }
const ALL = FLAGS as readonly FlagDefinition[]

describe('the registry', () => {
  test('every flag passes the hygiene rules', () => {
    expect(ALL.flatMap((f) => definitionProblems(f, known))).toEqual([])
  })

  test('the keys are FLAG_KEYS, once each, all with the cloud., specs. or studio. prefix (D6, D33)', () => {
    expect(ALL.map((f) => f.key).sort()).toEqual([...FLAG_KEYS].sort())
    expect(new Set(ALL.map((f) => f.key)).size).toBe(ALL.length)
    expect(REGISTERED_KEYS).toEqual(FLAG_KEYS)
    for (const k of FLAG_KEYS) expect(FLAG_KEY_PATTERN.test(k)).toBe(true)
  })

  test('every flag a kill switch but the rollout flags, which expire and default off, all but specs.full_depth: cloud.beta_allowlist (step 4) and cloud.auto_review (PRQ-1, off until the test walk of its epic) and cloud.auto_approve (PRQ-9, off until the owner turns it on) and cloud.start_outside (DOR-1, off until the owner opens its doors) and cloud.comment_commands (DOR-9, off until the owner turns it on) and cloud.task_starts (#2299, off until its test walk) and cloud.ticket_agents (DOR-7, off until a real Jira was tried) and cloud.web_editor (SHW-6, off until the release notes say it) and cloud.push (EVR-1, off until it was tried on real phones) and cloud.prompt_hints (EVR-6, off until the owner turns it on) and cloud.thread_machines (MCH-1, off until the owner turns it on) and cloud.git_relay (RPO-9, off until its steps outside are done) and cloud.private_network (MCH-12, off until the owner opens it) and cloud.personal_sign_ins (CTL-7, turned on for one organisation at a time) and cloud.adoption_numbers (CTL-11, off until the owner turns it on) and cloud.own_roles (CTL-3, off until #2293 is done) and cloud.person_budgets (CTL-1, off until #2293 is done) and cloud.settings_api (CLI-10, off until #2293 is done) and cloud.person_commits (PRQ-6, on for one organisation at a time) and cloud.repository_rights (CTL-5, the same) and cloud.dictation_languages (EVR-3, off until the release notes say it) and cloud.phone_emulator (MCH-8, off until the owner turns it on) and specs.hosted_model (ACC-5, off until prices exist) and specs.knowledge_connected_sources (SRC-4, off until who may read a file is copied) and specs.knowledge_relay (SRC-10, off until its steps outside are done) and specs.knowledge_recordings (DRD-14, off until an operator has the speech models) and specs.knowledge_mail (SRC-13, off until the mail service was tried with real mail servers) and specs.knowledge_threads (SRC-13, off until a real Slack workspace was tried) and specs.arriving_meetings (KNW-6, off until real accounts of the three places were tried) and specs.full_depth (#2219, on for everybody since WLK-5, until the way of before is removed) and specs.outside_actions (NXT-1, off until the owner turns it on) and cloud.findings (SCN-1, off until the owner turns it on) and cloud.weakness_search (SCN-2, off until the owner turns it on) and cloud.incident_agent (AUT-6, off until the owner turns it on) and cloud.containers (MCH-5, off until the owner turns it on) and cloud.previews (SHW-1, off until its domain is there) and cloud.published_creations (SHW-3, off until the test walk of its epic) and studio.enabled (STU-1, off until the owner opens Studio) and the studio.gaps.* of plan #1959 (each off until the test walk of its epic) and cloud.desktop_screen (MCH-7, off until the owner turns it on) and cloud.side_services (MCH-6, off until the owner turns it on) and cloud.own_machines (MCH-9, off until its steps outside are done) and cloud.identity_tokens (MCH-13, off until a real account was tried) and cloud.personal_secrets (CTL-8, off until the plan "Cowork without gaps" is done) and cloud.company_map (#2424, off until the owner turns it on)', () => {
    expect(ALL.filter((f) => !f.killSwitch).map((f) => [f.key, f.defaultOn, f.expires])).toEqual([
      ['cloud.beta_allowlist', false, '2027-05-29'],
      // SCN-1: the list of security findings, off until the owner turns it on
      ['cloud.findings', false, '2027-06-27'],
      // SCN-2: the search of whole repositories, off until the owner turns it on
      ['cloud.weakness_search', false, '2027-06-27'],
      ['cloud.incident_agent', false, '2027-06-27'],
      // SCN-6: attack tests on a running app, off until the owner turns it on
      ['cloud.attack_tests', false, '2027-06-28'],
      // SCN-7: new code is compared with public code, off until the owner turns it on
      ['cloud.public_code_check', false, '2027-06-28'],
      // MCH-3: environments that are built ahead, off until the owner turns it on
      ['cloud.environments', false, '2027-06-27'],
      // MCH-5: Docker in a workspace, off until the owner turns it on
      ['cloud.containers', false, '2027-06-28'],
      // MCH-8: phones for the apps that a workspace builds, off until the owner turns it on
      ['cloud.phone_emulator', false, '2027-06-28'],
      ['cloud.start_outside', false, '2027-06-28'],
      // DOR-9: commands in the comments of pull requests, off until the owner turns it on
      ['cloud.comment_commands', false, '2027-06-28'],
      // CLI-1: the terminal program, off until the owner turns it on
      ['cloud.terminal_program', false, '2027-06-28'],
      // AUT-1: off until the test walk of #2299
      ['cloud.task_starts', false, '2027-06-20'],
      // DOR-7: off until its steps on #2294 are done
      ['cloud.ticket_agents', false, '2027-06-28'],
      // DOR-4: off until the steps of its chat programs on #2294 are done
      ['cloud.chat_programs', false, '2027-06-28'],
      // WIS-1: the code index of the platform, off until the owner turns it on
      ['cloud.platform_code_index', false, '2027-06-28'],
      ['cloud.git_relay', false, '2027-06-20'],
      // PRQ-6: it keeps the access of people to their Git servers, so it is turned on for one organisation at a time
      ['cloud.person_commits', false, '2027-06-20'],
      // PRQ-7: it changes who stands as the committer, so it is turned on for one organisation at a time
      ['cloud.signed_commits', false, '2027-06-28'],
      ['cloud.private_network', false, '2027-06-27'],
      // CTL-4: it can keep a whole organisation out, so it is turned on for one after the other
      // CTL-9: off until the owner has tried it with a real key at each cloud
      ['cloud.customer_keys', false, '2027-06-29'],
      ['cloud.ip_list', false, '2027-06-28'],
      // CTL-7: it changes with whose rights an agent reads and writes elsewhere, so it is turned on for one organisation at a time
      ['cloud.personal_sign_ins', false, '2027-06-28'],
      // CTL-8: off until the plan "Cowork without gaps" (#2293) is done
      ['cloud.personal_secrets', false, '2027-06-28'],
      // SHW-9: it gives every workspace an administrator's sign-in at a test environment, so it is turned on for one organisation at a time
      ['cloud.org_sign_ins', false, '2027-06-28'],
      // MCH-9 (#2334): off until its steps on #2294 are done
      ['cloud.own_machines', false, '2027-06-27'],
      // MCH-10: a size that costs much, so it is turned on for one organisation at a time
      ['cloud.gpu_size', false, '2027-06-28'],
      // PRQ-1: the automatic review of pull requests
      ['cloud.auto_review', false, '2027-06-27'],
      // PRQ-9: approving small pull requests by a rule, off until the owner turns it on
      ['cloud.auto_approve', false, '2027-06-28'],
      // EVR-3: dictation in the person's language, off until #2293 is done
      ['cloud.dictation_languages', false, '2027-06-28'],
      // EVR-4: talk with the agent, off until #2293 is done
      ['cloud.voice_talk', false, '2027-06-28'],
      // CTL-1: off until the plan "Cowork without gaps" (#2293) is done
      ['cloud.person_budgets', false, '2027-06-27'],
      // CTL-11: off until the owner turns it on
      ['cloud.adoption_numbers', false, '2027-06-28'],
      // CTL-3: off until the plan "Cowork without gaps" (#2293) is done
      ['cloud.own_roles', false, '2027-06-28'],
      // AUT-7: off until the plan "Cowork without gaps" (#2293) is done
      ['cloud.workstream_goal', false, '2027-06-28'],
      ['cloud.memory_tidy', false, '2027-06-28'],
      ['cloud.look_back', false, '2027-06-28'],
      ['cloud.stacked_prs', false, '2027-06-28'],
      // CTL-6: off until the plan "Cowork without gaps" (#2293) is done
      ['cloud.rule_sets', false, '2027-06-28'],
      // MCH-13: off until the owner has tried it with real accounts of the clouds
      ['cloud.identity_tokens', false, '2027-06-28'],
      // CTL-13: off until the plan "Cowork without gaps" (#2293) is done
      ['cloud.message_rules', false, '2027-06-28'],
      // CTL-14: the rules for plugins, until the owner turns them on
      ['cloud.plugin_rules', false, '2027-06-29'],
      // CLI-10: off until the plan "Cowork without gaps" (#2293) is done
      ['cloud.settings_api', false, '2027-06-28'],
      // EVR-5: off until the plan "Cowork without gaps" (#2293) is done
      ['cloud.languages', false, '2027-06-28'],
      // SHW-1: addresses for the apps of workspaces, off until the owner has their domain
      ['cloud.previews', false, '2027-06-20'],
      ['cloud.shared_chats', false, '2027-06-28'],
      // CTL-5: it closes workspaces to people, so it is turned on for one organisation at a time
      ['cloud.repository_rights', false, '2027-06-28'],
      ['cloud.web_editor', false, '2027-06-28'],
      // SHW-5: a page changed by hand, off until the owner turns it on
      ['cloud.page_edits', false, '2027-06-28'],
      // SHW-7: suggestions in the code editor, off until the owner turns them on
      ['cloud.code_completion', false, '2027-06-28'],
      // CLI-5: a chat goes on in the cloud, off until the plan "Cowork without gaps" (#2293) is done
      ['cloud.handoff', false, '2027-06-25'],
      // CLI-7: folders of people's own computers for their chats in the cloud, off until the owner turns it on
      ['cloud.local_folder', false, '2027-06-28'],
      // CLI-4: SSH into workspaces from people's own computers, off until the owner turns it on
      ['cloud.tunnels', false, '2027-06-28'],
      ['cloud.published_creations', false, '2027-06-28'],
      ['cloud.push', false, '2027-06-28'],
      // EVR-6: a hint for a first message that leaves out something important
      ['cloud.prompt_hints', false, '2027-06-28'],
      // WIS-4: databases that a chat can ask, off until the owner turns it on
      ['cloud.data_agent', false, '2027-06-28'],
      // #2424: one company map, off until the owner turns it on
      ['cloud.company_map', false, '2027-06-29'],
      // WIS-3: the wiki of a repository, off until the owner turns it on
      ['cloud.repository_wiki', false, '2027-06-27'],
      // PRQ-4: the list and the page of pull requests, off until the owner turns it on
      ['cloud.pull_request_page', false, '2027-06-28'],
      // MCH-1: threads on machines of their own, off until the owner turns it on
      ['cloud.thread_machines', false, '2027-06-20'],
      ['specs.knowledge_mail', false, '2027-06-20'],
      ['specs.knowledge_threads', false, '2027-06-20'],
      ['specs.arriving_meetings', false, '2027-06-25'],
      // #2219: "Specs in full depth", on for everybody since WLK-5; goes away with the way of before
      ['specs.full_depth', true, '2027-06-25'],
      // NXT-1: what to do in all connected systems, off until the owner turns it on
      ['specs.outside_actions', false, '2027-06-25'],
      ['specs.hosted_model', false, '2027-06-17'],
      ['specs.knowledge_relay', false, '2027-06-20'],
      ['specs.knowledge_connected_sources', false, '2027-06-20'],
      ['specs.knowledge_recordings', false, '2027-06-20'],
      // MCH-7: the screen for programs, off until the owner opens it
      ['cloud.desktop_screen', false, '2027-06-20'],
      // MCH-6: PostgreSQL, MySQL and Redis beside a workspace, off until the owner turns it on
      ['cloud.side_services', false, '2027-06-20'],
      ['studio.enabled', false, '2027-06-20'],
      // LIB-4: off until the owner of the product opens it, and people who check are named
      ['studio.given_projects', false, '2027-06-20'],
      // BAS-1: one for each group of "Studio without gaps"
      ...STUDIO_GAPS_GROUPS.map((group) => [`studio.gaps.${group}`, false, '2027-06-20']),
    ])
    for (const f of ALL.filter((x) => x.killSwitch)) expect([f.key, f.defaultOn]).toEqual([f.key, true])
  })

  test('the gates of step 4', () => {
    const routes = routeGates()
    const channels = channelGates()
    expect(routes.get('workspaces.create')).toEqual(['cloud.workspace.create'])
    expect(SPECS_ROUTE_IDS.length).toBeGreaterThan(10)
    // SAG-01: creating an agent job is also behind its own kill switch; SPC-13: so is starting an export (downloads are
    // not); HND-02: so is Run in cloud (reading and stopping runs are not); SPC-17: an attachment upload is behind
    // OPS-16's cloud.uploads (reading attachments is not); SAG-02: adding knowledge files is behind specs.knowledge; SPC-09:
    // checking links and searching repository paths are behind specs.repo_sync
    const own: Record<string, string | string[]> = {
      // EVR-1: what an organisation allows of messages on phones, and an answer in one (the routes of a person ask the flag themselves)
      'orgs.push.get': 'cloud.push',
      'orgs.push.set': 'cloud.push',
      'orgs.pushMessages.answer': 'cloud.push',
      'specs.agentJobs.create': 'specs.agent_drafting',
      // SAG-09: starting an Ask the agent chat and sending a message (reading, applying and deleting are not)
      'specs.agentChats.create': 'specs.agent_chat',
      // CWK-2: another round of a cloud run (reading and stopping runs are not)
      'specs.cloudRuns.askForChange': 'specs.run_steps',
      'specs.agentChats.send': 'specs.agent_chat',
      // AGT-7: the list of models a chat may name (a chat's model is refused in the route; turns use the default)
      'specs.agentModels.list': 'specs.agent_chat_models',
      // CWK-7: what the words for models stand for (what was chosen by them is read by each kind of work itself)
      'specs.modelWords.get': 'specs.model_words',
      // EVR-3: dictation
      'ai.dictation.get': 'cloud.dictation_languages',
      'ai.dictation.put': 'cloud.dictation_languages',
      'ai.dictation.transcribe': 'cloud.dictation_languages',
      'ai.dictation.model': 'cloud.dictation_languages',
      'ai.dictation.modelFile': 'cloud.dictation_languages',
      // CMP-1: the company map
      'companyMap.answerChanges': 'cloud.company_map',
      'companyMap.answerPaperChanges': 'cloud.company_map',
      'companyMap.askRepair': 'cloud.company_map',
      'companyMap.change': 'cloud.company_map',
      'companyMap.compare': 'cloud.company_map',
      'companyMap.create': 'cloud.company_map',
      'companyMap.decide': 'cloud.company_map',
      'companyMap.decideMany': 'cloud.company_map',
      'companyMap.drafts': 'cloud.company_map',
      'companyMap.events': 'cloud.company_map',
      'companyMap.get': 'cloud.company_map',
      'companyMap.history': 'cloud.company_map',
      'companyMap.list': 'cloud.company_map',
      'companyMap.lookAgain': 'cloud.company_map',
      'companyMap.settings': 'cloud.company_map',
      'companyMap.sourceChanges': 'cloud.company_map',
      'companyMap.paperChanges': 'cloud.company_map',
      'companyMap.try': 'cloud.company_map',
      'companyMap.tryEntry': 'cloud.company_map',
      'companyMapFiles.compare': 'cloud.company_map',
      'companyMapFiles.entries': 'cloud.company_map',
      'companyMapFiles.entry': 'cloud.company_map',
      'companyMapFiles.get': 'cloud.company_map',
      'companyMapFiles.keep': 'cloud.company_map',
      'companyMapFiles.leave': 'cloud.company_map',
      'companyMapFiles.take': 'cloud.company_map',
      'companyMapGraph.find': 'cloud.company_map',
      'companyMapGraph.get': 'cloud.company_map',
      'companyMapGraph.here': 'cloud.company_map',
      'companyMapGraph.parts': 'cloud.company_map',
      'companyMapGraph.place': 'cloud.company_map',
      'companyMapGraph.save': 'cloud.company_map',
      'companyMapGraph.texts': 'cloud.company_map',
      'companyMapGraph.tryLink': 'cloud.company_map',
      // ONE-3: lists without a common number
      'companyMap.draftRuns.answer': 'cloud.company_map',
      'companyMap.draftRuns.get': 'cloud.company_map',
      'companyMap.draftRuns.list': 'cloud.company_map',
      'companyMap.draftRuns.papers': 'cloud.company_map',
      'companyMap.draftRuns.start': 'cloud.company_map',
      'companyMap.draftRuns.stop': 'cloud.company_map',
      'companyMap.leads.count': 'cloud.company_map',
      'companyMap.leads.get': 'cloud.company_map',
      'companyMap.leads.list': 'cloud.company_map',
      'companyMap.match.answer': 'cloud.company_map',
      'companyMap.match.answers': 'cloud.company_map',
      'companyMap.match.back': 'cloud.company_map',
      'companyMap.match.get': 'cloud.company_map',
      'companyMap.match.keep': 'cloud.company_map',
      'companyMap.match.look': 'cloud.company_map',
      'companyMap.match.pairs': 'cloud.company_map',
      'companyMap.match.run': 'cloud.company_map',
      'companyMap.match.stop': 'cloud.company_map',
      'companyMapHome.choose': 'cloud.company_map',
      'companyMapHome.get': 'cloud.company_map',
      'companyMapHome.leave': 'cloud.company_map',
      'companyMapHome.look': 'cloud.company_map',
      'companyMapModels.compare': 'cloud.company_map',
      'companyMapModels.folder': 'cloud.company_map',
      'companyMapModels.list': 'cloud.company_map',
      'companyMapModels.tables': 'cloud.company_map',
      'companyMapModels.take': 'cloud.company_map',
      'companyMapModels.try': 'cloud.company_map',
      'companyMap.quality.add': 'cloud.company_map',
      'companyMap.quality.change': 'cloud.company_map',
      'companyMap.quality.get': 'cloud.company_map',
      'companyMap.quality.letCount': 'cloud.company_map',
      'companyMap.quality.measure': 'cloud.company_map',
      'companyMap.quality.now': 'cloud.company_map',
      'companyMap.quality.questions': 'cloud.company_map',
      'companyMap.quality.remove': 'cloud.company_map',
      'companyMap.quality.stop': 'cloud.company_map',
      'companyMapNotes.ask': 'cloud.company_map',
      'companyMapNotes.decide': 'cloud.company_map',
      'companyMapNotes.known': 'cloud.company_map',
      'companyMapNotes.list': 'cloud.company_map',
      'companyMapNumbers.choose': 'cloud.company_map',
      'companyMapNumbers.list': 'cloud.company_map',
      'companyMapNumbers.ofToken': 'cloud.company_map',
      'companyMapNumbers.value': 'cloud.company_map',
      'companyMapTours.keep': 'cloud.company_map',
      'companyMapTours.list': 'cloud.company_map',
      'companyMapVersions.back': 'cloud.company_map',
      'companyMapVersions.changes': 'cloud.company_map',
      'companyMapVersions.entries': 'cloud.company_map',
      'companyMapVersions.entry': 'cloud.company_map',
      'companyMapVersions.list': 'cloud.company_map',
      'companyMapVersions.uses': 'cloud.company_map',
      'companyMapVersions.values': 'cloud.company_map',
      'companyMapWords.forget': 'cloud.company_map',
      'companyMapWords.list': 'cloud.company_map',
      'companyMapWords.offered': 'cloud.company_map',
      // USE-10: questions to the company map
      'companyMap.ask': 'cloud.company_map',
      'companyMap.ask.forget': 'cloud.company_map',
      'companyMap.ask.forgetAll': 'cloud.company_map',
      'companyMap.ask.questions': 'cloud.company_map',
      'companyMap.ask.start': 'cloud.company_map',
      'companyMap.wrong.again': 'cloud.company_map',
      'companyMap.wrong.get': 'cloud.company_map',
      'companyMap.wrong.list': 'cloud.company_map',
      'companyMap.wrong.propose': 'cloud.company_map',
      'companyMap.wrong.refuse': 'cloud.company_map',
      'companyMap.wrong.said': 'cloud.company_map',
      'companyMap.wrong.say': 'cloud.company_map',
      'companyMap.wrong.takeBack': 'cloud.company_map',
      // EVR-4: a talk with the agent
      'talk.get': 'cloud.voice_talk',
      'talk.put': 'cloud.voice_talk',
      'talk.begin': 'cloud.voice_talk',
      'talk.beat': 'cloud.voice_talk',
      'talk.turn': 'cloud.voice_talk',
      'talk.speech': 'cloud.voice_talk',
      'talk.do': 'cloud.voice_talk',
      // MCH-12: the systems in the company's network
      'network.systems.list': 'cloud.private_network',
      'network.systems.setAccess': 'cloud.private_network',
      'network.systems.uses': 'cloud.private_network',
      // CTL-4: the addresses from which an organisation is reached
      'customerKey.set': 'cloud.customer_keys',
      'customerKey.use': 'cloud.customer_keys',
      'addressList.get': 'cloud.ip_list',
      'addressList.set': 'cloud.ip_list',
      'addressList.refusals': 'cloud.ip_list',
      // CTL-7: the sources that each person signs in to (their own routes ask the service, for each of their organisations)
      'personSources.choose': 'cloud.personal_sign_ins',
      'personSources.endAll': 'cloud.personal_sign_ins',
      'personSources.endOne': 'cloud.personal_sign_ins',
      'personSources.list': 'cloud.personal_sign_ins',
      'personSources.ofWorkspace': 'cloud.personal_sign_ins',
      'personSources.people': 'cloud.personal_sign_ins',
      'personSources.update': 'cloud.personal_sign_ins',
      // CTL-8: a person's own secrets
      'me.secrets.delete': 'cloud.personal_secrets',
      'me.secrets.list': 'cloud.personal_secrets',
      'me.secrets.put': 'cloud.personal_secrets',
      'personalSecrets.end': 'cloud.personal_secrets',
      'personalSecrets.list': 'cloud.personal_secrets',
      'personalSecrets.rules': 'cloud.personal_secrets',
      'personalSecrets.setRules': 'cloud.personal_secrets',
      // SHW-9: the browser's sign-ins for the whole organisation
      'browserSignIns.list': 'cloud.org_sign_ins',
      'browserSignIns.offer': 'cloud.org_sign_ins',
      'browserSignIns.share': 'cloud.org_sign_ins',
      'browserSignIns.uses': 'cloud.org_sign_ins',
      'browserSignIns.renew': 'cloud.org_sign_ins',
      'browserSignIns.end': 'cloud.org_sign_ins',
      'specs.exports.create': 'specs.repo_sync',
      'specs.imports.create': 'specs.repo_sync',
      'specs.imports.apply': 'specs.repo_sync',
      'specs.cloudRuns.create': 'specs.run_in_cloud',
      'specs.attachments.create': 'cloud.uploads',
      // SAG-02: uploads, notes and retries of knowledge files (list, search, download and delete are not)
      'specs.knowledge.org.upload': 'specs.knowledge',
      'specs.knowledge.project.upload': 'specs.knowledge',
      'specs.knowledge.org.checkFiles': 'specs.knowledge',
      'specs.knowledge.project.checkFiles': 'specs.knowledge',
      'specs.knowledge.org.createNote': 'specs.knowledge',
      'specs.knowledge.project.createNote': 'specs.knowledge',
      'specs.knowledge.retry': 'specs.knowledge',
      'specs.knowledge.private.open': 'specs.knowledge',
      'specs.knowledge.private.publish': 'specs.knowledge',
      'specs.knowledge.private.keep': 'specs.knowledge',
      'specs.knowledge.private.copy': 'specs.knowledge',
      'specs.knowledge.unlock': 'specs.knowledge_passwords',
      'specs.knowledge.org.copies.list': 'specs.knowledge_copies',
      'specs.knowledge.project.copies.list': 'specs.knowledge_copies',
      'specs.knowledge.copies.compare': 'specs.knowledge_copies',
      'specs.knowledge.versions.compare': 'specs.source_changes',
      'specs.sources.without': 'specs.source_coverage',
      'specs.knowledge.copies.decide': 'specs.knowledge_copies',
      'specs.knowledge.state.set': 'specs.knowledge_states',
      'specs.knowledge.trust.set': 'specs.knowledge_trust',
      'specs.knowledgeLabels.create': 'specs.knowledge_labels',
      'specs.knowledgeLabels.setOnFile': 'specs.knowledge_labels',
      'specs.knowledge.text': 'specs.knowledge_passages',
      'specs.knowledge.withdrawal.set': 'specs.knowledge_withdrawals',
      'specs.knowledge.owner.set': 'specs.knowledge_owners',
      'specs.knowledgeConnections.owner.set': 'specs.knowledge_owners',
      'specs.sourceQuestions.get': 'specs.knowledge_owners',
      'specs.sourceQuestions.ask': 'specs.knowledge_owners',
      'specs.sourceQuestions.list': 'specs.knowledge_owners',
      'specs.sourceQuestions.takeReply': 'specs.knowledge_owners',
      'specs.knowledge.validity.set': 'specs.knowledge_validity',
      'specs.sources.validity.set': 'specs.knowledge_validity',
      'specs.knowledgeConnections.validity.set': 'specs.knowledge_validity',
      // SRC-9: who looks after a connection
      'specs.knowledgeConnections.lookAfter': 'specs.knowledge_connection_care',
      'specs.knowledgeConnections.states.get': 'specs.knowledge_states',
      'specs.knowledgeConnections.states.set': 'specs.knowledge_states',
      'specs.knowledge.links.workItem.create': 'specs.knowledge',
      'specs.knowledge.links.document.create': 'specs.knowledge',
      // KB-1.3: the inline preview's bytes (the download link is not behind it)
      'specs.knowledge.preview': 'specs.knowledge_previews',
      // KB-3: making a note's document on its first open (a note that has one opens through its document's routes)
      'specs.knowledge.document': 'specs.knowledge_documents',
      // KB-2: making, renaming, moving and deleting a knowledge folder (filing a file is checked in the handlers)
      'specs.knowledge.org.folders.create': 'specs.knowledge_folders',
      'specs.knowledge.project.folders.create': 'specs.knowledge_folders',
      'specs.knowledge.folders.update': 'specs.knowledge_folders',
      'specs.knowledge.folders.delete': 'specs.knowledge_folders',
      'specs.knowledge.tree.createPage': 'specs.knowledge_folders',
      'specs.knowledge.tree.write': 'specs.knowledge_folders',
      'specs.knowledge.tree.move': 'specs.knowledge_folders',
      'specs.knowledge.tree.copy': 'specs.knowledge_folders',
      'specs.knowledge.tree.delete': 'specs.knowledge_folders',
      'specs.knowledge.tree.restore': 'specs.knowledge_folders',
      'specs.knowledge.tree.purge': 'specs.knowledge_folders',
      // IMP-3: the rules of a feature and what a spec's criteria do to them
      'specs.featureRules.list': 'specs.rule_states',
      // RUL-2: a person says that a rule is right
      'specs.featureRules.confirm': 'specs.rule_certainty',
      'specs.featureRules.unconfirm': 'specs.rule_certainty',
      'specs.ruleChanges.list': 'specs.rule_states',
      'specs.ruleChanges.create': 'specs.rule_states',
      'specs.ruleChanges.update': 'specs.rule_states',
      'specs.ruleChanges.delete': 'specs.rule_states',
      // IMP-1: what a spec touches
      'specs.impact.get': 'specs.impact',
      'specs.impact.look': 'specs.impact',
      'specs.impact.mark': 'specs.impact',
      // IMP-4: who calls an API, and the plan of a change that breaks somebody
      'specs.apiCallers.get': 'specs.api_callers',
      'specs.apiCallers.look': 'specs.api_callers',
      'specs.apiCallers.importLog': 'specs.api_callers',
      'specs.apiCallers.deleteLog': 'specs.api_callers',
      'specs.apiCallers.add': 'specs.api_callers',
      'specs.apiCallers.change': 'specs.api_callers',
      'specs.apiCallers.remove': 'specs.api_callers',
      'specs.apiCallers.setPlan': 'specs.api_callers',
      'specs.apiCallers.deletePlan': 'specs.api_callers',
      'specs.impact.apis': 'specs.api_callers',
      // IMP-2: the tests that hold how its rules behave today; the handler asks specs.hold_behavior too
      'specs.impact.hold': 'specs.impact',
      // IMP-6: open specs that change the same
      'specs.overlaps.list': 'specs.overlaps',
      'specs.overlaps.agree': 'specs.overlaps',
      'specs.overlaps.withdraw': 'specs.overlaps',
      'specs.ruleIds.create': 'specs.rule_evidence',
      'specs.sources.codeFiles': 'specs.rule_evidence',
      // RPO-8: new code without a document (the list answers the state `off`)
      'specs.newCode.leaveOut': 'specs.new_code',
      'specs.newCode.putBack': 'specs.new_code',
      'specs.newCode.link': 'specs.new_code',
      'specs.newCode.settings': 'specs.new_code',
      'specs.differences.list': 'specs.drift_differences',
      'specs.differences.counts': 'specs.drift_differences',
      'specs.differences.overview': 'specs.drift_differences',
      'specs.differences.decideTogether': 'specs.drift_differences',
      'specs.differences.checks': 'specs.drift_differences',
      'specs.differences.checksCost': 'specs.drift_differences',
      'specs.differences.switchChecksOn': 'specs.drift_differences',
      'specs.differences.checksNotNow': 'specs.drift_differences',
      'specs.differences.get': 'specs.drift_differences',
      'specs.differences.decide': 'specs.drift_differences',
      'specs.differences.handOver': 'specs.drift_differences',
      'specs.differences.lookAfter': 'specs.drift_differences',
      'specs.differences.lookedAfter': 'specs.drift_differences',
      'specs.differences.reopen': 'specs.drift_differences',
      'specs.differences.work': 'specs.drift_differences',
      'specs.differences.takeTest': 'specs.drift_differences',
      'specs.releaseFixes.makeItem': 'specs.release_fixes',
      'specs.releaseFixes.close': 'specs.release_fixes',
      'specs.releaseFixes.open': 'specs.release_fixes',
      // IMP-5: urgent fixes
      'specs.urgentFixes.list': 'specs.urgent_fixes',
      'specs.urgentFixes.create': 'specs.urgent_fixes',
      'specs.urgentFixes.export': 'specs.urgent_fixes',
      'specs.urgentFixes.settings': 'specs.urgent_fixes',
      'specs.urgentFixes.get': 'specs.urgent_fixes',
      'specs.urgentFixes.update': 'specs.urgent_fixes',
      'specs.urgentFixes.draft': 'specs.urgent_fixes',
      'specs.urgentFixes.close': 'specs.urgent_fixes',
      'specs.urgentFixes.reopen': 'specs.urgent_fixes',
      // SGN-5: requests between projects, reading them too
      'specs.projectRequests.list': 'specs.project_requests',
      'specs.projectRequests.create': 'specs.project_requests',
      'specs.projectRequests.targets': 'specs.project_requests',
      'specs.projectRequests.settings': 'specs.project_requests',
      'specs.projectRequests.get': 'specs.project_requests',
      'specs.projectRequests.update': 'specs.project_requests',
      'specs.projectRequests.withdraw': 'specs.project_requests',
      'specs.projectRequests.accept': 'specs.project_requests',
      'specs.projectRequests.refuse': 'specs.project_requests',
      'specs.projectRequests.move': 'specs.project_requests',
      // SGN-8: somebody who stands in, reading who does too
      'specs.deputies.list': 'specs.deputies',
      'specs.deputies.set': 'specs.deputies',
      'specs.deputies.change': 'specs.deputies',
      'specs.deputies.end': 'specs.deputies',
      // SGN-7: giving a part or changing it (taking it away works without the switch)
      'specs.areas.put': 'specs.areas',
      'specs.programmes.list': 'specs.programmes',
      'specs.programmes.create': 'specs.programmes',
      'specs.programmes.get': 'specs.programmes',
      'specs.programmes.addProject': 'specs.programmes',
      'specs.programmes.removeProject': 'specs.programmes',
      'specs.programmes.ofProject': 'specs.programmes',
      'specs.programmes.publish': 'specs.programmes',
      'specs.programmes.leave': 'specs.programmes',
      'specs.programmeReleases.list': 'specs.programmes',
      'specs.programmeReleases.create': 'specs.programmes',
      'specs.programmeReleases.get': 'specs.programmes',
      'specs.programmeReleases.update': 'specs.programmes',
      'specs.programmeReleases.delete': 'specs.programmes',
      'specs.programmeReleases.leaveOut': 'specs.programmes',
      'specs.programmeReleases.freeze': 'specs.programmes',
      'specs.programmeReleases.export': 'specs.programmes',
      'specs.programmeReleases.ofProject': 'specs.programmes',
      'specs.programmeReleases.name': 'specs.programmes',
      'specs.programmeWeeks.list': 'specs.programmes',
      'specs.programmeWeeks.write': 'specs.programmes',
      'specs.programmeWeeks.get': 'specs.programmes',
      'specs.programmeWeeks.edit': 'specs.programmes',
      'specs.programmeWeeks.send': 'specs.programmes',
      'specs.programmeWeeks.delete': 'specs.programmes',
      // SGN-2: inviting guests and a guest's own routes; the lists and ending an access go on
      'specs.guests.invite': 'specs.guests',
      'specs.guests.resend': 'specs.guests',
      'guest.documents.list': 'specs.guests',
      'guest.documents.get': 'specs.guests',
      'guest.documents.approve': 'specs.guests',
      'guest.documents.withdrawApproval': 'specs.guests',
      'guest.documents.sendBack': 'specs.guests',
      'guest.changeRequests.list': 'specs.guests',
      'guest.changeRequests.get': 'specs.guests',
      'guest.changeRequests.decide': ['specs.guests', 'specs.change_requests'],
      // SRC-1: making, renaming and checking a source of knowledge files (a push is checked in the handler)
      'specs.knowledge.org.sources.create': 'specs.knowledge_sources',
      'specs.knowledge.project.sources.create': 'specs.knowledge_sources',
      'specs.knowledge.sources.update': 'specs.knowledge_sources',
      'specs.knowledge.sources.seen': 'specs.knowledge_sources',
      // SRC-5: Sync now (the schedule and the jobs of a run check the flag themselves)
      'specs.knowledge.sources.sync': 'specs.knowledge_sync',
      'specs.knowledge.sources.retry': 'specs.knowledge_sync',
      // SRC-2: what calls a document system (reading the list, pausing and removing a connection are not behind it)
      // SRC-8: sharing a source with projects, and asking for one (reading both, and taking an ask back, are not behind it)
      'specs.knowledgeShared.projects.change': 'specs.knowledge_shared_sources',
      'specs.knowledgeShared.ask': 'specs.knowledge_shared_sources',
      'specs.knowledgeMail.make': 'specs.knowledge_mail',
      'specs.feedbackMail.make': 'specs.knowledge_mail',
      'specs.knowledgeRemovals.preview': 'specs.knowledge_removals',
      'specs.knowledgeRemovals.create': 'specs.knowledge_removals',
      'specs.knowledgeConnections.create': 'specs.knowledge_connections',
      'specs.knowledgeConnections.update': 'specs.knowledge_connections',
      'specs.knowledgeConnections.check': 'specs.knowledge_connections',
      'specs.knowledgeConnections.setCredential': 'specs.knowledge_connections',
      'specs.knowledgeConnections.resume': 'specs.knowledge_connections',
      // JSY-1.1: what calls Jira or starts a reading (the list and removing are not behind it; the jobs check the flag themselves)
      'specs.trackers.choices': 'specs.trackers',
      'specs.trackers.add': 'specs.trackers',
      'specs.trackers.update': 'specs.trackers',
      'specs.trackers.read': 'specs.trackers',
      // DSI-5: what asks Figma (the list, the pictures, the setting and taking a file away are not behind it; the job checks the flag itself)
      'specs.figma.addFile': 'specs.figma_frames',
      'specs.figma.askFile': 'specs.figma_frames',
      'specs.publishTargets.create': 'specs.publishing',
      'specs.publishTargets.check': 'specs.publishing',
      'specs.publishTargets.setCredential': 'specs.publishing',
      'specs.publication.publish': 'specs.publishing',
      // SRC-3, SRC-4: what a source of a connection reads; the rollout flag is the last to be asked
      'specs.knowledgeConnections.places': ['specs.knowledge_connections', 'specs.knowledge_connected_sources'],
      'specs.knowledgeConnections.findPlace': ['specs.knowledge_connections', 'specs.knowledge_connected_sources'],
      'specs.knowledgeConnections.recount': ['specs.knowledge_sync', 'specs.knowledge_connections', 'specs.knowledge_connected_sources'],
      'specs.knowledgeConnections.createSource': ['specs.knowledge_sync', 'specs.knowledge_connections', 'specs.knowledge_connected_sources'],
      'specs.knowledgeConnections.start': ['specs.knowledge_sync', 'specs.knowledge_connected_sources'],
      // JSY-2.1: making a webhook (turning the sync on is checked in the route, turning it off is always possible; the jobs check the flag themselves)
      'specs.trackerSync.makeWebhook': 'specs.tracker_sync',
      // JSY-2.2: what makes a change in Jira (stopping it is always possible; the jobs check the flag themselves)
      'specs.trackerSending.start': 'specs.tracker_sending',
      'specs.trackerSending.retry': 'specs.tracker_sending',
      'specs.workItems.makeTicket': 'specs.tracker_sending',
      'specs.workItems.retryTicket': 'specs.tracker_sending',
      'specs.workItems.makePlanTickets': 'specs.tracker_sending',
      // SAG-05: the public feedback form's kill switch; a feedback item's file upload is behind cloud.uploads
      'specs.feedback.publicForm': 'specs.feedback_form',
      'specs.feedback.publicSubmit': 'specs.feedback_form',
      // BTN-1: a customer's own application, with a sender's key
      'specs.feedback.send': 'specs.feedback_button',
      'specs.feedback.sendFile': 'specs.feedback_button',
      // BTN-4: the alarms of a monitoring tool
      'specs.feedback.alarm': 'specs.feedback_alarms',
      // FDB-3: the message to the people who wrote
      'specs.themes.tell': 'specs.feedback_told',
      'specs.feedback.addAttachment': 'cloud.uploads',
      // AGT-4.2: a file attached to an Ask the agent question (its own switch specs.agent_chat_attachments is checked in the route)
      'specs.agentChats.createAttachment': 'cloud.uploads',
      // SSK-4: a project's library routes are behind the library's kill switch (Keep mine is not)
      'specs.skills.publish': 'specs.skills_library',
      'specs.skills.libraryList': 'specs.skills_library',
      'specs.skills.addFromLibrary': 'specs.skills_library',
      'specs.skills.updateFromLibrary': 'specs.skills_library',
      'specs.skills.mergeLibrary': 'specs.skills_library',
      // SAG-04: creating, turning on and running an automation (reading, editing, turning off and pausing are not)
      'specs.contracts.create': 'specs.contracts',
      'specs.contracts.update': 'specs.contracts',
      'specs.contracts.replace': 'specs.contracts',
      'specs.automations.create': 'specs.automations',
      'specs.automations.enable': 'specs.automations',
      'specs.automations.runNow': 'specs.automations',
      // AUTO-3: Test on a real record, as Run now (its list of records reads only)
      'specs.automations.test': 'specs.automations',
      // #1118: Add of a recommended automation makes an automation, as create does (the list of what is offered reads only)
      'specs.automations.addRecommended': 'specs.automations',
      // SPC-09: "Check again" and the path picker read GitHub, behind the same switch as SPC-13's exports
      'specs.designDocs.check': 'specs.repo_sync',
      'specs.designDocs.paths': 'specs.repo_sync',
      'specs.designDocs.coverageLeftOut': 'specs.repo_sync',
      // RPO-1: looking up missing links in the project's other repositories
      'specs.designDocs.elsewhere': 'specs.repo_sync',
      // TST-1: every test case route is behind the Tests kill switch
      ...Object.fromEntries(['list', 'create', 'check', 'setPolicy', 'get', 'update', 'freeze', 'delete', 'contents', 'document', 'states', 'compare', 'compareDocument', 'export', 'exportControls'].map((r) => [`specs.releases.${r}`, 'specs.releases'])),
      'specs.testCases.list': 'specs.tests',
      'specs.testCases.create': 'specs.tests',
      'specs.testCases.bulk': 'specs.tests',
      'specs.testCases.criteria': 'specs.tests',
      // WRK-3: the tests at each line of a work item
      'specs.lineTests.list': 'specs.tests',
      'specs.lineTests.change': 'specs.tests',
      // DBR-7: cases from a file of another tool
      'specs.testCases.import': ['specs.test_case_import', 'specs.tests'],
      'specs.testCases.importTools': ['specs.test_case_import', 'specs.tests'],
      'specs.testCaseRules.list': ['specs.test_case_rules', 'specs.tests'],
      'specs.testCaseRules.decide': ['specs.test_case_rules', 'specs.tests'],
      'specs.testCaseRules.find': ['specs.test_case_rules', 'specs.tests'],
      'specs.testCaseRules.ofCase': ['specs.test_case_rules', 'specs.tests'],
      'specs.testCaseRules.link': ['specs.test_case_rules', 'specs.tests'],
      'specs.testCaseRules.unlink': ['specs.test_case_rules', 'specs.tests'],
      'specs.testCases.get': 'specs.tests',
      'specs.testCases.update': 'specs.tests',
      'specs.testCases.delete': 'specs.tests',
      'specs.testCases.history': 'specs.tests',
      'specs.testCases.comments': 'specs.tests',
      'specs.testCases.comment': 'specs.tests',
      'specs.testCases.attachments': 'specs.tests',
      // TST-3: and every test run route
      'specs.testCases.executions': 'specs.tests',
      'specs.testRuns.list': 'specs.tests',
      'specs.testRuns.create': 'specs.tests',
      'specs.testRuns.get': 'specs.tests',
      'specs.testRuns.update': 'specs.tests',
      'specs.testRuns.delete': 'specs.tests',
      'specs.testRuns.addCases': 'specs.tests',
      'specs.testRuns.start': 'specs.tests',
      'specs.testRuns.end': 'specs.tests',
      'specs.testRuns.executions': 'specs.tests',
      'specs.testRuns.assign': 'specs.tests',
      'specs.testRuns.export': 'specs.tests',
      // TST-4.2: Run with agent's start also needs its own kill switch; reading it and Stop do not
      'specs.testRuns.agentRunGet': 'specs.tests',
      'specs.testRuns.agentRun': ['specs.tests', 'specs.tests_agent'],
      'specs.testRuns.agentRunStop': 'specs.tests',
      'specs.testExecutions.attachments': 'specs.tests',
      'specs.testExecutions.get': 'specs.tests',
      'specs.testExecutions.update': 'specs.tests',
      // TST-5: and every bug route
      'specs.testBugs.list': 'specs.tests',
      'specs.testBugs.create': 'specs.tests',
      'specs.testBugs.get': 'specs.tests',
      'specs.testBugs.update': 'specs.tests',
      'specs.testBugs.delete': 'specs.tests',
      'specs.testBugs.linkWorkItem': 'specs.tests',
      'specs.testBugs.unlinkWorkItem': 'specs.tests',
      'specs.testBugs.history': 'specs.tests',
      'specs.testBugs.comments': 'specs.tests',
      'specs.testBugs.comment': 'specs.tests',
      'specs.testBugs.attachments': 'specs.tests',
      // TST-7: Create regression test
      'specs.testBugs.regressionCase': 'specs.tests',
      // #793: the test agent's test accounts (the project settings' Test accounts tab)
      'specs.testAccounts.get': 'specs.tests',
      'specs.testAccounts.file': 'specs.tests',
      'specs.testAccounts.approve': 'specs.tests',
      'specs.testAccounts.revoke': 'specs.tests',
      'specs.testAccounts.setSecret': 'specs.tests',
      'specs.testAccounts.deleteSecret': 'specs.tests',
      // RPL-2: entering and deleting a rehearsal (reading them is not behind it)
      'specs.rehearsals.create': 'specs.data_migration',
      'specs.rehearsals.delete': 'specs.data_migration',
      // DSI-4: the lists answer enabled: false instead
      'specs.terms.create': 'specs.terms',
      'specs.terms.update': 'specs.terms',
      'specs.terms.delete': 'specs.terms',
      'specs.terms.meanings': 'specs.terms',
      // JSY-5: every change but removing; the entries stay readable
      'specs.pastVersions.add': 'specs.past_versions',
      'specs.pastVersions.read': 'specs.past_versions',
      'specs.pastVersions.fromSource': 'specs.past_versions',
      'specs.pastVersions.confirm': 'specs.past_versions',
      'specs.pastVersions.table': 'specs.past_versions',
      'specs.standards.settings': 'specs.company_standards',
      'specs.standards.add': 'specs.company_standards',
      'specs.standards.update': 'specs.company_standards',
      'specs.standards.updateRule': 'specs.company_standards',
      'specs.standards.check': 'specs.company_standards',
      'specs.standards.setKinds': 'specs.company_standards',
      'specs.standards.ask': 'specs.company_standards',
      'specs.standards.decide': 'specs.company_standards',
      'specs.repositoryTemplates.create': 'specs.repository_templates',
      'specs.repositoryTemplates.update': 'specs.repository_templates',
      'specs.repositoryTemplates.rule': 'specs.repository_templates',
      'specs.repositoryCreations.check': 'specs.repository_templates',
      'specs.repositoryCreations.create': 'specs.repository_templates',
      'specs.repositoryCreations.connect': 'specs.repository_templates',
      'specs.parity.create': 'specs.parity',
      'specs.parity.update': 'specs.parity',
      'specs.parity.delete': 'specs.parity',
      'specs.parity.pair': 'specs.parity',
      'specs.parity.prove': 'specs.parity',
      'specs.parity.decide': 'specs.parity',
      'specs.parity.second': 'specs.parity',
      'specs.parity.proposals': 'specs.parity',
      'specs.parity.undo': 'specs.parity',
      'specs.cutover.create': 'specs.cutover',
      'specs.cutover.update': 'specs.cutover',
      'specs.cutover.delete': 'specs.cutover',
      'specs.cutover.addStep': 'specs.cutover',
      'specs.cutover.updateStep': 'specs.cutover',
      'specs.cutover.deleteStep': 'specs.cutover',
      'specs.cutover.acceptProposal': 'specs.cutover',
      'specs.cutover.dropProposal': 'specs.cutover',
      'specs.cutover.startRun': 'specs.cutover',
      'specs.cutover.act': 'specs.cutover',
      // IMP-8: reading what was measured goes on with it off
      'specs.measurements.import': 'specs.measurements',
      'specs.measurements.delete': 'specs.measurements',
      'specs.measurements.suggest': 'specs.measurements',
      'specs.shared.publish': 'specs.shared_requirements',
      'specs.shared.withdraw': 'specs.shared_requirements',
      'specs.shared.insert': 'specs.shared_requirements',
      'specs.shared.answer': 'specs.shared_requirements',
      // IMP-9: reading the inventory and the upgrades goes on with it off
      'specs.platform.read': 'specs.platform_upgrades',
      'specs.platform.risk': 'specs.platform_upgrades',
      'specs.platform.upgrades.create': 'specs.platform_upgrades',
      'specs.platform.upgrades.update': 'specs.platform_upgrades',
      'specs.platform.upgrades.delete': 'specs.platform_upgrades',
      'specs.platform.upgrades.compare': 'specs.platform_upgrades',
      'specs.platform.upgrades.say': 'specs.platform_upgrades',
      'specs.signing.start': 'specs.signatures',
      'specs.signing.sign': 'specs.signatures',
      'guest.documents.startSigning': 'specs.signatures',
      'specs.parityRuns.import': 'specs.parity_runs',
      'specs.parityRuns.delete': 'specs.parity_runs',
      'specs.parityRuns.decide': 'specs.parity_runs',
      'specs.parityRuns.addRule': 'specs.parity_runs',
      'specs.parityRuns.changeRule': 'specs.parity_runs',
      'specs.parityRuns.deleteRule': 'specs.parity_runs',
      'specs.parityRuns.setGoal': 'specs.parity_runs',
      'specs.retirement.plan': 'specs.feature_retirement',
      'specs.retirement.change': 'specs.feature_retirement',
      'specs.retirement.withdraw': 'specs.feature_retirement',
      'specs.retirement.decide': 'specs.feature_retirement',
      'specs.retirement.decideWork': 'specs.feature_retirement',
      'specs.retirement.makeItems': 'specs.feature_retirement',
      'specs.closing.start': 'specs.closing',
      'specs.closing.addPoint': 'specs.closing',
      'specs.closing.updatePoint': 'specs.closing',
      'specs.closing.deletePoint': 'specs.closing',
      'specs.closing.prove': 'specs.closing',
      'specs.closing.confirm': 'specs.closing',
      'specs.closing.makeItems': 'specs.closing',
      'specs.closing.acceptProposal': 'specs.closing',
      'specs.closing.dropProposal': 'specs.closing',
      'specs.closing.close': 'specs.closing',
      'specs.closing.addDate': 'specs.closing',
      'specs.closing.updateDate': 'specs.closing',
      'specs.closing.deleteDate': 'specs.closing',
      'specs.closing.doneDate': 'specs.closing',
      'specs.closing.confirmDate': 'specs.closing',
      'specs.productMerges.create': 'specs.product_merge',
      'specs.productMerges.update': 'specs.product_merge',
      'specs.productMerges.delete': 'specs.product_merge',
      'specs.productMerges.updateRow': 'specs.product_merge',
      'specs.productMerges.choose': 'specs.product_merge',
      'specs.productMerges.join': 'specs.product_merge',
      'specs.productMerges.split': 'specs.product_merge',
      'specs.productMerges.answer': 'specs.product_merge',
      'specs.productMerges.make': 'specs.product_merge',
      'specs.contents.addFolder': 'specs.folders',
      'specs.contents.changeFolder': 'specs.folders',
      'specs.contents.deleteFolder': 'specs.folders',
      'specs.contents.move': 'specs.folders',
      'specs.contents.arrange': 'specs.folders',
      'specs.places.add': 'specs.places',
      'specs.places.change': 'specs.places',
      'specs.places.rename': 'specs.places',
      'specs.places.delete': 'specs.places',
      'specs.places.set': 'specs.places',
      'specs.places.undo': 'specs.places',
      'specs.places.answerStep': 'specs.places',
      'specs.transition.addStep': 'specs.transition',
      'specs.transition.updateStep': 'specs.transition',
      'specs.transition.deleteStep': 'specs.transition',
      'specs.transition.set': 'specs.transition',
      'specs.transition.makeSpec': 'specs.transition',
      'specs.transition.addRecord': 'specs.transition',
      'specs.transition.updateRecord': 'specs.transition',
      'specs.transition.deleteRecord': 'specs.transition',
      'specs.orgTerms.create': 'specs.terms',
      'specs.orgTerms.update': 'specs.terms',
      'specs.orgTerms.delete': 'specs.terms',
      // SCP-5: the list answers enabled: false instead
      'specs.quality.create': 'specs.quality_targets',
      'specs.quality.put': 'specs.quality_targets',
      'specs.quality.reset': 'specs.quality_targets',
      'specs.controls.check': 'specs.controls',
      'specs.controlProofs.create': 'specs.controls',
      'specs.controlProofs.update': 'specs.controls',
      'specs.controlProofs.delete': 'specs.controls',
      'specs.controlLists.use': 'specs.controls',
      'specs.controlLists.leave': 'specs.controls',
      'specs.controlLists.create': 'specs.controls',
      'specs.controlLists.delete': 'specs.controls',
      // SCP-12: the two lists answer enabled: false instead
      'specs.ownTopics.create': 'specs.missing_topics',
      'specs.ownTopics.put': 'specs.missing_topics',
      'specs.ownTopics.delete': 'specs.missing_topics',
      'specs.topics.setSystems': 'specs.missing_topics',
      'specs.topics.exclude': 'specs.missing_topics',
      'specs.topics.include': 'specs.missing_topics',
      'specs.topics.setPoint': 'specs.missing_topics',
      // SCP-10: reading the list answers enabled: false instead
      'specs.variants.put': 'specs.variants',
      // SCP-11: reading the board answers enabled: false instead
      'specs.scope.set': 'specs.scope',
      'specs.scope.setPlan': 'specs.scope',
      'specs.scope.cut': 'specs.scope',
      'specs.scope.setSettings': 'specs.scope',
      'specs.goals.decide': 'specs.goals',
      'specs.goals.explain': 'specs.goals',
      'specs.goals.decideWork': 'specs.goals',
      'specs.questionSets.list': 'specs.question_sets',
      'specs.questionSets.create': 'specs.question_sets',
      'specs.questionSets.send': 'specs.question_sets',
      'specs.questionSets.get': 'specs.question_sets',
      'specs.questionSets.save': 'specs.question_sets',
      'specs.questionSets.delete': 'specs.question_sets',
      'specs.questionSets.close': 'specs.question_sets',
      'specs.questionSets.until': 'specs.question_sets',
      'specs.questionSets.addPerson': 'specs.question_sets',
      'specs.questionSets.removePerson': 'specs.question_sets',
      'specs.questionSets.remind': 'specs.question_sets',
      'specs.questionAnswers.list': 'specs.question_sets',
      'specs.questionAnswers.settle': 'specs.question_sets',
      'specs.questionSets.mine': 'specs.question_sets',
      'specs.questionSets.answer': 'specs.question_sets',
      'guest.questionSets.list': ['specs.guests', 'specs.question_sets'],
      'guest.questionSets.get': ['specs.guests', 'specs.question_sets'],
      'guest.questionSets.answer': ['specs.guests', 'specs.question_sets'],
      'specs.demandLists.create': 'specs.demands',
      'specs.demandLists.update': 'specs.demands',
      'specs.demandLists.delete': 'specs.demands',
      'specs.demandLists.newEdition': 'specs.demands',
      'specs.demandLists.setPeople': 'specs.contract_scope',
      'specs.contractScope.mark': 'specs.contract_scope',
      'specs.demandSections.read': 'specs.demands',
      'specs.demands.create': 'specs.demands',
      'specs.demands.update': 'specs.demands',
      'specs.demands.decide': 'specs.demands',
      'specs.demands.changeMany': 'specs.demands',
      'specs.demandLinks.create': 'specs.demands',
      'specs.demandLinks.delete': 'specs.demands',
      'specs.demandLinks.decide': 'specs.demands',
      // SCP-8: writing and deciding a theme's business case (reading them is not behind it)
      'specs.ruleWhy.get': 'specs.rule_why',
      'specs.ruleWhy.ask': 'specs.rule_why',
      'specs.ruleWhy.keep': 'specs.rule_why',
      'specs.meetings.get': 'specs.meeting_points',
      'specs.meetings.read': 'specs.meeting_points',
      'specs.meetings.update': 'specs.meeting_points',
      'specs.meetings.suggest': 'specs.meeting_points',
      'specs.meetings.cases': ['specs.meeting_points', 'specs.full_depth'],
      'specs.meetings.answer': ['specs.meeting_points', 'specs.full_depth'],
      'specs.meetings.ask': ['specs.meeting_points', 'specs.full_depth'],
      'specs.ruleChecks.progress': 'specs.rule_checks',
      'specs.ruleChecks.send': 'specs.rule_checks',
      'specs.ruleChecks.areas': 'specs.rule_checks',
      'specs.ruleChecks.rules': 'specs.rule_checks',
      'specs.ruleChecks.passOn': 'specs.rule_checks',
      'specs.ruleChecks.mine': 'specs.rule_checks',
      'specs.ruleChecks.answer': 'specs.rule_checks',
      'specs.openPoints.suggestWording': 'specs.rule_decisions',
      // IMP-7: the test of what is kept on purpose; deciding asks for its own switch in the handler
      'specs.openPoints.holdTest': 'specs.oddities',
      // a rule's bug asks for specs.rule_decisions in the handler, an oddity's for specs.oddities
      'specs.openPoints.fileBug': 'specs.open_points',
      'specs.openPoints.list': 'specs.open_points',
      'specs.openPoints.create': 'specs.open_points',
      'specs.openPoints.get': 'specs.open_points',
      'specs.openPoints.update': 'specs.open_points',
      'specs.openPoints.decide': 'specs.open_points',
      'specs.openPoints.log': 'specs.open_points',
      'specs.openPoints.comment': 'specs.open_points',
      'specs.openPoints.link': 'specs.open_points',
      'specs.openPoints.unlink': 'specs.open_points',
      // SCP-3: writing and deciding change requests (reading and exporting them is not behind it)
      'specs.changeRequests.create': 'specs.change_requests',
      'specs.changeRequests.update': 'specs.change_requests',
      'specs.changeRequests.delete': 'specs.change_requests',
      'specs.changeRequests.send': 'specs.change_requests',
      'specs.changeRequests.takeBack': 'specs.change_requests',
      'specs.changeRequests.decide': 'specs.change_requests',
      'specs.changeRequests.finish': 'specs.change_requests',
      'specs.changeRequests.copy': 'specs.change_requests',
      'specs.changeRequests.settings': 'specs.change_requests',
      'specs.themeCases.save': 'specs.theme_cases',
      'specs.themeCases.remove': 'specs.theme_cases',
      'specs.themeCases.decide': 'specs.theme_cases',
      'specs.themeCases.result': 'specs.theme_cases',
      // DBR-4: the uses of a table or a routine come from the graphs that the switch deletes
      'specs.codeUses.get': 'cloud.code_graph',
      'specs.codeUses.start': 'cloud.code_graph',
      ...Object.fromEntries(['list', 'check', 'create', 'candidates', 'get', 'import', 'remove', 'flags', 'flagReads'].map((id) => [`specs.configTables.${id}`, 'specs.config_tables'])),
      ...Object.fromEntries(['get', 'look', 'keep', 'checkList', 'importList', 'removeList'].map((id) => [`specs.unusedCode.${id}`, 'specs.unused_code'])),
      // DBR-6: what is worked out of a plan of batch jobs stops alone too
      ...Object.fromEntries(['jobs', 'jobsCode', 'jobsDocument', 'jobsMeasurements'].map((id) => [`specs.configTables.${id}`, ['specs.config_tables', 'specs.job_plans']])),
      // DBR-10: everything that writes or runs; reading and deleting go on
      ...Object.fromEntries(['create', 'update', 'addScreen', 'updateScreen', 'acceptScreen', 'addTry', 'addNote', 'updateNote', 'writeDocument'].map((id) => [`specs.lostPrograms.${id}`, 'specs.lost_programs'])),
      // the agent's session is an agent run too
      'specs.lostPrograms.startSession': ['specs.lost_programs', 'specs.tests_agent'],
      // CIX-5: a folder choice; reading the folders goes on
      'specs.codeRules.set': 'specs.code_rules',
      'specs.codeAreas.set': 'specs.code_areas',
      'specs.codePage.set': 'specs.code_files',
      'specs.recovery.create': 'specs.recovery_runs',
      'specs.recovery.setBudget': 'specs.recovery_runs',
      'specs.recovery.setModel': ['specs.recovery_runs', 'specs.full_depth'],
      'specs.recovery.start': 'specs.recovery_runs',
      'specs.recovery.pause': 'specs.recovery_runs',
      'specs.recovery.continue': 'specs.recovery_runs',
      'specs.recovery.stop': 'specs.recovery_runs',
      'specs.recovery.updateArea': 'specs.recovery_runs',
      'specs.recovery.splitArea': 'specs.recovery_runs',
      'specs.recovery.mergeAreas': 'specs.recovery_runs',
      // WHL-2: the tree of a run
      'specs.recovery.tree.change': ['specs.recovery_runs', 'specs.full_depth'],
      'specs.recovery.tree.undo': ['specs.recovery_runs', 'specs.full_depth'],
      'specs.recovery.tree.ask': ['specs.recovery_runs', 'specs.full_depth'],
      'specs.recovery.tree.answer': ['specs.recovery_runs', 'specs.full_depth'],
      'specs.recovery.tree.approve': ['specs.recovery_runs', 'specs.full_depth'],
      'specs.recovery.work.get': 'specs.full_depth',
      'specs.recovery.work.pages': 'specs.full_depth',
      // DPH-8: a page of an attached PDF as a picture
      'specs.agentChats.attachmentPage': 'specs.full_depth',
      'specs.recovery.report.get': 'specs.full_depth',
      'specs.recovery.report.decide': 'specs.full_depth',
      'specs.recovery.report.ask': 'specs.full_depth',
      'specs.recovery.report.order': 'specs.full_depth',
      'specs.recovery.report.change': 'specs.full_depth',
      'specs.recovery.report.weigh': ['specs.recovery_runs', 'specs.full_depth'],
      'specs.forks.set': 'specs.product_forks',
      'specs.forks.compare': 'specs.product_forks',
      'specs.forks.start': 'specs.product_forks',
      'specs.forks.stop': 'specs.product_forks',
      'specs.forks.suggest': 'specs.product_forks',
      'specs.rechecks.create': 'specs.feature_rechecks',
      'specs.rechecks.start': 'specs.feature_rechecks',
      'specs.rechecks.stop': 'specs.feature_rechecks',
      'specs.rechecks.settle': 'specs.feature_rechecks',
      'specs.rechecks.takeLines': 'specs.feature_rechecks',
      'specs.secondLook.start': 'specs.second_look',
      'specs.secondLook.take': 'specs.second_look',
      // RPO-12: who an owner is; the answers are empty without it
      'specs.codeOwners.read': 'specs.code_owners',
      'specs.codeOwners.setPeople': 'specs.code_owners',
      // RPO-16: what there is can be read and downloaded without it
      'specs.comparisons.look': 'specs.compare_systems',
      'specs.comparisons.answer': 'specs.compare_systems',
      'specs.comparisons.delete': 'specs.compare_systems',
      'specs.comparisons.removeFeature': 'specs.compare_systems',
      'specs.comparisons.compare': 'specs.compare_systems',
      'specs.oldSpecs.create': 'specs.old_specs',
      'specs.oldSpecs.start': 'specs.old_specs',
      'specs.oldSpecs.decide': 'specs.old_specs',
      // PAS-2: taking back stays when the switch is off
      ...Object.fromEntries(['start', 'correct', 'takeOver', 'makeItems'].map((id) => [`specs.pastWork.${id}`, 'specs.full_depth'])),
      // DGN-5: the page of a feature that nobody designed yet
      'specs.featureDesigns.place': 'specs.full_depth',
      'specs.featureDesigns.begin': 'specs.full_depth',
      'specs.ruleReasons.compare': 'specs.full_depth',
      'specs.ruleReasons.decide': 'specs.full_depth',
      'specs.codeSorts.create': 'specs.code_sorts',
      'specs.codeSorts.start': 'specs.code_sorts',
      'specs.codeSorts.decide': 'specs.code_sorts',
      'specs.ruleVerdicts.decide': 'specs.rule_verdicts',
      'specs.ruleSamples.get': 'specs.rule_samples',
      'specs.ruleSamples.plan': 'specs.rule_samples',
      'specs.ruleSamples.create': 'specs.rule_samples',
      'specs.ruleSamples.update': 'specs.rule_samples',
      'specs.ruleSamples.next': 'specs.rule_samples',
      'specs.ruleSamples.grade': 'specs.rule_samples',
      'specs.ruleSamples.rules': 'specs.rule_samples',
      'specs.oldSystemFiles.publish': 'specs.old_system_files',
      'specs.valueChanges.list': 'specs.full_depth',
      'specs.valueChanges.get': 'specs.full_depth',
      'specs.valueChanges.change': 'specs.full_depth',
      'specs.valueChanges.flag': 'specs.full_depth',
      'specs.valueChanges.other': 'specs.full_depth',
      'specs.valueChanges.item': 'specs.full_depth',
      'specs.wordChanges.look': 'specs.word_changes',
      'specs.wordChanges.create': 'specs.word_changes',
      'specs.wordChanges.make': 'specs.word_changes',
      'specs.wordChanges.put': 'specs.word_changes',
      'specs.wordChanges.follow': 'specs.word_changes',
      'specs.wordChanges.decide': 'specs.word_changes',
      'specs.testRuns.importResults': 'specs.rule_tests',
      'specs.testRuns.exportCases': 'specs.rule_tests',
      'specs.testAccounts.environments': 'specs.rule_tests',
      'specs.aiTestSets.list': 'specs.tests',
      'specs.aiTestSets.import': ['specs.tests', 'specs.ai_features'],
      'specs.aiTestSets.get': 'specs.tests',
      'specs.aiTestSets.rename': ['specs.tests', 'specs.ai_features'],
      'specs.aiTestSets.remove': 'specs.tests',
      'specs.aiTestSets.cases': 'specs.tests',
      'specs.aiTestSets.export': 'specs.tests',
      'specs.aiTestSets.importResult': ['specs.tests', 'specs.ai_features'],
      'specs.aiTestSets.count': ['specs.tests', 'specs.ai_features'],
      'specs.aiTestSets.removeResult': 'specs.tests',
      'specs.expertInterviews.list': 'specs.expert_interviews',
      'specs.expertInterviews.start': 'specs.expert_interviews',
      'specs.expertInterviews.get': 'specs.expert_interviews',
      'specs.expertInterviews.write': 'specs.expert_interviews',
      'specs.expertInterviews.state': 'specs.expert_interviews',
      'specs.expertInterviews.read': 'specs.expert_interviews',
      'specs.expertInterviews.pass': 'specs.expert_interviews',
      'specs.expertInterviews.place': 'specs.expert_interviews',
      'specs.expertQuestions.mine': 'specs.expert_interviews',
      'specs.expertQuestions.answer': 'specs.expert_interviews',
      'specs.expertQuestions.decide': 'specs.expert_interviews',
      // SGN-3: new files and templates (a made file can be downloaded and a template taken away without it)
      'specs.documentFiles.createForDocument': 'specs.document_files',
      'specs.documentFiles.create': 'specs.document_files',
      'specs.wordTemplate.put': 'specs.document_files',
      // DBR-1.2: new exports and comparisons (what is there can be read and deleted without it)
      'specs.codeImports.create': 'specs.code_imports',
      'specs.codeImports.addVersion': 'specs.code_imports',
      'specs.codeImports.compare': 'specs.code_imports',
      // RPO-17: new uploads of code (what is there can be read, compared and deleted without it)
      'specs.codeUploads.create': 'specs.code_uploads',
      'specs.codeUploads.addVersion': 'specs.code_uploads',
      'specs.codeUploads.part': 'specs.code_uploads',
      'specs.codeUploads.complete': 'specs.code_uploads',
      // OLD-8: making test data and using it (reading, downloading and deleting it is not behind it)
      'specs.testData.create': 'specs.test_data',
      'specs.testData.setPlan': 'specs.test_data',
      'specs.testData.decide': 'specs.test_data',
      'specs.testData.keep': 'specs.test_data',
      'specs.testData.update': 'specs.test_data',
      'specs.testData.setOfCase': 'specs.test_data',
      'specs.drawings.create': 'specs.drawings',
      'specs.drawings.update': 'specs.drawings',
      'specs.drawings.addVersion': 'specs.drawings',
      'specs.drawings.keep': 'specs.drawings',
      'specs.drawings.comment': 'specs.drawings',
      'specs.drawings.changeComment': 'specs.drawings',
      'specs.summaries.confirm': 'specs.one_page_summaries',
      'specs.returnedFiles.read': 'specs.returned_files',
      'specs.returnedFiles.add': 'specs.returned_files',
      // DRD-8: changing what is known of a file's pictures (reading it is not behind it)
      'specs.knowledge.pictures.describe': 'specs.knowledge_drawings',
      'specs.knowledge.pictures.confirm': 'specs.knowledge_drawings',
      'specs.knowledge.pictures.forget': 'specs.knowledge_drawings',
      // DRD-5: correcting the text of a scanned page (reading it is not behind it)
      'specs.knowledge.pages.correct': 'specs.knowledge_scans',
      // DPH-3: changing the list of cases and what was said about one (reading them is not behind it)
      ...Object.fromEntries(['requirementCases.put', 'requirementCases.reset', 'orgRequirementCases.put', 'orgRequirementCases.reset', 'caseStates.put'].map((id) => [`specs.${id}`, 'specs.full_depth'])),
      // EAS-1: how complete each feature is (the list of them is there without)
      'specs.features.next': 'specs.full_depth',
      ...Object.fromEntries(['list', 'join', 'takeBack'].map((id) => [`specs.featurePairs.${id}`, 'specs.full_depth'])),
      'specs.features.numbers': 'specs.full_depth',
      // DGN-4: the features on the map (the map itself is there without)
      ...Object.fromEntries(['get', 'about', 'place'].map((id) => [`specs.mapFeatures.${id}`, 'specs.full_depth'])),
      // BIG-2: the pages that an agent wrote and that wait for a person
      ...Object.fromEntries(['ofChat', 'ofRun', 'get', 'getOfRun'].map((id) => [`specs.pagesToTake.${id}`, 'specs.full_depth'])),
      ...Object.fromEntries(['create', 'get', 'again', 'undo'].map((id) => [`specs.pageTakes.${id}`, 'specs.full_depth'])),
      ...Object.fromEntries(['list', 'people', 'send', 'get', 'take'].map((id) => [`specs.sentPages.${id}`, 'specs.full_depth'])),
      // SOU-2: the flags of a page that an agent proposes, and deciding one (the comments they become are there without)
      'specs.flags.proposed': 'specs.full_depth',
      'specs.flags.decide': 'specs.full_depth',
      // EAS-5: one search with a tab for each kind; the code by the same switches as the agent's own search of it
      'specs.search.everywhere': 'specs.full_depth',
      'specs.search.code': ['specs.open_repository', 'specs.search_all_code', 'specs.full_depth'],
      // SWI-1: answering an offer (nothing is offered while it is off, and reading says so)
      'specs.automations.answerOffer': 'specs.full_depth',
      'specs.automations.tryOffer': 'specs.full_depth',
      'specs.automations.closeOffer': 'specs.full_depth',
      // TIM-4: who is busy, asking for a workspace, and changing a question that waits in line (nothing waits there while it is off)
      'workspaces.line': 'specs.full_depth',
      'workspaces.line.ask': 'specs.full_depth',
      'specs.projects.workspaceLine': 'specs.full_depth',
      'specs.agentChats.changeWaiting': 'specs.full_depth',
      // NXT-2: what was answered before stays readable
      // NXT-1: a person takes their own account away while the switch is off too
      ...Object.fromEntries(['lists', 'look', 'get', 'leaveOut', 'approve', 'change', 'again', 'back'].map((id) => [`specs.outsideActions.${id}`, 'specs.outside_actions'])),
      'specs.outsideActionKinds.get': 'specs.outside_actions',
      'specs.outsideActionKinds.set': 'specs.outside_actions',
      'specs.outsideActionAccounts.list': 'specs.outside_actions',
      'specs.outsideActionAccounts.set': 'specs.outside_actions',
      'specs.severalAnswers.offer': 'specs.several_answers',
      'specs.severalAnswers.again': 'specs.several_answers',
    }
    // in the registry's order: a switch of the cloud comes before the one of Specs
    const before: string[] = ['cloud.code_graph']
    for (const id of SPECS_ROUTE_IDS) {
      const others = own[id] ? [own[id]].flat() : []
      expect(routes.get(id) as string[] | undefined).toEqual([...others.filter((key) => before.includes(key)), 'specs.enabled', ...others.filter((key) => !before.includes(key))])
    }
    expect(routes.get('fileTransfers.create')).toEqual(['cloud.uploads'])
    // MCH-9: the organisation's own machines (their programs are refused in the service)
    for (const id of routes.keys()) if (id.startsWith('machines.')) expect(routes.get(id)).toEqual(['cloud.own_machines'])
    // MCH-10: that one is open while either of two switches is on, which the handler asks
    expect(routes.has('workspaces.places')).toBe(false)
    // SAG-07: Rebuild index is behind the code index's kill switch
    for (const id of ['repositoryRights.closed', 'repositoryRights.look', 'repositoryRights.mine', 'workspaces.access.allow']) expect(routes.get(id)).toEqual(['cloud.repository_rights'])
    expect(routes.get('workspaces.codeIndex.rebuild')).toEqual(['specs.code_index'])
    // SGN-9: passing on, its lists too
    for (const id of ['handover.org.people', 'handover.org.things', 'handover.org.passOn', 'handover.project.people', 'handover.project.things', 'handover.project.passOn', 'handover.requests.list', 'handover.requests.answer']) {
      expect(routes.get(id)).toEqual(['specs.handover'])
    }
    // SAG-03: publishing and installing library skills are behind the Skills Library's kill switch (browsing, review,
    // deprecation and uninstalling are not; the lists answer revision `disabled` instead)
    for (const id of ['skills.library.publish', 'skills.library.publishFromWorkspace', 'skills.library.workspaceInstall', 'skills.library.meInstall']) {
      expect(routes.get(id)).toEqual(['specs.skills_library'])
    }
    // SCN-1: every route of the page Security
    for (const id of routes.keys()) if (id.startsWith('security.')) expect(routes.get(id)).toEqual(['cloud.findings'])
    // SCN-2: every route of the page Searches
    for (const id of routes.keys()) if (id.startsWith('codeSearches.')) expect(routes.get(id)).toEqual(['cloud.weakness_search'])
    for (const id of routes.keys()) if (id.startsWith('incidents.')) expect(routes.get(id)).toEqual(['cloud.incident_agent'])
    // SCN-6: every route of the page Attack test
    for (const id of routes.keys()) if (id.startsWith('attackTests.')) expect(routes.get(id)).toEqual(['cloud.attack_tests'])
    // SCN-7: every route of "Copied from public code?" (what a runner asks answers "not on" by itself)
    for (const id of routes.keys()) if (id.startsWith('publicCode.')) expect(routes.get(id)).toEqual(['cloud.public_code_check'])
    // DOR-4: every route of the page Chat programs, and what a chat program tells
    // AUT-8: a workstream lives in a channel only while both are on
    for (const id of routes.keys()) if (id.startsWith('chatPrograms.')) expect([id, routes.get(id)]).toEqual([id, /Home$|homes$|workstreams$/.test(id) ? ['cloud.chat_programs', 'cloud.workstream_goal'] : ['cloud.chat_programs']])
    // STU-1: every route of Studio
    // CMP-5: what a project takes from the company map and gives to it needs both, and the map's switch stands before Studio's
    const ofMap = Object.keys(STUDIO_COMPANY_MAP_ROUTES)
    for (const id of ofMap) expect([id, routes.get(id)]).toEqual([id, ['cloud.company_map', 'studio.enabled']])
    for (const id of STUDIO_ROUTE_IDS) if (!ofMap.includes(id)) expect(routes.get(id)?.[0]).toBe('studio.enabled')
    // LIB-1: what is noted about agents is behind its own switch beside it
    for (const id of routes.keys()) if (id.startsWith('studio.registry.')) expect(routes.get(id)).toEqual(['studio.enabled', 'studio.gaps.lib'])
    // LIB-4: projects that go to other organisations need a second switch
    expect(STUDIO_ROUTE_IDS.filter((id) => routes.get(id)?.includes('studio.given_projects'))).toEqual(STUDIO_ROUTE_IDS.filter((id) => /^studio\.giv(en|ing)\./.test(id)))
    for (const id of STUDIO_ROUTE_IDS.filter((id) => /^studio\.giv(en|ing)\./.test(id))) expect([...routes.get(id)!].sort()).toEqual(['studio.enabled', 'studio.gaps.lib', 'studio.given_projects'])
    // OBS-5: the page over all Runtimes too
    expect([...routes.keys()].filter((id) => id.startsWith('studio.allRuntimes.')).sort()).toEqual(['studio.allRuntimes.csv', 'studio.allRuntimes.get', 'studio.allRuntimes.use', 'studio.allRuntimes.useFile'])
    for (const id of routes.keys()) if (id.startsWith('studio.allRuntimes.')) expect(routes.get(id)).toEqual(['studio.enabled', 'studio.gaps.obs'])
    // ORG-1, ORG-3 and ORG-4: who sees a project, the units and what is locked in a project are behind a switch of their own; whatever a project shows is not
    const ofAccess = STUDIO_ROUTE_IDS.filter((id) => /^studio\.(access|groups|locks|units)\./.test(id))
    expect(ofAccess.length).toBeGreaterThan(10)
    expect(STUDIO_ROUTE_IDS.filter((id) => routes.get(id)?.includes('studio.gaps.org'))).toEqual(ofAccess)
    for (const id of ['orgs.people.change', 'orgs.people.file', 'orgs.people.get', 'orgs.people.list', 'orgs.people.setShown', 'audit.overview', 'audit.overview.file', 'audit.look', 'audit.look.see', 'audit.look.unsee', 'audit.seal', 'audit.seal.prove']) expect(routes.get(id)).toEqual(['studio.gaps.org'])
    expect([...routes.keys()].filter((id) => !id.startsWith('specs.') && !id.startsWith('studio.')).sort()).toEqual([
      'addressList.get',
      'addressList.refusals',
      'addressList.set',
      'ai.cowork',
      'ai.cowork.models',
      'ai.dictation.get',
      'ai.dictation.model',
      'ai.dictation.modelFile',
      'ai.dictation.put',
      'ai.dictation.transcribe',
      // CLI-8: one list of the chats and threads of a person
      'allWork.answer',
      'allWork.list',
      'allWork.waiting',
      // SCN-6: every route of the page Attack test
      'attackTests.agreement.accept',
      'attackTests.agreement.get',
      'attackTests.get',
      'attackTests.holes',
      'attackTests.list',
      'attackTests.recheck',
      'attackTests.requests',
      'attackTests.start',
      'attackTests.stop',
      'attackTests.targets.add',
      'attackTests.targets.get',
      'attackTests.targets.list',
      'attackTests.targets.place',
      'attackTests.targets.remove',
      'attackTests.targets.verify',
      // SEE-6: what stands above the audit log; the log itself, its export and following it are not gated
      'audit.look',
      'audit.look.see',
      'audit.look.unsee',
      'audit.overview',
      'audit.overview.file',
      'audit.seal',
      'audit.seal.prove',
      // CTL-11: the numbers that show whether it helps
      'benefit.count',
      'benefit.get',
      'benefit.lines',
      'benefit.lines.csv',
      'benefit.peopleShown',
      'benefit.settings.set',
      // SHW-9: the browser's sign-ins for the whole organisation
      'browserSignIns.end',
      'browserSignIns.list',
      'browserSignIns.offer',
      'browserSignIns.renew',
      'browserSignIns.share',
      'browserSignIns.uses',
      // CTL-1: budgets in money (what a runner asks answers "not on" by itself)
      'budgets.answer',
      'budgets.ask',
      'budgets.ask.back',
      'budgets.asks',
      'budgets.chat',
      'budgets.create',
      'budgets.delete',
      'budgets.each',
      'budgets.groups',
      'budgets.groups.create',
      'budgets.groups.delete',
      'budgets.groups.find',
      'budgets.groups.update',
      'budgets.list',
      'budgets.lookedAfter',
      'budgets.mine',
      'budgets.people',
      'budgets.places',
      'budgets.report',
      'budgets.report.csv',
      'budgets.requests',
      'budgets.rule',
      'budgets.rule.set',
      'budgets.several',
      'budgets.several.choose',
      'budgets.update',
      'budgets.use',
      // CLI-5: a chat that goes on in the cloud (what is on its way can be thrown away while it is off)
      'chatMoves.ask',
      'chatMoves.begin',
      'chatMoves.content',
      'chatMoves.finish',
      'chatMoves.get',
      'chatMoves.look',
      'chatMoves.out',
      'chatMoves.part',
      'chatMoves.targets',
      'chatPrograms.check',
      'chatPrograms.claimLink',
      'chatPrograms.connect',
      'chatPrograms.connectHome',
      'chatPrograms.homes',
      'chatPrograms.list',
      'chatPrograms.lookAtLink',
      'chatPrograms.people',
      'chatPrograms.problems',
      'chatPrograms.readRoom',
      'chatPrograms.remove',
      'chatPrograms.removeHome',
      'chatPrograms.rooms',
      'chatPrograms.unlink',
      'chatPrograms.update',
      'chatPrograms.updateHome',
      'chatPrograms.updateRoom',
      'chatPrograms.workstreams',
      // MCH-13: the sign-in to a cloud account
      'cloudSignIns.check',
      'cloudSignIns.create',
      'cloudSignIns.delete',
      'cloudSignIns.list',
      'cloudSignIns.update',
      // WIS-1: the code index of the platform
      'codeIndex.build',
      'codeIndex.get',
      'codeIndex.list',
      'codeIndex.remove',
      'codeIndex.search',
      'codeIndex.update',
      'codeSearches.continue',
      'codeSearches.estimate',
      'codeSearches.get',
      'codeSearches.list',
      'codeSearches.of',
      'codeSearches.settings',
      'codeSearches.start',
      'codeSearches.stop',
      // DOR-9: what comments on pull requests may start
      'commentCommands.repositories.list',
      'commentCommands.repositories.update',
      'companyMap.answerChanges',
      'companyMap.answerPaperChanges',
      'companyMap.ask',
      'companyMap.ask.forget',
      'companyMap.ask.forgetAll',
      'companyMap.ask.questions',
      'companyMap.ask.start',
      'companyMap.askRepair',
      'companyMap.change',
      'companyMap.compare',
      'companyMap.create',
      'companyMap.decide',
      'companyMap.decideMany',
      'companyMap.draftRuns.answer',
      'companyMap.draftRuns.get',
      'companyMap.draftRuns.list',
      'companyMap.draftRuns.papers',
      'companyMap.draftRuns.start',
      'companyMap.draftRuns.stop',
      'companyMap.drafts',
      'companyMap.events',
      'companyMap.get',
      'companyMap.history',
      'companyMap.leads.count',
      'companyMap.leads.get',
      'companyMap.leads.list',
      'companyMap.list',
      'companyMap.lookAgain',
      'companyMap.match.answer',
      'companyMap.match.answers',
      'companyMap.match.back',
      'companyMap.match.get',
      'companyMap.match.keep',
      'companyMap.match.look',
      'companyMap.match.pairs',
      'companyMap.match.run',
      'companyMap.match.stop',
      'companyMap.paperChanges',
      'companyMap.quality.add',
      'companyMap.quality.change',
      'companyMap.quality.get',
      'companyMap.quality.letCount',
      'companyMap.quality.measure',
      'companyMap.quality.now',
      'companyMap.quality.questions',
      'companyMap.quality.remove',
      'companyMap.quality.stop',
      'companyMap.settings',
      'companyMap.sourceChanges',
      'companyMap.try',
      'companyMap.tryEntry',
      'companyMap.wrong.again',
      'companyMap.wrong.get',
      'companyMap.wrong.list',
      'companyMap.wrong.propose',
      'companyMap.wrong.refuse',
      'companyMap.wrong.said',
      'companyMap.wrong.say',
      'companyMap.wrong.takeBack',
      'companyMapFiles.compare',
      'companyMapFiles.entries',
      'companyMapFiles.entry',
      'companyMapFiles.get',
      'companyMapFiles.keep',
      'companyMapFiles.leave',
      'companyMapFiles.take',
      'companyMapGraph.find',
      'companyMapGraph.get',
      'companyMapGraph.here',
      'companyMapGraph.parts',
      'companyMapGraph.place',
      'companyMapGraph.save',
      'companyMapGraph.texts',
      'companyMapGraph.tryLink',
      'companyMapHome.choose',
      'companyMapHome.get',
      'companyMapHome.leave',
      'companyMapHome.look',
      'companyMapModels.compare',
      'companyMapModels.folder',
      'companyMapModels.list',
      'companyMapModels.tables',
      'companyMapModels.take',
      'companyMapModels.try',
      'companyMapNotes.ask',
      'companyMapNotes.decide',
      'companyMapNotes.known',
      'companyMapNotes.list',
      'companyMapNumbers.choose',
      'companyMapNumbers.list',
      'companyMapNumbers.ofToken',
      'companyMapNumbers.value',
      'companyMapTours.keep',
      'companyMapTours.list',
      'companyMapVersions.back',
      'companyMapVersions.changes',
      'companyMapVersions.entries',
      'companyMapVersions.entry',
      'companyMapVersions.list',
      'companyMapVersions.uses',
      'companyMapVersions.values',
      'companyMapWords.forget',
      'companyMapWords.list',
      'companyMapWords.offered',
      // CMP-3: the sources of the company map
      'companySources.apart',
      'companySources.create',
      'companySources.delete',
      'companySources.found',
      'companySources.get',
      'companySources.join',
      'companySources.list',
      'companySources.separate',
      'companySources.table',
      'companySources.tables',
      'companySources.takeIn',
      'companySources.update',
      // WIS-4: databases that a chat can ask
      'computers.list',
      'computers.rules',
      'computers.saveRules',
      'computers.share',
      'customerKey.set',
      'customerKey.use',
      'data.across.get',
      'data.across.ofWorkspace',
      'data.across.sent',
      'data.addNote',
      'data.addSchedule',
      'data.ask',
      'data.askAgain',
      'data.beginMyAccount',
      'data.check',
      'data.create',
      'data.delete',
      'data.deleteMyAccount',
      'data.deleteNote',
      'data.deletePage',
      'data.deleteSchedule',
      'data.estimate',
      'data.get',
      'data.keepPage',
      'data.list',
      'data.notes',
      'data.openPage',
      'data.page',
      'data.pages',
      'data.people',
      'data.places',
      'data.putMyAccount',
      'data.putPerson',
      'data.question',
      'data.questions',
      'data.sendNow',
      'data.table',
      'data.tables',
      'data.tryRows',
      'data.update',
      'data.updateNote',
      'data.updatePage',
      'data.updateSchedule',
      'data.workspaceQuestions',
      'environments.build',
      'environments.builds.get',
      'environments.builds.list',
      'environments.builds.log',
      'environments.builds.stop',
      'environments.choice',
      'environments.compare',
      'environments.create',
      'environments.delete',
      'environments.get',
      'environments.list',
      'environments.ofWorkspace',
      'environments.pin',
      'environments.proposals.create',
      'environments.proposals.delete',
      'environments.proposals.get',
      'environments.proposals.list',
      'environments.proposals.stop',
      'environments.startFresh',
      'environments.unpin',
      'environments.update',
      'environments.workspaces.list',
      'fileTransfers.create',
      'git.signing.add',
      'git.signing.check',
      'git.signing.get',
      'git.signing.remove',
      'git.signing.update',
      // SGN-2: what a guest calls (inviting one is `specs.guests.*`); ending an access and the lists are not gated
      'guest.changeRequests.decide',
      'guest.changeRequests.get',
      'guest.changeRequests.list',
      'guest.documents.approve',
      'guest.documents.get',
      'guest.documents.list',
      'guest.documents.sendBack',
      'guest.documents.startSigning',
      'guest.documents.withdrawApproval',
      'guest.questionSets.answer',
      'guest.questionSets.get',
      'guest.questionSets.list',
      // SGN-9: passing on
      'handover.org.passOn',
      'handover.org.people',
      'handover.org.things',
      'handover.project.passOn',
      'handover.project.people',
      'handover.project.things',
      'handover.requests.answer',
      'handover.requests.list',
      // AUT-6: the agent for alerts and incidents
      'incidents.agents.add',
      'incidents.agents.change',
      'incidents.agents.choices',
      'incidents.agents.list',
      'incidents.agents.remove',
      'incidents.agents.test',
      'incidents.draft.make',
      'incidents.draft.save',
      'incidents.get',
      'incidents.list',
      'incidents.look',
      'incidents.repair',
      'incidents.say',
      // MCH-9: the machines of the organisation
      'machines.empty',
      'machines.get',
      'machines.keys.create',
      'machines.keys.withdraw',
      'machines.list',
      'machines.people.add',
      'machines.people.remove',
      'machines.pools.create',
      'machines.pools.remove',
      'machines.pools.update',
      'machines.remove',
      'machines.update',
      'me.secrets.delete', 'me.secrets.list', 'me.secrets.put',
      // CTL-13: the rules for messages
      'messageRules.create', 'messageRules.delete', 'messageRules.forAll', 'messageRules.get', 'messageRules.hits', 'messageRules.newSecret', 'messageRules.try', 'messageRules.update',
      // MCH-12: the systems in the company's network; a relay may tell what it offers whatever the switch says
      'network.systems.list',
      'network.systems.setAccess',
      'network.systems.uses',
      // CTL-14: the rules for plugins
      'orgPlugins.addMarketplace', 'orgPlugins.bundle', 'orgPlugins.forbid', 'orgPlugins.fromFile', 'orgPlugins.fromRepository', 'orgPlugins.get', 'orgPlugins.list', 'orgPlugins.look', 'orgPlugins.lookMarketplace',
      'orgPlugins.mine', 'orgPlugins.remove', 'orgPlugins.removeMarketplace', 'orgPlugins.rules', 'orgPlugins.setRules', 'orgPlugins.takeOver', 'orgPlugins.update', 'orgPlugins.updateMarketplace',
      'orgs.containers.get',
      'orgs.containers.set',
      // EVR-5: the language of the app for an organisation
      'orgs.language.get',
      'orgs.language.set',
      'orgs.members.rights',
      // EVR-1: messages on phones (what a person calls about their own devices asks the flag itself)
      'orgs.people.change', 'orgs.people.file', 'orgs.people.get', 'orgs.people.list', 'orgs.people.setShown',
      // MCH-8: the licence of the Android tools
      'orgs.phones.get', 'orgs.phones.setLicence',
      'orgs.push.get',
      'orgs.push.set',
      'orgs.pushMessages.answer',
      // CTL-7
      'personSources.choose',
      'personSources.endAll',
      'personSources.endOne',
      'personSources.list',
      'personSources.ofWorkspace',
      'personSources.people',
      'personSources.update',
      // CTL-8
      'personalSecrets.end',
      'personalSecrets.list',
      'personalSecrets.rules',
      'personalSecrets.setRules',
      // SHW-1, SHW-2: preview addresses (opening one, also with a password, asks the flag of the organisation that the name leads to)
      'previews.apps',
      'previews.create',
      'previews.end',
      'previews.endMany',
      'previews.list',
      'previews.listAll',
      'previews.rules',
      'previews.saveRules',
      'previews.update',
      // SCN-7: is new code copied from public code
      'publicCode.checks',
      'publicCode.file',
      'publicCode.overview',
      'publicCode.removeService',
      'publicCode.service',
      'publicCode.settings',
      'publications.get',
      'publications.list',
      'publications.look',
      'publications.ofCreation',
      'publications.publish',
      'publications.rules',
      'publications.saveRules',
      'publications.update',
      // PRQ-5: what a person says about one
      'pullRequestReview.ask',
      'pullRequestReview.deleteDraft',
      'pullRequestReview.get',
      'pullRequestReview.merge',
      'pullRequestReview.questions',
      'pullRequestReview.repair',
      'pullRequestReview.save',
      'pullRequestReview.saveDraft',
      'pullRequestReview.send',
      'pullRequestReview.talk',
      // PRQ-4: the list and the page of pull requests
      'pullRequests.commits',
      'pullRequests.differences',
      'pullRequests.explain',
      'pullRequests.explanation',
      'pullRequests.files',
      'pullRequests.find',
      'pullRequests.get',
      'pullRequests.list',
      'pullRequests.look',
      'pullRequests.picture',
      'pullRequests.readFiles',
      'pullRequests.search',
      'repositoryRights.closed',
      'repositoryRights.look',
      'repositoryRights.mine',
      // PRQ-1: the automatic review of pull requests
      'reviews.again',
      'reviews.approvals.lock',
      'reviews.approvals.overview',
      'reviews.approvals.records',
      'reviews.approvals.rules.create',
      'reviews.approvals.rules.delete',
      'reviews.approvals.rules.update',
      'reviews.approvals.takeBack',
      'reviews.findings.fix',
      'reviews.findings.update',
      'reviews.get',
      'reviews.kinds.update',
      'reviews.missed.run',
      'reviews.numbers.export',
      'reviews.overview',
      'reviews.repositories.list',
      'reviews.repositories.update',
      'reviews.rules.add',
      'reviews.rules.get',
      // CTL-3: the organisation's own roles
      'roles.candidates', 'roles.create', 'roles.delete', 'roles.give', 'roles.holders', 'roles.list', 'roles.take', 'roles.update',
      // CTL-6: the named sets of rules
      'ruleSets.candidates', 'ruleSets.create', 'ruleSets.delete', 'ruleSets.give', 'ruleSets.here', 'ruleSets.list', 'ruleSets.places', 'ruleSets.take', 'ruleSets.update',
      // SCN-1 and SCN-3: the page Security, other scanners and repair in groups
      'security.batches.list', 'security.batches.offer', 'security.batches.start', 'security.batches.stop',
      'security.file.get',
      'security.file.take',
      'security.findings.assign',
      'security.findings.get',
      'security.findings.list',
      'security.findings.severity',
      'security.findings.state',
      'security.groups.list',
      'security.numbers.get',
      // SCN-4: the packages of the repositories
      'security.packages.ask', 'security.packages.file', 'security.packages.files', 'security.packages.get', 'security.packages.mark', 'security.packages.read', 'security.packages.repair', 'security.packages.repositories', 'security.packages.unmark',
      'security.repairs.start',
      'security.settings.get',
      'security.settings.set',
      'security.sources.add', 'security.sources.change', 'security.sources.list', 'security.sources.project', 'security.sources.projects', 'security.sources.read', 'security.sources.remove',
      'settingsApi.change', 'settingsApi.check', 'settingsApi.create', 'settingsApi.delete', 'settingsApi.get', 'settingsApi.kinds', 'settingsApi.list', 'settingsApi.managed', 'settingsApi.unmark',
      // SHW-4: one chat, shared; the list, ending it and the rules are not gated
      'sharedChats.answer', 'sharedChats.entries', 'sharedChats.file', 'sharedChats.give', 'sharedChats.hide', 'sharedChats.look', 'sharedChats.ofChat', 'sharedChats.open', 'sharedChats.say', 'sharedChats.whom',
      'skills.library.meInstall',
      'skills.library.publish',
      'skills.library.publishFromWorkspace',
      'skills.library.workspaceInstall',
      'talk.beat',
      'talk.begin',
      'talk.do',
      'talk.get',
      'talk.put',
      'talk.speech',
      'talk.turn',
      // AUT-1: the tasks of a workspace, what starts them from outside and what came in. Not starts.receive: it has no organisation before its address is read
      'tasks.address.make', 'tasks.address.remove', 'tasks.address.update',
      // AUT-4: the check before a run
      'tasks.check.read', 'tasks.check.remove', 'tasks.check.save', 'tasks.check.try',
      'tasks.list', 'tasks.messages.again', 'tasks.messages.decide', 'tasks.messages.list', 'tasks.messages.read', 'tasks.read',
      // MCH-1: a machine of its own for a thread; what stops, keeps and deletes one is not behind it
      'threadMachines.start',
      'ticketStarts.list',
      'ticketStarts.read',
      'ticketStarts.update',
      'ticketStarts.updateWriting',
      'tunnels.open',
      'tunnels.rules',
      'tunnels.saveRules',
      'usage.containers', 'webEditor.close', 'webEditor.open', 'webEditor.state',
      // WIS-3: the wiki of a repository
      'wiki.delete',
      'wiki.get',
      'wiki.list',
      'wiki.org.get',
      'wiki.org.put',
      'wiki.page.decide',
      'wiki.page.get',
      'wiki.page.put',
      'wiki.pullRequest',
      'wiki.search',
      'wiki.settings.put',
      'wiki.stop',
      'wiki.write',
      'workspaces.access.allow',
      'workspaces.codeIndex.rebuild',
      'workspaces.create',
      'workspaces.line',
      'workspaces.line.ask',
    ])
    expect(Object.fromEntries([...channels].map(([c, k]) => [c, k.join(',')]))).toEqual({
      'browser-pane:edit-page': 'cloud.page_edits',
      'browser-pane:edit-pictures': 'cloud.page_edits',
      'browser-pane:look-at-element': 'cloud.page_edits',
      'browser-pane:page-edits': 'cloud.page_edits',
      'containers:add-packages': 'cloud.containers',
      'containers:remove-packages': 'cloud.containers',
      'containers:reset': 'cloud.containers',
      'containers:reset-packages': 'cloud.containers',
      'containers:set-on': 'cloud.containers',
      'phone:do': 'cloud.phone_emulator',
      'phone:input': 'cloud.phone_emulator',
      'phone:start': 'cloud.phone_emulator',
      'phone:takeover': 'cloud.phone_emulator',
      'phone:watch': 'cloud.phone_emulator',
      'screen:copy': 'cloud.desktop_screen',
      'screen:input': 'cloud.desktop_screen',
      'screen:set-size': 'cloud.desktop_screen',
      'screen:start': 'cloud.desktop_screen',
      'screen:takeover': 'cloud.desktop_screen',
      'screen:watch': 'cloud.desktop_screen',
      'side-services:empty': 'cloud.side_services',
      'side-services:log': 'cloud.side_services',
      'side-services:set': 'cloud.side_services',
      'sessions:create': 'cloud.tasks.start',
      'sessions:sendMessage': 'cloud.tasks.start',
      'lookBack:answer': 'cloud.look_back',
      'lookBack:get': 'cloud.look_back',
      'lookBack:getState': 'cloud.look_back',
      'lookBack:getWorkstream': 'cloud.look_back',
      'lookBack:make': 'cloud.look_back',
      'lookBack:set': 'cloud.look_back',
      'lookBack:undo': 'cloud.look_back',
      'memory:answerTidy': 'cloud.memory_tidy',
      'memory:getTidy': 'cloud.memory_tidy',
      'memory:lookTidy': 'cloud.memory_tidy',
      'memory:setTidy': 'cloud.memory_tidy',
      'memory:undoTidy': 'cloud.memory_tidy',
      'threads:actOnGoal': 'cloud.workstream_goal',
      'threads:getGoal': 'cloud.workstream_goal',
      'threads:sendMessage': 'cloud.tasks.start',
      'threads:setGoal': 'cloud.workstream_goal',
      'threads:stackAction': 'cloud.stacked_prs',
      'threads:tryGoal': 'cloud.workstream_goal',
      'terminal:open': 'cloud.terminal',
      'terminal:write': 'cloud.terminal',
      'terminal:resize': 'cloud.terminal',
      'terminal:restart': 'cloud.terminal',
      'onboarding:startClaudeOAuth': 'cloud.signin',
      'onboarding:exchangeClaudeCode': 'cloud.signin',
      'chatgpt:startOAuth': 'cloud.signin',
      'chatgpt:completeOAuth': 'cloud.signin',
      'chatgpt:completeOAuthFromUrl': 'cloud.signin',
      'copilot:startOAuth': 'cloud.signin',
      'settings:getCodeCompletion': 'cloud.code_completion',
      'settings:setCodeCompletion': 'cloud.code_completion',
      'workbench:completeCode': 'cloud.code_completion',
    })
  })

  test('a Specs route added later is gated without editing the registry', () => {
    const later = { ...ROUTES, 'specs.later.added': ROUTES['specs.projects.list'] }
    const ids = Object.keys(later).filter((id) => id.startsWith('specs.'))
    expect(ids).toContain('specs.later.added')
    // SPECS_ROUTE_IDS is the same filter over ROUTES
    expect([...SPECS_ROUTE_IDS].sort()).toEqual(Object.keys(ROUTES).filter((id) => id.startsWith('specs.')).sort())
  })

  test('and so is every Studio route', () => {
    expect(STUDIO_ROUTE_IDS).toContain('studio.home.get')
    expect([...STUDIO_ROUTE_IDS].sort()).toEqual(Object.keys(ROUTES).filter((id) => id.startsWith('studio.')).sort())
  })

  test('the runner reads the same key strings (every *_FEATURE constant in its sources; platform-api does not import the runner)', async () => {
    const dir = fileURLToPath(new URL('../../../../cloud-runner/src/', import.meta.url))
    const keys: string[] = []
    for (const file of new Bun.Glob('**/*.ts').scanSync({ cwd: dir })) {
      if (file.includes('__tests__') || file.endsWith('.test.ts')) continue
      const text = await Bun.file(join(dir, file)).text()
      keys.push(...[...text.matchAll(/_FEATURE = '([^']+)'/g)].map((m) => m[1]!))
    }
    // RUN-06's browser, RUN-08's scheduler, RUN-07's terminals and RUN-11's sign-in, at least
    expect(keys).toEqual(expect.arrayContaining(['cloud.browser_tool', 'cloud.signin', 'cloud.tasks.start', 'cloud.terminal']))
    for (const k of keys) expect(FLAG_KEYS as readonly string[]).toContain(k)
  })
})

describe('the hygiene rules fail on fixtures', () => {
  const base: FlagDefinition = { key: 'cloud.fixture' as FlagDefinition['key'], description: 'A fixture.', owner: 'nexgileweb', killSwitch: false, defaultOn: false, created: '2026-11-30', expires: '2027-01-30' }
  const problems = (f: Partial<FlagDefinition>) => definitionProblems({ ...base, ...f } as FlagDefinition, known)

  test('the fixture itself passes', () => {
    expect(problems({})).toEqual([])
  })

  test('a flag without an owner', () => {
    expect(problems({ owner: '' })).toEqual(['cloud.fixture: has no owner (a GitHub handle)'])
    expect(problems({ owner: 'not a handle' })).toEqual(['cloud.fixture: has no owner (a GitHub handle)'])
  })

  test('a flag that is not a kill switch without expires, or with expires more than 180 days after its creation', () => {
    expect(problems({ expires: undefined })).toEqual(['cloud.fixture: a flag that is not a kill switch needs expires (YYYY-MM-DD)'])
    expect(problems({ expires: '2027-02-30' })).toEqual(['cloud.fixture: a flag that is not a kill switch needs expires (YYYY-MM-DD)'])
    expect(problems({ expires: '2027-05-29' })).toEqual([]) // day 180
    expect(problems({ expires: '2027-05-30' })).toEqual([`cloud.fixture: expires 2027-05-30 is more than ${MAX_FLAG_DAYS} days after created 2026-11-30`])
    expect(problems({ expires: '2026-11-30' })).toEqual(['cloud.fixture: expires 2026-11-30 is not after created 2026-11-30'])
    // A kill switch needs none
    expect(problems({ killSwitch: true, defaultOn: true, expires: undefined })).toEqual([])
  })

  test('a gate on an RPC channel missing from channels.ts, or on a route missing from ROUTES', () => {
    expect(problems({ gates: { rpcChannels: ['sessions:nope'] } })).toEqual(['cloud.fixture: gates RPC channel "sessions:nope", which is not in channels.ts'])
    expect(problems({ gates: { routes: ['specs.nope'] } })).toEqual(['cloud.fixture: gates route "specs.nope", which is not in ROUTES'])
  })

  test('a key without the prefix, a kill switch that defaults off, no description, no created date', () => {
    expect(problems({ key: 'beta.thing' as never })).toEqual(['beta.thing: the key must start with "cloud.", "specs." or "studio." (decisions D6 and D33)'])
    expect(problems({ killSwitch: true, defaultOn: false })).toEqual(['cloud.fixture: a kill switch defaults on'])
    expect(problems({ description: ' ' })).toEqual(['cloud.fixture: has no description'])
    expect(problems({ created: 'yesterday' })).toEqual(['cloud.fixture: created must be a date (YYYY-MM-DD)'])
  })
})

describe('expiredFlags (the weekly issue)', () => {
  test('a flag is listed the day after its expires date', () => {
    expect(expiredFlags('2027-05-29').map((f) => f.key)).toEqual([])
    expect(expiredFlags('2027-05-30').map((f) => f.key)).toEqual(['cloud.beta_allowlist'])
    expect(() => expiredFlags('soon')).toThrow('not a date: soon')
  })
})
