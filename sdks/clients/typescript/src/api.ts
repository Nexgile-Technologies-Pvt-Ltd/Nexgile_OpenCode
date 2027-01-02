// Written by scripts/agent-clients.ts from docs/agents/runtime-openapi.json. Do not change it by hand: run `bun run agents:clients`.

/** Each route that a program may call: its name, its method and its address. */
export const ROUTES = `
me.get GET /api/v1/me
area.get GET /api/v1/areas/{area}
connections.list GET /api/v1/areas/{area}/connections
connections.forms GET /api/v1/areas/{area}/connection-forms
connections.get GET /api/v1/areas/{area}/connections/{connection}
connections.test POST /api/v1/areas/{area}/connections/{connection}/test
connections.uses GET /api/v1/areas/{area}/connections/{connection}/uses
connections.changes GET /api/v1/areas/{area}/connections/{connection}/changes
connections.calls GET /api/v1/areas/{area}/connections/{connection}/calls
connection_choices.list GET /api/v1/areas/{area}/connection-choices
secrets.list GET /api/v1/areas/{area}/secrets
secrets.make POST /api/v1/areas/{area}/secrets
secrets.choices GET /api/v1/areas/{area}/secret-choices
secrets.get GET /api/v1/areas/{area}/secrets/{secret}
secrets.change PUT /api/v1/areas/{area}/secrets/{secret}
secrets.delete DELETE /api/v1/areas/{area}/secrets/{secret}
secrets.history GET /api/v1/areas/{area}/secrets/{secret}/history
secrets.put_value POST /api/v1/areas/{area}/secrets/{secret}/value
secrets.key GET /api/v1/areas/{area}/secrets/{secret}/key
secrets.make_key POST /api/v1/areas/{area}/secrets/{secret}/key
secrets.add_old_key POST /api/v1/areas/{area}/secrets/{secret}/old-keys
secrets.delete_old_key DELETE /api/v1/areas/{area}/secrets/{secret}/old-keys/{key}
secrets.test POST /api/v1/areas/{area}/secrets/{secret}/test
secrets.take POST /api/v1/areas/{area}/secrets/{secret}/take
secrets.drop POST /api/v1/areas/{area}/secrets/{secret}/drop
secrets.end_old POST /api/v1/areas/{area}/secrets/{secret}/end-old
connections.questions GET /api/v1/areas/{area}/connections/{connection}/questions
connections.questions.table GET /api/v1/areas/{area}/connections/{connection}/questions/table
mcp_servers.list GET /api/v1/areas/{area}/mcp-servers
other_agents.list GET /api/v1/areas/{area}/other-agents
other_agents.get GET /api/v1/areas/{area}/other-agents/{connection}
asked.list GET /api/v1/areas/{area}/asked
asked.card GET /api/v1/areas/{area}/asked/card
channels.list GET /api/v1/areas/{area}/channels
channel_links.list GET /api/v1/areas/{area}/channel-links
channels.get GET /api/v1/areas/{area}/channels/{channel}
channels.app_file GET /api/v1/areas/{area}/channels/{channel}/app-file
people.list GET /api/v1/areas/{area}/people
people.roles GET /api/v1/areas/{area}/roles
people.role_times GET /api/v1/areas/{area}/role-times
people.leavers GET /api/v1/areas/{area}/people-who-left
access_keys.list GET /api/v1/areas/{area}/access-keys
identities.list GET /api/v1/areas/{area}/identities
agents.list GET /api/v1/areas/{area}/agents
agents.get GET /api/v1/areas/{area}/agents/{package}/{agent}
costs.list GET /api/v1/areas/{area}/costs
costs.beside_runs GET /api/v1/areas/{area}/costs/beside-runs
costs.by_account GET /api/v1/areas/{area}/costs/by-account
budgets.list GET /api/v1/areas/{area}/budgets
alerts.list GET /api/v1/areas/{area}/alerts
alerts.told GET /api/v1/areas/{area}/told-alerts
alerts.told_one GET /api/v1/areas/{area}/told-alerts/{id}
usage.get GET /api/v1/areas/{area}/usage
usage.report GET /api/v1/areas/{area}/usage/report
usage.planned GET /api/v1/areas/{area}/usage/planned
guard.ask POST /api/v1/areas/{area}/guard
guard.restore POST /api/v1/areas/{area}/guard/restore
guard.policies GET /api/v1/areas/{area}/guard/policies
guard.policy GET /api/v1/areas/{area}/guard/policies/{policy}
guard.use GET /api/v1/areas/{area}/guard/use
guard.calls GET /api/v1/areas/{area}/guard/calls
quality.list GET /api/v1/areas/{area}/quality
quality.days GET /api/v1/areas/{area}/quality/days
quality.runs GET /api/v1/areas/{area}/quality/runs
quality.choices GET /api/v1/areas/{area}/quality/choices
quality.run GET /api/v1/areas/{area}/runs/{run}/quality
quality.talk GET /api/v1/areas/{area}/conversations/{conversation}/quality
quality_rounds.look POST /api/v1/areas/{area}/quality/rounds/look
quality_rounds.start POST /api/v1/areas/{area}/quality/rounds
quality_rounds.list GET /api/v1/areas/{area}/quality/rounds
quality_rounds.get GET /api/v1/areas/{area}/quality/rounds/{round}
quality_rounds.change PATCH /api/v1/areas/{area}/quality/rounds/{round}
quality_rounds.delete DELETE /api/v1/areas/{area}/quality/rounds/{round}
quality_rounds.runs GET /api/v1/areas/{area}/quality/rounds/{round}/runs
quality_rounds.reasons GET /api/v1/areas/{area}/quality/rounds/{round}/reasons
quality_rounds.stop POST /api/v1/areas/{area}/quality/rounds/{round}/stop
quality_rounds.file GET /api/v1/areas/{area}/quality/rounds/{round}/file
case_tests.list GET /api/v1/areas/{area}/case-tests
case_tests.get GET /api/v1/areas/{area}/case-tests/{test}
runs.class GET /api/v1/areas/{area}/runs/{run}/class
class_changes.list GET /api/v1/areas/{area}/class-changes
case_sets.list GET /api/v1/areas/{area}/case-sets
case_sets.get GET /api/v1/areas/{area}/case-sets/{set}
case_sets.runs GET /api/v1/areas/{area}/case-sets/{set}/runs
case_sets.open POST /api/v1/areas/{area}/case-sets/{set}/tests/{test}/open
releases.list GET /api/v1/areas/{area}/releases
releases.install POST /api/v1/areas/{area}/releases
releases.get GET /api/v1/areas/{area}/releases/{release}
releases.report GET /api/v1/areas/{area}/releases/{release}/report
releases.changes GET /api/v1/areas/{area}/releases/{release}/changes
releases.stands_still GET /api/v1/areas/{area}/releases/{release}/stands-still
releases.activate POST /api/v1/areas/{area}/releases/{release}/activate
releases.retire POST /api/v1/areas/{area}/releases/{release}/retire
releases.delete POST /api/v1/areas/{area}/releases/{release}/delete
rule_finds.list GET /api/v1/areas/{area}/rule-finds
rule_measures.list GET /api/v1/areas/{area}/rule-measures
rule_measures.go POST /api/v1/areas/{area}/rule-measures
runs.in_trouble GET /api/v1/areas/{area}/runs/in-trouble
runs.failed GET /api/v1/areas/{area}/runs/failed
runs.computers GET /api/v1/areas/{area}/runs/{run}/computers
runs.computer_picture GET /api/v1/areas/{area}/runs/{run}/computers/pictures/{digest}
runs.workbenches GET /api/v1/areas/{area}/runs/{run}/workbenches
runs.workbench_acts GET /api/v1/areas/{area}/runs/{run}/workbenches/acts
runs.workbench_folder GET /api/v1/areas/{area}/runs/{run}/workbenches/folder
runs.workbench_file GET /api/v1/areas/{area}/runs/{run}/workbenches/folder/file
runs.tries GET /api/v1/areas/{area}/runs/{run}/tries
runs.try_now POST /api/v1/areas/{area}/runs/{run}/tries/now
runs.stop_tries POST /api/v1/areas/{area}/runs/{run}/tries/stop
troubles.list GET /api/v1/areas/{area}/troubles
stops.list GET /api/v1/areas/{area}/stops
stops.set POST /api/v1/areas/{area}/stops
stops.until PUT /api/v1/areas/{area}/stops/{stop}/until
stops.lift DELETE /api/v1/areas/{area}/stops/{stop}
planned_pauses.list GET /api/v1/areas/{area}/planned-pauses
planned_pauses.add POST /api/v1/areas/{area}/planned-pauses
planned_pauses.delete DELETE /api/v1/areas/{area}/planned-pauses/{plan}
stops.cases GET /api/v1/areas/{area}/stops/{stop}/cases
recovery.get GET /api/v1/areas/{area}/recovery
organization_rules.get GET /api/v1/areas/{area}/organization-rules
evidence.get GET /api/v1/areas/{area}/evidence
evidence.exceptions GET /api/v1/areas/{area}/evidence/exceptions
evidence.changes GET /api/v1/areas/{area}/evidence/changes
evidence.files GET /api/v1/areas/{area}/evidence/files
danger_reports.list GET /api/v1/areas/{area}/danger-reports
danger_reports.get GET /api/v1/areas/{area}/danger-reports/{report}
person_requests.list GET /api/v1/areas/{area}/person-requests
person_requests.days GET /api/v1/areas/{area}/person-request-days
person_requests.get GET /api/v1/areas/{area}/person-requests/{request}
person_requests.finds GET /api/v1/areas/{area}/person-requests/{request}/finds
person_asks.list GET /api/v1/areas/{area}/person-asks
person_asks.get GET /api/v1/areas/{area}/person-asks/{ask}
promises.list GET /api/v1/areas/{area}/promises
promises.get GET /api/v1/areas/{area}/promises/{promise}
came_back.list GET /api/v1/areas/{area}/came-back
came_back.get GET /api/v1/areas/{area}/came-back/{letter}
said_no.list GET /api/v1/areas/{area}/said-no
said_no.add POST /api/v1/areas/{area}/said-no
studio.page GET /api/v1/areas/{area}/studio
studio.releases GET /api/v1/areas/{area}/studio/releases
studio.install POST /api/v1/areas/{area}/studio/releases/{digest}/install
sources.list_changes GET /api/v1/areas/{area}/source-changes
sources.get_changes GET /api/v1/areas/{area}/source-changes/{package}/{kind}/{entry}
sources.list_not_right GET /api/v1/areas/{area}/answers-not-right
knowledge_bases.list GET /api/v1/areas/{area}/knowledge-bases
knowledge_bases.make POST /api/v1/areas/{area}/knowledge-bases
knowledge_bases.get GET /api/v1/areas/{area}/knowledge-bases/{base}
knowledge_bases.set PATCH /api/v1/areas/{area}/knowledge-bases/{base}
knowledge_bases.delete DELETE /api/v1/areas/{area}/knowledge-bases/{base}
knowledge_bases.choices GET /api/v1/areas/{area}/knowledge-base-choices
knowledge_bases.documents GET /api/v1/areas/{area}/knowledge-bases/{base}/documents
knowledge_bases.put_document PUT /api/v1/areas/{area}/knowledge-bases/{base}/documents
knowledge_bases.document GET /api/v1/areas/{area}/knowledge-bases/{base}/document
knowledge_bases.erase DELETE /api/v1/areas/{area}/knowledge-bases/{base}/document
knowledge_bases.document_file GET /api/v1/areas/{area}/knowledge-bases/{base}/document/file
knowledge_bases.document_reads GET /api/v1/areas/{area}/knowledge-bases/{base}/document/reads
knowledge_bases.set_readers PUT /api/v1/areas/{area}/knowledge-bases/{base}/document/readers
knowledge_bases.begin_file POST /api/v1/areas/{area}/knowledge-bases/{base}/files
knowledge_bases.go_on_with_file PATCH /api/v1/areas/{area}/knowledge-bases/{base}/files/{file}
knowledge_bases.drop_file DELETE /api/v1/areas/{area}/knowledge-bases/{base}/files/{file}
knowledge_bases.change POST /api/v1/areas/{area}/knowledge-bases/{base}/changes
knowledge_bases.changes GET /api/v1/areas/{area}/knowledge-bases/{base}/changes
knowledge_bases.get_change GET /api/v1/areas/{area}/knowledge-bases/{base}/changes/{change}
knowledge_bases.unreadable GET /api/v1/areas/{area}/knowledge-bases/{base}/unreadable
knowledge_bases.forget_unreadable DELETE /api/v1/areas/{area}/knowledge-bases/{base}/unreadable
knowledge_bases.versions GET /api/v1/areas/{area}/knowledge-bases/{base}/versions
knowledge_bases.compare GET /api/v1/areas/{area}/knowledge-bases/{base}/compare
knowledge_bases.withdraw POST /api/v1/areas/{area}/knowledge-bases/{base}/withdraw
knowledge_bases.back POST /api/v1/areas/{area}/knowledge-bases/{base}/back
knowledge_bases.settings GET /api/v1/areas/{area}/knowledge-bases/{base}/settings
knowledge_bases.set_settings PATCH /api/v1/areas/{area}/knowledge-bases/{base}/settings
knowledge_bases.days GET /api/v1/areas/{area}/knowledge-bases/{base}/days
knowledge_bases.read_again POST /api/v1/areas/{area}/knowledge-bases/{base}/settings/rebuild
knowledge_bases.stop_rebuild DELETE /api/v1/areas/{area}/knowledge-bases/{base}/settings/rebuild
knowledge_bases.search POST /api/v1/areas/{area}/knowledge-bases/{base}/search
knowledge_records.view GET /api/v1/areas/{area}/knowledge-bases/{base}/records
knowledge_records.remove DELETE /api/v1/areas/{area}/knowledge-bases/{base}/records/{kind}
knowledge_bases.scans GET /api/v1/areas/{area}/knowledge-bases/{base}/scans
knowledge_bases.document_place GET /api/v1/areas/{area}/knowledge-bases/{base}/document/place
knowledge_facts.differences GET /api/v1/areas/{area}/knowledge-bases/{base}/graph/differences
knowledge_groups.list GET /api/v1/areas/{area}/knowledge-groups
knowledge_groups.search POST /api/v1/areas/{area}/knowledge-groups/search
knowledge_groups.choosing GET /api/v1/areas/{area}/knowledge-groups/choosing
knowledge_groups.set_choosing PUT /api/v1/areas/{area}/knowledge-groups/choosing
knowledge_groups.days GET /api/v1/areas/{area}/knowledge-groups/days
knowledge_groups.measured GET /api/v1/areas/{area}/knowledge-groups/measured
knowledge_groups.measure POST /api/v1/areas/{area}/knowledge-groups/measurements
knowledge_groups.measurement GET /api/v1/areas/{area}/knowledge-groups/measurements/{id}
knowledge_groups.stop_measuring POST /api/v1/areas/{area}/knowledge-groups/measurements/{id}/stop
knowledge_bases.questions GET /api/v1/areas/{area}/knowledge-bases/{base}/questions
knowledge_bases.add_question POST /api/v1/areas/{area}/knowledge-bases/{base}/questions
knowledge_bases.mark_part PUT /api/v1/areas/{area}/knowledge-bases/{base}/questions/mark
knowledge_bases.set_question PATCH /api/v1/areas/{area}/knowledge-bases/{base}/questions/{question}
knowledge_bases.remove_questions POST /api/v1/areas/{area}/knowledge-bases/{base}/questions/remove
knowledge_bases.bring_questions POST /api/v1/areas/{area}/knowledge-bases/{base}/questions/file
knowledge_bases.questions_file GET /api/v1/areas/{area}/knowledge-bases/{base}/questions/file
knowledge_bases.draft_questions POST /api/v1/areas/{area}/knowledge-bases/{base}/questions/drafting
knowledge_bases.stop_drafting DELETE /api/v1/areas/{area}/knowledge-bases/{base}/questions/drafting
knowledge_bases.measured GET /api/v1/areas/{area}/knowledge-bases/{base}/measured
knowledge_bases.compare_settings PUT /api/v1/areas/{area}/knowledge-bases/{base}/measured/compared
knowledge_bases.compare_no_more DELETE /api/v1/areas/{area}/knowledge-bases/{base}/measured/compared/{key}
knowledge_bases.measurements GET /api/v1/areas/{area}/knowledge-bases/{base}/measurements
knowledge_bases.measure POST /api/v1/areas/{area}/knowledge-bases/{base}/measurements
knowledge_bases.measurement GET /api/v1/areas/{area}/knowledge-bases/{base}/measurements/{number}
knowledge_bases.stop_measuring POST /api/v1/areas/{area}/knowledge-bases/{base}/measurements/{number}/stop
knowledge_bases.measurement_file GET /api/v1/areas/{area}/knowledge-bases/{base}/measurements/{number}/file
knowledge_bases.people GET /api/v1/areas/{area}/knowledge-bases/{base}/people
knowledge_bases.search_of_run GET /api/v1/areas/{area}/runs/{run}/searches/{receipt}
knowledge_bases.whole GET /api/v1/areas/{area}/knowledge-bases/{base}/whole
knowledge_bases.whole_file GET /api/v1/areas/{area}/knowledge-bases/{base}/whole/file
knowledge_facts.view GET /api/v1/areas/{area}/knowledge-bases/{base}/facts
knowledge_facts.set_kinds PUT /api/v1/areas/{area}/knowledge-bases/{base}/facts/kinds
knowledge_facts.read POST /api/v1/areas/{area}/knowledge-bases/{base}/facts/readings
knowledge_facts.change_reading POST /api/v1/areas/{area}/knowledge-bases/{base}/facts/readings/{number}
knowledge_facts.waiting GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/waiting
knowledge_facts.of_document GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/documents/{document}
knowledge_facts.things GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/things
knowledge_facts.around GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/things/{thing}
knowledge_facts.pairs GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/pairs
knowledge_facts.ask POST /api/v1/areas/{area}/knowledge-bases/{base}/facts/questions
knowledge_facts.whole GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/whole
knowledge_facts.whole_things GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/whole/things
knowledge_facts.whole_facts GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/whole/facts
knowledge_facts.whole_looks GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/whole/looks
knowledge_facts.whole_way GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/whole/way
knowledge_facts.whole_file GET /api/v1/areas/{area}/knowledge-bases/{base}/facts/whole/file
knowledge_bases.sources GET /api/v1/areas/{area}/knowledge-bases/{base}/sources
knowledge_bases.add_source POST /api/v1/areas/{area}/knowledge-bases/{base}/sources
knowledge_bases.try_page POST /api/v1/areas/{area}/knowledge-bases/{base}/try-page
knowledge_bases.source GET /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}
knowledge_bases.set_source PATCH /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}
knowledge_bases.delete_source DELETE /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}
knowledge_bases.read_source POST /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}/read
knowledge_bases.pause_source POST /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}/pause
knowledge_bases.resume_source POST /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}/resume
knowledge_bases.source_pages GET /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}/pages
knowledge_bases.take_page_again POST /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}/take-again
knowledge_bases.source_readings GET /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}/readings
knowledge_bases.source_news GET /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}/news
knowledge_bases.ask_for_notices POST /api/v1/areas/{area}/knowledge-bases/{base}/sources/{source}/notices
memory.list GET /api/v1/areas/{area}/memory
memory.entries GET /api/v1/areas/{area}/memory-list
memory.kinds GET /api/v1/areas/{area}/memory-kinds
memory.find GET /api/v1/areas/{area}/memory-found
memory.get GET /api/v1/areas/{area}/memory/{memory}
memory.growth GET /api/v1/areas/{area}/memory-growth
memory.unused GET /api/v1/areas/{area}/memory-unused
memory.activity GET /api/v1/areas/{area}/memory-activity
memory.calls GET /api/v1/areas/{area}/memory-calls
memory.agents GET /api/v1/areas/{area}/memory-try
memory.try POST /api/v1/areas/{area}/memory-try
memory.health GET /api/v1/areas/{area}/memory-health
memory.findings GET /api/v1/areas/{area}/memory-findings
memory.old_kinds GET /api/v1/areas/{area}/memory-old-kinds
memory_entries.put POST /api/v1/areas/{area}/memory-entries
memory_entries.list GET /api/v1/areas/{area}/memory-entries
memory_entries.find GET /api/v1/areas/{area}/memory-entries-found
memory_entries.get GET /api/v1/areas/{area}/memory-entries/{entry}
memory_entries.change PUT /api/v1/areas/{area}/memory-entries/{entry}
memory_entries.delete DELETE /api/v1/areas/{area}/memory-entries/{entry}
memory.proposals GET /api/v1/areas/{area}/memory-proposals
memory.service GET /api/v1/areas/{area}/memory-service
memory.service_differences GET /api/v1/areas/{area}/memory-service-differences
kept.list GET /api/v1/areas/{area}/kept
kept.get GET /api/v1/areas/{area}/kept/{kept}
kept.look POST /api/v1/areas/{area}/kept/{kept}/look
box.get GET /api/v1/areas/{area}/box
settings.list GET /api/v1/areas/{area}/settings
settings.changes GET /api/v1/areas/{area}/settings/changes
settings.get_change GET /api/v1/areas/{area}/settings/changes/{number}
settings.proposals GET /api/v1/areas/{area}/settings/proposals
changes.overview GET /api/v1/areas/{area}/changes/overview
changes.not_done GET /api/v1/areas/{area}/changes/not-done
changes.looks GET /api/v1/areas/{area}/changes/looks
changes.seal GET /api/v1/areas/{area}/changes/seal
new_parts.list GET /api/v1/areas/{area}/new-parts
new_parts.changes GET /api/v1/areas/{area}/new-parts/changes
new_parts.stops GET /api/v1/areas/{area}/new-parts/{part}/stops
models.list GET /api/v1/areas/{area}/models
models.places_to_try GET /api/v1/areas/{area}/models/try
models.catalogue GET /api/v1/areas/{area}/models/catalogue
models.test POST /api/v1/areas/{area}/models/test
models.run_tests POST /api/v1/areas/{area}/models/release-tests
models.test_search POST /api/v1/areas/{area}/models/roles/{role}/test
models.connection GET /api/v1/areas/{area}/models/connections/{connection}
checks.test POST /api/v1/areas/{area}/checks/{check}/test
checks.compare POST /api/v1/areas/{area}/checks/{check}/compare
tools.list_changes GET /api/v1/areas/{area}/tool-changes
tools.get_change GET /api/v1/areas/{area}/tool-changes/{package}/{kind}/{entry}
starts.list GET /api/v1/areas/{area}/starts
starts.form GET /api/v1/areas/{area}/starts/{start}/form
runs.start POST /api/v1/areas/{area}/workflows/{workflow}/runs
runs.start_with_files POST /api/v1/areas/{area}/workflows/{workflow}/runs/with-files
events.tell POST /api/v1/areas/{area}/events
events.follow GET /api/v1/areas/{area}/events
schedules.list GET /api/v1/areas/{area}/schedules
schedules.choices GET /api/v1/areas/{area}/schedules/choices
schedules.look POST /api/v1/areas/{area}/schedules/look
schedules.get GET /api/v1/areas/{area}/schedules/{schedule}
schedules.history GET /api/v1/areas/{area}/schedules/{schedule}/starts
schedules.pause POST /api/v1/areas/{area}/schedules/{schedule}/pause
schedules.go_on POST /api/v1/areas/{area}/schedules/{schedule}/go-on
schedules.start POST /api/v1/areas/{area}/schedules/{schedule}/start
schedules.keep_call PUT /api/v1/areas/{area}/schedules/calls/{name}
schedules.remove_call POST /api/v1/areas/{area}/schedules/calls/{name}/remove
schedules.try_call POST /api/v1/areas/{area}/schedules/calls/{name}/try
files.list GET /api/v1/areas/{area}/files
files.begin POST /api/v1/areas/{area}/files
files.space GET /api/v1/areas/{area}/files-space
holds.list GET /api/v1/areas/{area}/holds
event_addresses.list GET /api/v1/areas/{area}/event-addresses
event_addresses.choices GET /api/v1/areas/{area}/event-addresses/choices
event_addresses.look POST /api/v1/areas/{area}/event-addresses/look
event_addresses.get GET /api/v1/areas/{area}/event-addresses/{address}
event_addresses.send_example POST /api/v1/areas/{area}/event-addresses/{address}/example
event_addresses.arrivals GET /api/v1/areas/{area}/event-addresses/{address}/arrivals
event_addresses.arrival GET /api/v1/areas/{area}/event-addresses/{address}/arrivals/{arrival}
event_addresses.take_again POST /api/v1/areas/{area}/event-addresses/{address}/arrivals/{arrival}/again
files.link POST /api/v1/areas/{area}/files/links
files.go_on PATCH /api/v1/areas/{area}/files/{file}
files.drop DELETE /api/v1/areas/{area}/files/{file}
files.get GET /api/v1/areas/{area}/files/{file}
files.open POST /api/v1/areas/{area}/files/{file}/open
files.content GET /api/v1/areas/{area}/files/{file}/content
runs.files GET /api/v1/areas/{area}/runs/{run}/files
files.pages GET /api/v1/areas/{area}/files/{file}/pages
files.page GET /api/v1/areas/{area}/files/{file}/pages/{page}
files.page_picture GET /api/v1/areas/{area}/files/{file}/pages/{page}/picture
files.table GET /api/v1/areas/{area}/files/{file}/table
outside_places.get GET /api/v1/areas/{area}/outside-places
page_reading.get GET /api/v1/areas/{area}/page-reading
files.versions GET /api/v1/areas/{area}/files/{file}/versions
files.lines GET /api/v1/areas/{area}/files/{file}/lines
files.text GET /api/v1/areas/{area}/files/{file}/text
files.shown GET /api/v1/areas/{area}/files/{file}/shown
files.compare GET /api/v1/areas/{area}/files/{file}/compare
conversations.all GET /api/v1/areas/{area}/all-conversations
runs.list GET /api/v1/areas/{area}/runs
runs.get GET /api/v1/areas/{area}/runs/{run}
runs.events GET /api/v1/areas/{area}/runs/{run}/events
runs.agents GET /api/v1/areas/{area}/runs/{run}/agents
runs.check GET /api/v1/areas/{area}/runs/{run}/check
runs.export GET /api/v1/areas/{area}/runs/{run}/export
runs.numbers GET /api/v1/areas/{area}/runs/numbers
runs.uses GET /api/v1/areas/{area}/runs/uses
runs.choices GET /api/v1/areas/{area}/runs/choices
rechecks.list GET /api/v1/areas/{area}/rechecks
rechecks.of_run GET /api/v1/areas/{area}/runs/{run}/rechecks
rechecks.get GET /api/v1/areas/{area}/rechecks/{recheck}
rechecks.runs GET /api/v1/areas/{area}/rechecks/{recheck}/runs
rechecks.look_more GET /api/v1/areas/{area}/rechecks/{recheck}/more
rechecks.file GET /api/v1/areas/{area}/rechecks/{recheck}/file
approvals.asked_often GET /api/v1/areas/{area}/asked-often
runs.rows GET /api/v1/areas/{area}/runs/rows
run_files.list GET /api/v1/areas/{area}/run-files
run_files.make POST /api/v1/areas/{area}/run-files
run_files.get GET /api/v1/areas/{area}/run-files/{file}
run_files.delete DELETE /api/v1/areas/{area}/run-files/{file}
run_files.content GET /api/v1/areas/{area}/run-files/{file}/content
run_files.drawn GET /api/v1/areas/{area}/run-files/{file}/drawn
run_files.records GET /api/v1/areas/{area}/run-files/{file}/records
runs.picture GET /api/v1/areas/{area}/runs/{run}/picture
runs.step_input GET /api/v1/areas/{area}/runs/{run}/step-input
kept_otherwise.list GET /api/v1/areas/{area}/kept-otherwise
runs.left GET /api/v1/areas/{area}/runs/{run}/left
stops.would_end GET /api/v1/areas/{area}/stops/would-end
stops.ended GET /api/v1/areas/{area}/stops/{stop}/ended
runs.brought GET /api/v1/areas/{area}/runs/{run}/brought
runs.came_again GET /api/v1/areas/{area}/runs/{run}/came-again
runs.times GET /api/v1/areas/{area}/runs/{run}/times
models.times GET /api/v1/areas/{area}/models/times
actions.find GET /api/v1/areas/{area}/actions
runs.decision GET /api/v1/areas/{area}/runs/{run}/decision
runs.decision_page GET /api/v1/areas/{area}/runs/{run}/decision/page
outside_rules.get GET /api/v1/areas/{area}/outside
mail_designs.get GET /api/v1/areas/{area}/mail-designs
mail_designs.shown GET /api/v1/areas/{area}/mail-designs/{design}/shown
webhooks.list GET /api/v1/areas/{area}/webhooks
webhook_calls.list GET /api/v1/areas/{area}/webhook-calls
public_agents.list GET /api/v1/areas/{area}/public-agents
public_agents.unanswered GET /api/v1/areas/{area}/public-agents/{agent}/unanswered
libraries.get GET /api/v1/areas/{area}/libraries
grpc.look GET /api/v1/areas/{area}/grpc
telemetry.content GET /api/v1/areas/{area}/telemetry/content
worker.next POST /api/v1/worker/next
worker.alive POST /api/v1/worker/calls/{ticket}/alive
worker.result POST /api/v1/worker/calls/{ticket}/result
worker.file GET /api/v1/worker/calls/{ticket}/files/{file}
worker.hand_over POST /api/v1/worker/calls/{ticket}/files
workers.list GET /api/v1/areas/{area}/workers
door.mcp POST /api/v1/door/mcp
ready_code.get GET /api/v1/areas/{area}/ready-code
ready_tool.workflow POST /api/v1/areas/{area}/workflows/{package}/{name}/mcp
ready_tool.agent POST /api/v1/areas/{area}/agents/{package}/{name}/mcp
`

/** Of `me.get`. */
export interface MeAreasSees {
  starts: boolean
  runs: boolean
  bases?: boolean
  alerts?: boolean
  studio?: boolean
  help?: boolean
}

/** Of `me.get`. */
export interface MeAreasClasses {
  id: 'unofficial' | 'official' | 'official-sensitive' | 'protected' | 'secret' | 'top-secret' | (string & {})
  name: string
}

/** Of `me.get`. */
export interface MeAreasAbsence {
  firstDay: string
  lastDay: string
  isNow: boolean
  saidBy: 'self' | 'administrator' | (string & {})
}

/** Of `me.get`. */
export interface MeAreas {
  id: string
  name: string
  roles: Array<string>
  sees: MeAreasSees
  features?: Array<'a2a' | 'across' | 'alerts' | 'answer_sources' | 'app_sources' | 'budgets' | 'changes_overview' | 'channels' | 'chat' | 'computers' | 'connections' | 'event_addresses' | 'files' | 'flows' | 'hosted' | 'knowledge' | 'knowledge_facts' | 'mcp' | 'memory' | 'model_choice' | 'models' | 'organization_rules' | 'outside_index' | 'programs' | 'public_agents' | 'quality' | 'questions' | 'run_questions' | 'runs' | 'schedules' | 'sealed_box' | 'settings' | 'signs' | 'start_lists' | 'tours' | 'translations' | 'usage' | 'web' | 'workbench' | (string & {})>
  classes?: Array<MeAreasClasses>
  isCheck?: unknown
  isForTests?: unknown
  absence?: MeAreasAbsence
}

/** Of `me.get`. */
export interface Me {
  kind: 'person' | 'access_key' | (string & {})
  id: string
  name: string
  email: string | null
  areas: Array<MeAreas>
  version: string
  development: boolean
}

/** Of `guard.ask`. */
export interface GuardRequestMessages {
  role: 'user' | 'assistant' | 'system' | 'tool' | (string & {})
  text: string
}

/** Of `guard.ask`. */
export interface GuardRequestTool {
  name: string
  values?: Record<string, unknown>
  answer?: unknown
  onlyReads?: boolean
}

/** Of `guard.ask`. */
export interface GuardRequestYes {
  ticket: string
  by: string
}

/** Of `guard.ask`. */
export interface GuardRequest {
  kind: 'prompt' | 'tool_call' | 'tool_answer' | 'reply' | (string & {})
  policies: Array<string>
  text?: string
  messages?: Array<GuardRequestMessages>
  tool?: GuardRequestTool
  map?: string
  talk?: string
  isBeginning?: boolean
  restore?: boolean
  language?: 'en' | 'de' | (string & {})
  yes?: GuardRequestYes
}

/** Of `guard.ask`. */
export interface GuardAnswerMessages {
  role: 'user' | 'assistant' | 'system' | 'tool' | (string & {})
  text: string
}

/** Of `guard.ask`. */
export interface GuardAnswerTool {
  name: string
  values?: Record<string, unknown>
  answer?: unknown
  onlyReads?: boolean
}

/** Of `guard.ask`. */
export interface GuardFind {
  what: 'value' | 'order' | 'topic' | 'harm' | 'rule' | 'server' | 'off_topic' | 'no_sense' | 'tool' | 'sign' | 'depth' | 'stop' | (string & {})
  kind: string
  name: string | null
  rule: 'note' | 'hide' | 'ask' | 'refuse' | (string & {})
  severity: 'low' | 'medium' | 'high' | 'critical' | (string & {})
  count: number
  at: Array<string>
}

/** Of `guard.ask`. */
export interface GuardAsk {
  question: string
  ticket: string
  until: string
}

/** Of `guard.ask`. */
export interface GuardAnswerOnly {
  topics: Array<string>
  says: string
}

/** Of `guard.ask`. */
export interface GuardAnswer {
  result: 'go_on' | 'changed' | 'ask_a_person' | 'blocked' | (string & {})
  text?: string
  messages?: Array<GuardAnswerMessages>
  tool?: GuardAnswerTool
  found: Array<GuardFind>
  gaps: Array<string>
  says: string | null
  ask: GuardAsk | null
  only: GuardAnswerOnly | null
  notPutBack: Array<string>
  settled: number | null
  map: string | null
  mapUntil: string | null
  policies: Array<string>
  call: string
}

/** Of `guard.restore`. */
export interface GuardRestored {
  text?: string
  value?: unknown
  notPutBack: Array<string>
  call: string
}

/** Of `guard.policies`. */
export interface GuardPolicy {
  name: string
  version: number
  title: string | null
  policy: unknown
}

/** Of `guard.policies`. */
export interface GuardPolicies {
  policies: Array<GuardPolicy>
}

/** Of `memory_entries.put`. */
export interface MemoryPlace {
  id: string
  version: number
}

/** Of `memory_entries.put`. */
export interface MemoryResult {
  is: 'kept' | 'changed' | 'known' | 'waits' | 'refused' | (string & {})
  key: string | null
  entry: MemoryPlace | null
  hidden: Array<string>
  why: 'invalid' | 'hidden' | 'harmful' | 'marked' | 'rules' | 'too_long' | 'kind' | 'owner' | 'no_right' | 'future' | 'over' | 'twice' | 'other_owner' | 'deleted' | 'said_no' | 'objected' | 'full' | (string & {}) | null
  message: string | null
}

/** Of `memory_entries.put`. */
export interface MemoryResults {
  entries: Array<MemoryResult>
}

/** Of `memory_entries.list`. */
export interface MemoryAgent {
  package: string
  agent: string
}

/** Of `memory_entries.list`. */
export interface MemoryEntry {
  id: string
  version: number
  owner: Record<string, unknown>
  text: string
  kind: string | null
  source: string | null
  key: string | null
  at: string
  writtenAt: string
  until: string
  by: 'program' | 'agent' | 'person' | (string & {})
  agent: MemoryAgent | null
}

/** Of `memory_entries.list`. */
export interface MemoryPage {
  entries: Array<MemoryEntry>
  next: string | null
}

/** Of `memory_entries.find`. */
export interface MemoryHit {
  id: string
  version: number
  owner: Record<string, unknown>
  text: string
  kind: string | null
  source: string | null
  key: string | null
  at: string
  writtenAt: string
  until: string
  by: 'program' | 'agent' | 'person' | (string & {})
  agent: MemoryAgent | null
  found: 'words' | 'meaning' | 'both' | (string & {})
  likeness: number | null
}

/** Of `memory_entries.find`. */
export interface MemoryFound {
  entries: Array<MemoryHit>
  more: boolean
  without: 'no_model' | 'not_ready' | 'away' | 'stopped' | 'late' | 'kept' | 'no_vector' | 'only_codes' | 'too_many' | 'service_away' | (string & {}) | null
}

/** Of `memory_entries.get`. */
export interface MemoryVersion {
  version: number
  text: string
  kind: string | null
  source: string | null
  at: string
  writtenAt: string
  by: 'program' | 'agent' | 'person' | (string & {})
  program: string | null
}

/** Of `memory_entries.get`. */
export interface MemoryHistory {
  id: string
  version: number
  owner: Record<string, unknown>
  text: string
  kind: string | null
  source: string | null
  key: string | null
  at: string
  writtenAt: string
  until: string
  by: 'program' | 'agent' | 'person' | (string & {})
  agent: MemoryAgent | null
  versions: Array<MemoryVersion>
}

/** Of `starts.list`. */
export interface StartInfoLimit {
  atOnce: number | null
  perHour: number | null
  perSender: number | null
}

/** Of `starts.list`. */
export interface StartInfoLine {
  waiting: number
  since: string
}

/** Of `starts.list`. */
export interface StartInfoHeld {
  runId: string
  runs: number
  since: string
}

/** Of `starts.list`. */
export interface StartInfoThanks {
  letters: number
  lastAt: string | null
}

/** Of `starts.list`. */
export interface StartInfoEvent {
  address: string
  proof: 'signature' | 'access_key' | (string & {})
  hasSecret: boolean
  form: 'standard' | 'github' | 'gitlab' | 'stripe' | 'shopify' | 'slack' | 'jira' | 'salesforce' | 'graph' | 'hmac' | 'header' | 'basic' | 'certificate' | (string & {}) | null
}

/** Of `starts.list`. */
export interface StartInfoSchedule {
  cron: string
  timeZone: string
  isNeverLate: boolean
  nextAt: string | null
  lastAt: string | null
  pausedAt: string | null
}

/** Of `starts.list`. */
export interface StartInfoAppWhat {
  en: string
  de: string
}

/** Of `starts.list`. */
export interface StartInfoAppProblem {
  code: string
  message: string
}

/** Of `starts.list`. */
export interface StartInfoAppEvents {
  address: string
  page: string | null
  hasSecret: boolean
}

/** Of `starts.list`. */
export interface StartInfoApp {
  connection: string
  app: string
  system: string
  start: string
  version: string
  what: StartInfoAppWhat | null
  everySeconds: number
  since: string | null
  askedAt: string | null
  eventAt: string | null
  problem: StartInfoAppProblem | null
  events: StartInfoAppEvents | null
}

/** Of `starts.list`. */
export interface StartInfo {
  id: string
  package: string
  workflow: string
  workflowTitle: string | null
  name: string
  title: string | null
  kind: 'manual' | 'api' | 'event' | 'app' | 'schedule' | (string & {})
  openTo: Array<string>
  isForYou: boolean
  limit: StartInfoLimit
  line: StartInfoLine | null
  held: Array<StartInfoHeld>
  thanks: StartInfoThanks | null
  event: StartInfoEvent | null
  schedule: StartInfoSchedule | null
  app: StartInfoApp | null
}

/** Of `starts.list`. */
export interface Starts {
  starts: Array<StartInfo>
}

/** Of `starts.form`. */
export interface StartFormStopped {
  form: 'pause' | 'end' | (string & {})
  since: string
  until: string | null
}

/** Of `starts.form`. */
export interface StartFormNeedsPersonConnections {
  id: string
  title: string
}

/** Of `starts.form`. */
export interface StartFormNeedsPersonLimits {
  id: string
  title: string
}

/** Of `starts.form`. */
export interface StartFormNeedsPersonQuestions {
  id: string
  title: string
}

/** Of `starts.form`. */
export interface StartFormNeedsPersonNamed {
  id: string
  title: string
}

/** Of `starts.form`. */
export interface StartFormNeedsPerson {
  connections: Array<StartFormNeedsPersonConnections>
  limits: Array<StartFormNeedsPersonLimits>
  questions?: Array<StartFormNeedsPersonQuestions>
  named?: Array<StartFormNeedsPersonNamed>
}

/** Of `starts.form`. */
export interface StartFormFilesLinks {
  place: string
  title: string
}

/** Of `starts.form`. */
export interface StartFormFiles {
  most: number
  ofArea: number
  together: number | null
  lookedBy: string | null
  links: Array<StartFormFilesLinks>
}

/** Of `starts.form`. */
export interface StartFormExamples {
  id: string
  title: string
  input: Record<string, unknown>
}

/** Of `starts.form`. */
export interface StartFormConnectionsChoicesLeadsTo {
  connection: string
  kind: string | null
  host: string | null
  state: 'works' | 'away' | 'paused' | 'not_tested' | 'gone' | (string & {})
}

/** Of `starts.form`. */
export interface StartFormConnectionsChoicesForKeys {
  id: string
  name: string | null
}

/** Of `starts.form`. */
export interface StartFormConnectionsChoicesFor {
  roles: Array<string>
  keys: Array<StartFormConnectionsChoicesForKeys>
}

/** Of `starts.form`. */
export interface StartFormConnectionsChoices {
  key: string
  title: string
  isForYou: boolean
  leadsTo: StartFormConnectionsChoicesLeadsTo | null
  for: StartFormConnectionsChoicesFor | null
}

/** Of `starts.form`. */
export interface StartFormConnections {
  name: string
  title: string | null
  usual: string | null
  choices: Array<StartFormConnectionsChoices>
}

/** Of `starts.form`. */
export interface StartFormClasses {
  id: 'unofficial' | 'official' | 'official-sensitive' | 'protected' | 'secret' | 'top-secret' | (string & {})
  name: string
}

/** Of `starts.form`. */
export interface StartForm {
  id: string
  kind: 'manual' | 'api' | 'event' | 'app' | 'schedule' | (string & {})
  title: string | null
  package: string
  packageTitle: string
  workflow: string
  workflowTitle: string
  description: string | null
  input: Record<string, unknown>
  stopped: StartFormStopped | null
  needsPerson: StartFormNeedsPerson | null
  isInYourName: boolean
  files: StartFormFiles | null
  examples: Array<StartFormExamples>
  connections: Array<StartFormConnections>
  classes: Array<StartFormClasses>
  realSystems: Array<string>
}

/** Of `runs.start`. */
export interface StartRequestWebhook {
  address: string
  events?: Array<'run.done' | 'run.failed' | 'run.waits' | 'approval.decided' | (string & {})>
}

/** Of `runs.start`. */
export interface StartRequestTryAgain {
  times: number
  pause?: string
  longer?: boolean
  notAfter?: string
  errors?: Array<'system_away' | 'time_up' | 'any' | (string & {})>
  begins?: 'unchanged' | 'from_start' | 'from_failed_step' | (string & {})
  tellEach?: boolean
}

/** Of `runs.start`. */
export interface StartRequest {
  input: Record<string, unknown>
  connections?: Record<string, string>
  class?: 'unofficial' | 'official' | 'official-sensitive' | 'protected' | 'secret' | 'top-secret' | (string & {})
  package?: string
  trigger?: string
  inMyName?: boolean
  trial?: boolean
  webhook?: StartRequestWebhook
  tryAgain?: StartRequestTryAgain
}

/** Of `runs.start`. */
export interface StartedWaitsForOwn {
  what: 'tokens' | 'runs' | (string & {})
  limit: number
  left: number
}

/** Of `runs.start`. */
export interface StartedWaitsFor {
  for: 'unit' | 'area' | 'package' | 'other_packages' | 'agent' | 'person' | 'access_key' | (string & {})
  package?: string
  agent?: string
  unit?: string | null
  per: 'hour' | 'day' | 'week' | 'month' | 'any_60_minutes' | 'any_24_hours' | 'any_7_days' | (string & {})
  until: string
  isHeld: boolean
  isClosed?: unknown
  isCall?: unknown
  isSlow?: unknown
  share?: 'full' | 'grows' | (string & {})
  says?: string
  own?: StartedWaitsForOwn
  seconds?: number
  message: string
}

/** Of `runs.start`. */
export interface Started {
  runId: string
  isNew: boolean
  cameAs?: number
  waitsFor?: StartedWaitsFor
  callsWebhook?: boolean
  isSeen?: unknown
}

/** Of `events.tell`. */
export interface TellRequest {
  event: string
  key: string
  value?: Record<string, unknown>
}

/** Of `events.tell`. */
export interface Told {
  heard: number
}

/** Of `files.get`. */
export interface FileInfoMadeByDrawn {
  model: string
  width: number
  height: number
}

/** Of `files.get`. */
export interface FileInfoMadeBy {
  agent: string | null
  step: string
  template: string | null
  drawn: FileInfoMadeByDrawn | null
}

/** Of `files.get`. */
export interface FileInfoProblem {
  code: string
  message: string
}

/** Of `files.get`. */
export interface FileInfoLock {
  state: 'closed' | 'partly' | 'open' | (string & {})
  how: 'own' | 'typed' | 'read' | (string & {}) | null
  openedAt: string | null
  mayOpen: boolean
}

/** Of `files.get`. */
export interface FileInfoLinked {
  place: string
  path: string
  stays: boolean
}

/** Of `files.get`. */
export interface FileInfoWrittenHolds {
  what: 'pages' | 'sheets' | 'rows' | 'slides' | 'script_out' | 'frame_out' | 'form_out' | 'style_out' | 'picture_out' | 'address_out' | 'link_out' | 'other_out' | (string & {})
  count: number
}

/** Of `files.get`. */
export interface FileInfoWritten {
  version: number
  newer: string | null
  madeFrom: string | null
  holds: Array<FileInfoWrittenHolds> | null
  standsIn: boolean
}

/** Of `files.get`. */
export interface FileInfoReadHolds {
  what: string
  count: number
}

/** Of `files.get`. */
export interface FileInfoReadNoticed {
  code: string
  count: number
}

/** Of `files.get`. */
export interface FileInfoRead {
  why: string | null
  holds: Array<FileInfoReadHolds>
  noticed: Array<FileInfoReadNoticed>
}

/** Of `files.get`. */
export interface FileInfoRecognised {
  pages: number
  words: number
  unsure: number
  unread: number
}

/** Of `files.get`. */
export interface FileInfoPapersLeft {
  from: number
  to: number
}

/** Of `files.get`. */
export interface FileInfoBaseDocument {
  name: string
  title: string
  version: number
  isNow: boolean
}

/** Of `files.get`. */
export interface FileInfoBase {
  id: string
  title: string
  document: FileInfoBaseDocument
}

/** Of `files.get`. */
export interface FileInfo {
  id: string
  name: string
  type: string
  size: number
  givenBy: string | null
  madeBy: FileInfoMadeBy | null
  addedAt: string
  question: string | null
  state: 'coming' | 'waiting' | 'ready' | 'refused' | (string & {})
  received: number
  digest: string | null
  problem: FileInfoProblem | null
  hasPassword: boolean
  lock: FileInfoLock | null
  lookedBy: string | null
  until: string | null
  linked: FileInfoLinked | null
  run: string | null
  written: FileInfoWritten | null
  isShut: boolean
  read: FileInfoRead | null
  recognised: FileInfoRecognised | null
  hasPictures: boolean
  papersLeft: Array<FileInfoPapersLeft> | null
  base: FileInfoBase | null
}

/** Of `runs.files`. */
export interface RunFileMadeByDrawn {
  model: string
  width: number
  height: number
}

/** Of `runs.files`. */
export interface RunFileMadeBy {
  agent: string | null
  step: string
  template: string | null
  drawn: RunFileMadeByDrawn | null
}

/** Of `runs.files`. */
export interface RunFileProblem {
  code: string
  message: string
}

/** Of `runs.files`. */
export interface RunFileLock {
  state: 'closed' | 'partly' | 'open' | (string & {})
  how: 'own' | 'typed' | 'read' | (string & {}) | null
  openedAt: string | null
  mayOpen: boolean
}

/** Of `runs.files`. */
export interface RunFileLinked {
  place: string
  path: string
  stays: boolean
}

/** Of `runs.files`. */
export interface RunFileWrittenHolds {
  what: 'pages' | 'sheets' | 'rows' | 'slides' | 'script_out' | 'frame_out' | 'form_out' | 'style_out' | 'picture_out' | 'address_out' | 'link_out' | 'other_out' | (string & {})
  count: number
}

/** Of `runs.files`. */
export interface RunFileWritten {
  version: number
  newer: string | null
  madeFrom: string | null
  holds: Array<RunFileWrittenHolds> | null
  standsIn: boolean
}

/** Of `runs.files`. */
export interface RunFileReadHolds {
  what: string
  count: number
}

/** Of `runs.files`. */
export interface RunFileReadNoticed {
  code: string
  count: number
}

/** Of `runs.files`. */
export interface RunFileRead {
  why: string | null
  holds: Array<RunFileReadHolds>
  noticed: Array<RunFileReadNoticed>
}

/** Of `runs.files`. */
export interface RunFileRecognised {
  pages: number
  words: number
  unsure: number
  unread: number
}

/** Of `runs.files`. */
export interface RunFilePapersLeft {
  from: number
  to: number
}

/** Of `runs.files`. */
export interface RunFile {
  id: string
  name: string
  type: string
  size: number
  givenBy: string | null
  madeBy: RunFileMadeBy | null
  addedAt: string
  question: string | null
  state: 'coming' | 'waiting' | 'ready' | 'refused' | (string & {})
  received: number
  digest: string | null
  problem: RunFileProblem | null
  hasPassword: boolean
  lock: RunFileLock | null
  lookedBy: string | null
  until: string | null
  linked: RunFileLinked | null
  run: string | null
  written: RunFileWritten | null
  isShut: boolean
  read: RunFileRead | null
  recognised: RunFileRecognised | null
  hasPictures: boolean
  papersLeft: Array<RunFilePapersLeft> | null
}

/** Of `runs.files`. */
export interface RunFiles {
  files: Array<RunFile>
  hidden: number
}

/** Of `runs.list`. */
export interface RunRowStartedBy {
  kind: 'person' | 'api' | 'schedule' | 'event' | 'workflow' | (string & {})
  id: string
  name: string | null
}

/** Of `runs.list`. */
export interface RunRowWaitsForPages {
  read: number
  of: number
}

/** Of `runs.list`. */
export interface RunRowWaitsFor {
  about: 'approval' | 'question' | 'event' | 'time' | 'worker' | 'agent' | 'connection' | 'file' | 'stop' | 'model' | (string & {})
  id: string
  role: string | null
  people: Array<string>
  name: string | null
  key: string | null
  since: string
  until: string | null
  pages: RunRowWaitsForPages | null
}

/** Of `runs.list`. */
export interface RunRowDoor {
  agent: string
  namedCase: boolean
}

/** Of `runs.list`. */
export interface RunRowConnections {
  name: string
  nameTitle: string | null
  key: string
  title: string | null
}

/** Of `runs.list`. */
export interface RunRowFactsTools {
  id: string
  title: string | null
  times: number
  errors: number
  tookMs: number
}

/** Of `runs.list`. */
export interface RunRowFacts {
  version: string
  tookMs: number | null
  isWorking: boolean
  tools: Array<RunRowFactsTools>
  tags: Array<string>
}

/** Of `runs.list`. */
export interface RunRow {
  id: string
  caseKey: string
  subject: string | null
  package: string
  workflow: string
  state: 'queued' | 'running' | 'waiting' | 'paused' | 'done' | 'failed' | 'canceled' | 'overdue' | (string & {})
  startedBy: RunRowStartedBy
  isTest: boolean
  createdAt: string
  endedAt: string | null
  deadlineAt: string | null
  costUsd: string
  waitsFor: Array<RunRowWaitsFor>
  door: RunRowDoor | null
  cameBack?: number
  connections?: Array<RunRowConnections>
  workflowTitle: string | null
  facts?: RunRowFacts | null
}

/** Of `runs.list`. */
export interface RunPage {
  runs: Array<RunRow>
  next: string | null
  timeZone?: string
}

/** Of `runs.get`. */
export interface RunInfoStartedBy {
  kind: 'person' | 'api' | 'schedule' | 'event' | 'workflow' | (string & {})
  id: string
  name: string | null
}

/** Of `runs.get`. */
export interface RunInfoWaitsForPages {
  read: number
  of: number
}

/** Of `runs.get`. */
export interface RunInfoWaitsFor {
  about: 'approval' | 'question' | 'event' | 'time' | 'worker' | 'agent' | 'connection' | 'file' | 'stop' | 'model' | (string & {})
  id: string
  role: string | null
  people: Array<string>
  name: string | null
  key: string | null
  since: string
  until: string | null
  pages: RunInfoWaitsForPages | null
}

/** Of `runs.get`. */
export interface RunInfoDoor {
  agent: string
  namedCase: boolean
}

/** Of `runs.get`. */
export interface RunInfoConnections {
  name: string
  nameTitle: string | null
  key: string
  title: string | null
}

/** Of `runs.get`. */
export interface RunInfoRelease {
  version: string
  digest: string
  state: 'installed' | 'retired' | 'revoked' | (string & {})
}

/** Of `runs.get`. */
export interface RunInfoChildren {
  id: string
  package: string
  workflow: string
  subject: string | null
  state: 'queued' | 'running' | 'waiting' | 'paused' | 'done' | 'failed' | 'canceled' | 'overdue' | (string & {})
  step: string | null
}

/** Of `runs.get`. */
export interface RunInfoOthersUses {
  package: string
  range: string
  version: string | null
  problem: string | null
}

/** Of `runs.get`. */
export interface RunInfoOthersCalledBy {
  package: string
  version: string
  agent: string | null
}

/** Of `runs.get`. */
export interface RunInfoOthers {
  uses: Array<RunInfoOthersUses>
  calledBy: RunInfoOthersCalledBy | null
}

/** Of `runs.get`. */
export interface RunInfoError {
  code: string
  step: string | null
}

/** Of `runs.get`. */
export interface RunInfoGoesOnFromAfter {
  id: string
  workflow: string
  state: 'queued' | 'running' | 'waiting' | 'paused' | 'done' | 'failed' | 'canceled' | 'overdue' | (string & {})
}

/** Of `runs.get`. */
export interface RunInfoGoesOnFrom {
  step: string
  after: RunInfoGoesOnFromAfter | null
}

/** Of `runs.get`. */
export interface RunInfoRepeats {
  run: string
  from: Array<string> | null
}

/** Of `runs.get`. */
export interface RunInfoRepeatedBy {
  id: string
  state: 'queued' | 'running' | 'waiting' | 'paused' | 'done' | 'failed' | 'canceled' | 'overdue' | (string & {})
  createdAt: string
  by: string | null
}

/** Of `runs.get`. */
export interface RunInfoThroughKey {
  id: string
  name: string | null
}

/** Of `runs.get`. */
export interface RunInfoCameAgain {
  came: number
  read: number
  run: string
  toRead: number
}

/** Of `runs.get`. */
export interface RunInfoLetterBefore {
  at: string
  run: string | null
  state: 'queued' | 'running' | 'waiting' | 'paused' | 'done' | 'failed' | 'canceled' | 'overdue' | (string & {}) | null
}

/** Of `runs.get`. */
export interface RunInfoNamesStepsPlanMoney {
  amount: string
  currency: string
}

/** Of `runs.get`. */
export interface RunInfoNamesStepsPlan {
  goal: string
  max: number
  atOnce: number
  rounds: number
  money: RunInfoNamesStepsPlanMoney
  tokens?: number
  timeoutMs?: number
}

/** Of `runs.get`. */
export interface RunInfoNamesSteps {
  title: string
  kind: string
  parent: string | null
  branch?: string
  classes?: Record<string, string>
  plan?: RunInfoNamesStepsPlan
}

/** Of `runs.get`. */
export interface RunInfoNamesRulesVariantsBy {
  field: string
  title: string
}

/** Of `runs.get`. */
export interface RunInfoNamesRulesVariantsOf {
  title: string
  note?: string
  notes: Record<string, string>
}

/** Of `runs.get`. */
export interface RunInfoNamesRulesVariants {
  by: RunInfoNamesRulesVariantsBy
  of: Record<string, RunInfoNamesRulesVariantsOf>
}

/** Of `runs.get`. */
export interface RunInfoNamesRules {
  title: string
  notes: Record<string, string>
  variants?: RunInfoNamesRulesVariants
}

/** Of `runs.get`. */
export interface RunInfoNamesOthers {
  title: string
  workflows: Record<string, string>
  agents: Record<string, string>
}

/** Of `runs.get`. */
export interface RunInfoNames {
  workflows: Record<string, string>
  steps: Record<string, RunInfoNamesSteps>
  tools: Record<string, string>
  undo: Array<string>
  rules: Record<string, RunInfoNamesRules>
  agents: Record<string, string>
  connections?: Record<string, string>
  others?: Record<string, RunInfoNamesOthers>
}

/** Of `runs.get`. */
export interface RunInfoKnowledgeDocuments {
  name: string
  title: string | null
  what: 'put' | 'remove' | (string & {})
  wasThere: boolean
  why: string | null
}

/** Of `runs.get`. */
export interface RunInfoKnowledge {
  step: string
  at: string
  base: string
  baseTitle: string | null
  state: 'reads' | 'waits' | 'answers' | 'refused' | 'unreadable' | 'replaced' | 'gone' | (string & {})
  version: number | null
  count: number
  documents: Array<RunInfoKnowledgeDocuments>
  mayOpen: boolean
}

/** Of `runs.get`. */
export interface RunInfoFactsTools {
  id: string
  title: string | null
  times: number
  errors: number
  tookMs: number
}

/** Of `runs.get`. */
export interface RunInfoFacts {
  version: string
  tookMs: number | null
  isWorking: boolean
  tools: Array<RunInfoFactsTools>
  tags: Array<string>
}

/** Of `runs.get`. */
export interface RunInfoBudgetOwn {
  what: 'tokens' | 'runs' | (string & {})
  limit: number
  left: number
}

/** Of `runs.get`. */
export interface RunInfoBudget {
  for: 'unit' | 'area' | 'package' | 'other_packages' | 'agent' | 'person' | 'access_key' | (string & {})
  package?: string
  agent?: string
  unit?: string | null
  per: 'hour' | 'day' | 'week' | 'month' | 'any_60_minutes' | 'any_24_hours' | 'any_7_days' | (string & {})
  until: string
  isHeld: boolean
  isClosed?: unknown
  isCall?: unknown
  isSlow?: unknown
  share?: 'full' | 'grows' | (string & {})
  says?: string
  own?: RunInfoBudgetOwn
  seconds?: number
  message: string
}

/** Of `runs.get`. */
export interface RunInfo {
  id: string
  caseKey: string
  subject: string | null
  package: string
  workflow: string
  state: 'queued' | 'running' | 'waiting' | 'paused' | 'done' | 'failed' | 'canceled' | 'overdue' | (string & {})
  startedBy: RunInfoStartedBy
  isTest: boolean
  createdAt: string
  endedAt: string | null
  deadlineAt: string | null
  costUsd: string
  waitsFor: Array<RunInfoWaitsFor>
  door: RunInfoDoor | null
  cameBack?: number
  connections?: Array<RunInfoConnections>
  release: RunInfoRelease
  parentRunId: string | null
  children: Array<RunInfoChildren>
  moreChildren?: number
  others?: RunInfoOthers
  error: RunInfoError | null
  goesOnFrom: RunInfoGoesOnFrom | null
  repeats: RunInfoRepeats | null
  repeatedBy: Array<RunInfoRepeatedBy>
  hasTries?: boolean
  throughKey?: RunInfoThroughKey
  cameAgain: RunInfoCameAgain | null
  letterBefore?: RunInfoLetterBefore
  isSettled: boolean
  events: number
  lastEventAt: string | null
  values: 'shown' | 'own' | 'own_conversation' | 'hidden' | 'conversation' | 'deleted' | (string & {})
  conversation: string | null
  recordDeleted: boolean
  hasDecisionRecord: boolean
  names: RunInfoNames
  searches?: Record<string, string>
  bases?: Record<string, string>
  knowledge?: Array<RunInfoKnowledge>
  facts?: RunInfoFacts | null
  budget?: RunInfoBudget | null
  heldAt?: string
}

/** Of `webhooks.list`. */
export interface WebhookInfoSecret {
  source: 'stored' | 'vault' | 'aws' | 'azure' | (string & {})
  reference: string | null
  since: string
  oldUntil: string | null
}

/** Of `webhooks.list`. */
export interface WebhookInfoOff {
  since: string
  why: 'person' | 'gone' | 'failed' | (string & {})
}

/** Of `webhooks.list`. */
export interface WebhookInfoLast {
  at: string
  status: number | null
  code: string | null
  tookMs: number | null
  again: string | null
}

/** Of `webhooks.list`. */
export interface WebhookInfo {
  id: string
  kind: 'address' | 'host' | (string & {})
  address: string
  events: Array<string>
  workflows: Array<string> | null
  withOutput: boolean
  version: number
  addedAt: string
  addedBy: string
  secret: WebhookInfoSecret
  off: WebhookInfoOff | null
  waiting: number
  last: WebhookInfoLast | null
}

/** Of `webhooks.list`. */
export interface WebhooksWorkflows {
  id: string
  title: string
}

/** Of `webhooks.list`. */
export interface Webhooks {
  webhooks: Array<WebhookInfo>
  workflows: Array<WebhooksWorkflows>
  services: Array<'vault' | 'aws' | 'azure' | (string & {})>
}

/** Of `webhook_calls.list`. */
export interface WebhookCall {
  id: string
  webhook: string
  address: string
  event: string
  run: string | null
  number: number | null
  state: 'waits' | 'sent' | 'given_up' | 'not_needed' | (string & {})
  at: string
  tries: number
  triedAt: string | null
  again: string | null
  status: number | null
  code: string | null
  tookMs: number | null
  canSendAgain: boolean
}

/** Of `webhook_calls.list`. */
export interface WebhookCalls {
  calls: Array<WebhookCall>
  next: string | null
}
