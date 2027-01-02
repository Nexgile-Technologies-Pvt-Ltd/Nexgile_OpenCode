"""Written by scripts/agent-clients.ts from docs/agents/runtime-openapi.json. Do not change it by hand: run `bun run agents:clients`."""

from __future__ import annotations

from typing import Any, Literal, TypedDict

ROUTES = """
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
"""
"""Each route that a program may call: its name, its method and its address."""


class _MeAreasSees(TypedDict, total=False):
    bases: bool
    alerts: bool
    studio: bool
    help: bool


class MeAreasSees(_MeAreasSees):
    """Of `me.get`."""

    starts: bool
    runs: bool


class MeAreasClasses(TypedDict):
    """Of `me.get`."""

    id: Literal["unofficial", "official", "official-sensitive", "protected", "secret", "top-secret"] | str
    name: str


class MeAreasAbsence(TypedDict):
    """Of `me.get`."""

    firstDay: str
    lastDay: str
    isNow: bool
    saidBy: Literal["self", "administrator"] | str


class _MeAreas(TypedDict, total=False):
    features: list[Literal["a2a", "across", "alerts", "answer_sources", "app_sources", "budgets", "changes_overview", "channels", "chat", "computers", "connections", "event_addresses", "files", "flows", "hosted", "knowledge", "knowledge_facts", "mcp", "memory", "model_choice", "models", "organization_rules", "outside_index", "programs", "public_agents", "quality", "questions", "run_questions", "runs", "schedules", "sealed_box", "settings", "signs", "start_lists", "tours", "translations", "usage", "web", "workbench"] | str]
    classes: list[MeAreasClasses]
    isCheck: Any
    isForTests: Any
    absence: MeAreasAbsence


class MeAreas(_MeAreas):
    """Of `me.get`."""

    id: str
    name: str
    roles: list[str]
    sees: MeAreasSees


class Me(TypedDict):
    """Of `me.get`."""

    kind: Literal["person", "access_key"] | str
    id: str
    name: str
    email: str | None
    areas: list[MeAreas]
    version: str
    development: bool


class GuardRequestMessages(TypedDict):
    """Of `guard.ask`."""

    role: Literal["user", "assistant", "system", "tool"] | str
    text: str


class _GuardRequestTool(TypedDict, total=False):
    values: dict[str, Any]
    answer: Any
    onlyReads: bool


class GuardRequestTool(_GuardRequestTool):
    """Of `guard.ask`."""

    name: str


class GuardRequestYes(TypedDict):
    """Of `guard.ask`."""

    ticket: str
    by: str


class _GuardRequest(TypedDict, total=False):
    text: str
    messages: list[GuardRequestMessages]
    tool: GuardRequestTool
    map: str
    talk: str
    isBeginning: bool
    restore: bool
    language: Literal["en", "de"] | str
    yes: GuardRequestYes


class GuardRequest(_GuardRequest):
    """Of `guard.ask`."""

    kind: Literal["prompt", "tool_call", "tool_answer", "reply"] | str
    policies: list[str]


class GuardAnswerMessages(TypedDict):
    """Of `guard.ask`."""

    role: Literal["user", "assistant", "system", "tool"] | str
    text: str


class _GuardAnswerTool(TypedDict, total=False):
    values: dict[str, Any]
    answer: Any
    onlyReads: bool


class GuardAnswerTool(_GuardAnswerTool):
    """Of `guard.ask`."""

    name: str


class GuardFind(TypedDict):
    """Of `guard.ask`."""

    what: Literal["value", "order", "topic", "harm", "rule", "server", "off_topic", "no_sense", "tool", "sign", "depth", "stop"] | str
    kind: str
    name: str | None
    rule: Literal["note", "hide", "ask", "refuse"] | str
    severity: Literal["low", "medium", "high", "critical"] | str
    count: int
    at: list[str]


class GuardAsk(TypedDict):
    """Of `guard.ask`."""

    question: str
    ticket: str
    until: str


class GuardAnswerOnly(TypedDict):
    """Of `guard.ask`."""

    topics: list[str]
    says: str


class _GuardAnswer(TypedDict, total=False):
    text: str
    messages: list[GuardAnswerMessages]
    tool: GuardAnswerTool


class GuardAnswer(_GuardAnswer):
    """Of `guard.ask`."""

    result: Literal["go_on", "changed", "ask_a_person", "blocked"] | str
    found: list[GuardFind]
    gaps: list[str]
    says: str | None
    ask: GuardAsk | None
    only: GuardAnswerOnly | None
    notPutBack: list[str]
    settled: int | None
    map: str | None
    mapUntil: str | None
    policies: list[str]
    call: str


class _GuardRestored(TypedDict, total=False):
    text: str
    value: Any


class GuardRestored(_GuardRestored):
    """Of `guard.restore`."""

    notPutBack: list[str]
    call: str


class GuardPolicy(TypedDict):
    """Of `guard.policies`."""

    name: str
    version: int
    title: str | None
    policy: Any


class GuardPolicies(TypedDict):
    """Of `guard.policies`."""

    policies: list[GuardPolicy]


class MemoryPlace(TypedDict):
    """Of `memory_entries.put`."""

    id: str
    version: int


MemoryResult = TypedDict("MemoryResult", {"is": "Literal['kept', 'changed', 'known', 'waits', 'refused'] | str", "key": "str | None", "entry": "MemoryPlace | None", "hidden": "list[str]", "why": "Literal['invalid', 'hidden', 'harmful', 'marked', 'rules', 'too_long', 'kind', 'owner', 'no_right', 'future', 'over', 'twice', 'other_owner', 'deleted', 'said_no', 'objected', 'full'] | str | None", "message": "str | None"})


class MemoryResults(TypedDict):
    """Of `memory_entries.put`."""

    entries: list[MemoryResult]


class MemoryAgent(TypedDict):
    """Of `memory_entries.list`."""

    package: str
    agent: str


class MemoryEntry(TypedDict):
    """Of `memory_entries.list`."""

    id: str
    version: int
    owner: dict[str, Any]
    text: str
    kind: str | None
    source: str | None
    key: str | None
    at: str
    writtenAt: str
    until: str
    by: Literal["program", "agent", "person"] | str
    agent: MemoryAgent | None


class MemoryPage(TypedDict):
    """Of `memory_entries.list`."""

    entries: list[MemoryEntry]
    next: str | None


class MemoryHit(TypedDict):
    """Of `memory_entries.find`."""

    id: str
    version: int
    owner: dict[str, Any]
    text: str
    kind: str | None
    source: str | None
    key: str | None
    at: str
    writtenAt: str
    until: str
    by: Literal["program", "agent", "person"] | str
    agent: MemoryAgent | None
    found: Literal["words", "meaning", "both"] | str
    likeness: float | None


class MemoryFound(TypedDict):
    """Of `memory_entries.find`."""

    entries: list[MemoryHit]
    more: bool
    without: Literal["no_model", "not_ready", "away", "stopped", "late", "kept", "no_vector", "only_codes", "too_many", "service_away"] | str | None


class MemoryVersion(TypedDict):
    """Of `memory_entries.get`."""

    version: int
    text: str
    kind: str | None
    source: str | None
    at: str
    writtenAt: str
    by: Literal["program", "agent", "person"] | str
    program: str | None


class MemoryHistory(TypedDict):
    """Of `memory_entries.get`."""

    id: str
    version: int
    owner: dict[str, Any]
    text: str
    kind: str | None
    source: str | None
    key: str | None
    at: str
    writtenAt: str
    until: str
    by: Literal["program", "agent", "person"] | str
    agent: MemoryAgent | None
    versions: list[MemoryVersion]


class StartInfoLimit(TypedDict):
    """Of `starts.list`."""

    atOnce: int | None
    perHour: int | None
    perSender: int | None


class StartInfoLine(TypedDict):
    """Of `starts.list`."""

    waiting: int
    since: str


class StartInfoHeld(TypedDict):
    """Of `starts.list`."""

    runId: str
    runs: int
    since: str


class StartInfoThanks(TypedDict):
    """Of `starts.list`."""

    letters: int
    lastAt: str | None


class StartInfoEvent(TypedDict):
    """Of `starts.list`."""

    address: str
    proof: Literal["signature", "access_key"] | str
    hasSecret: bool
    form: Literal["standard", "github", "gitlab", "stripe", "shopify", "slack", "jira", "salesforce", "graph", "hmac", "header", "basic", "certificate"] | str | None


class StartInfoSchedule(TypedDict):
    """Of `starts.list`."""

    cron: str
    timeZone: str
    isNeverLate: bool
    nextAt: str | None
    lastAt: str | None
    pausedAt: str | None


class StartInfoAppWhat(TypedDict):
    """Of `starts.list`."""

    en: str
    de: str


class StartInfoAppProblem(TypedDict):
    """Of `starts.list`."""

    code: str
    message: str


class StartInfoAppEvents(TypedDict):
    """Of `starts.list`."""

    address: str
    page: str | None
    hasSecret: bool


class StartInfoApp(TypedDict):
    """Of `starts.list`."""

    connection: str
    app: str
    system: str
    start: str
    version: str
    what: StartInfoAppWhat | None
    everySeconds: int
    since: str | None
    askedAt: str | None
    eventAt: str | None
    problem: StartInfoAppProblem | None
    events: StartInfoAppEvents | None


class StartInfo(TypedDict):
    """Of `starts.list`."""

    id: str
    package: str
    workflow: str
    workflowTitle: str | None
    name: str
    title: str | None
    kind: Literal["manual", "api", "event", "app", "schedule"] | str
    openTo: list[str]
    isForYou: bool
    limit: StartInfoLimit
    line: StartInfoLine | None
    held: list[StartInfoHeld]
    thanks: StartInfoThanks | None
    event: StartInfoEvent | None
    schedule: StartInfoSchedule | None
    app: StartInfoApp | None


class Starts(TypedDict):
    """Of `starts.list`."""

    starts: list[StartInfo]


class StartFormStopped(TypedDict):
    """Of `starts.form`."""

    form: Literal["pause", "end"] | str
    since: str
    until: str | None


class StartFormNeedsPersonConnections(TypedDict):
    """Of `starts.form`."""

    id: str
    title: str


class StartFormNeedsPersonLimits(TypedDict):
    """Of `starts.form`."""

    id: str
    title: str


class StartFormNeedsPersonQuestions(TypedDict):
    """Of `starts.form`."""

    id: str
    title: str


class StartFormNeedsPersonNamed(TypedDict):
    """Of `starts.form`."""

    id: str
    title: str


class _StartFormNeedsPerson(TypedDict, total=False):
    questions: list[StartFormNeedsPersonQuestions]
    named: list[StartFormNeedsPersonNamed]


class StartFormNeedsPerson(_StartFormNeedsPerson):
    """Of `starts.form`."""

    connections: list[StartFormNeedsPersonConnections]
    limits: list[StartFormNeedsPersonLimits]


class StartFormFilesLinks(TypedDict):
    """Of `starts.form`."""

    place: str
    title: str


class StartFormFiles(TypedDict):
    """Of `starts.form`."""

    most: int
    ofArea: int
    together: int | None
    lookedBy: str | None
    links: list[StartFormFilesLinks]


class StartFormExamples(TypedDict):
    """Of `starts.form`."""

    id: str
    title: str
    input: dict[str, Any]


class StartFormConnectionsChoicesLeadsTo(TypedDict):
    """Of `starts.form`."""

    connection: str
    kind: str | None
    host: str | None
    state: Literal["works", "away", "paused", "not_tested", "gone"] | str


class StartFormConnectionsChoicesForKeys(TypedDict):
    """Of `starts.form`."""

    id: str
    name: str | None


class StartFormConnectionsChoicesFor(TypedDict):
    """Of `starts.form`."""

    roles: list[str]
    keys: list[StartFormConnectionsChoicesForKeys]


StartFormConnectionsChoices = TypedDict("StartFormConnectionsChoices", {"key": "str", "title": "str", "isForYou": "bool", "leadsTo": "StartFormConnectionsChoicesLeadsTo | None", "for": "StartFormConnectionsChoicesFor | None"})


class StartFormConnections(TypedDict):
    """Of `starts.form`."""

    name: str
    title: str | None
    usual: str | None
    choices: list[StartFormConnectionsChoices]


class StartFormClasses(TypedDict):
    """Of `starts.form`."""

    id: Literal["unofficial", "official", "official-sensitive", "protected", "secret", "top-secret"] | str
    name: str


class StartForm(TypedDict):
    """Of `starts.form`."""

    id: str
    kind: Literal["manual", "api", "event", "app", "schedule"] | str
    title: str | None
    package: str
    packageTitle: str
    workflow: str
    workflowTitle: str
    description: str | None
    input: dict[str, Any]
    stopped: StartFormStopped | None
    needsPerson: StartFormNeedsPerson | None
    isInYourName: bool
    files: StartFormFiles | None
    examples: list[StartFormExamples]
    connections: list[StartFormConnections]
    classes: list[StartFormClasses]
    realSystems: list[str]


class _StartRequestWebhook(TypedDict, total=False):
    events: list[Literal["run.done", "run.failed", "run.waits", "approval.decided"] | str]


class StartRequestWebhook(_StartRequestWebhook):
    """Of `runs.start`."""

    address: str


class _StartRequestTryAgain(TypedDict, total=False):
    pause: str
    longer: bool
    notAfter: str
    errors: list[Literal["system_away", "time_up", "any"] | str]
    begins: Literal["unchanged", "from_start", "from_failed_step"] | str
    tellEach: bool


class StartRequestTryAgain(_StartRequestTryAgain):
    """Of `runs.start`."""

    times: int


_StartRequest = TypedDict("_StartRequest", {"connections": "dict[str, str]", "class": "Literal['unofficial', 'official', 'official-sensitive', 'protected', 'secret', 'top-secret'] | str", "package": "str", "trigger": "str", "inMyName": "bool", "trial": "bool", "webhook": "StartRequestWebhook", "tryAgain": "StartRequestTryAgain"}, total=False)


class StartRequest(_StartRequest):
    """Of `runs.start`."""

    input: dict[str, Any]


class StartedWaitsForOwn(TypedDict):
    """Of `runs.start`."""

    what: Literal["tokens", "runs"] | str
    limit: int
    left: int


class _StartedWaitsFor(TypedDict, total=False):
    package: str
    agent: str
    unit: str | None
    isClosed: Any
    isCall: Any
    isSlow: Any
    share: Literal["full", "grows"] | str
    says: str
    own: StartedWaitsForOwn
    seconds: int


_StartedWaitsForAlways = TypedDict("_StartedWaitsForAlways", {"for": "Literal['unit', 'area', 'package', 'other_packages', 'agent', 'person', 'access_key'] | str", "per": "Literal['hour', 'day', 'week', 'month', 'any_60_minutes', 'any_24_hours', 'any_7_days'] | str", "until": "str", "isHeld": "bool", "message": "str"})


class StartedWaitsFor(_StartedWaitsForAlways, _StartedWaitsFor):
    """Of `runs.start`."""


class _Started(TypedDict, total=False):
    cameAs: int
    waitsFor: StartedWaitsFor
    callsWebhook: bool
    isSeen: Any


class Started(_Started):
    """Of `runs.start`."""

    runId: str
    isNew: bool


class _TellRequest(TypedDict, total=False):
    value: dict[str, Any]


class TellRequest(_TellRequest):
    """Of `events.tell`."""

    event: str
    key: str


class Told(TypedDict):
    """Of `events.tell`."""

    heard: float


class FileInfoMadeByDrawn(TypedDict):
    """Of `files.get`."""

    model: str
    width: int
    height: int


class FileInfoMadeBy(TypedDict):
    """Of `files.get`."""

    agent: str | None
    step: str
    template: str | None
    drawn: FileInfoMadeByDrawn | None


class FileInfoProblem(TypedDict):
    """Of `files.get`."""

    code: str
    message: str


class FileInfoLock(TypedDict):
    """Of `files.get`."""

    state: Literal["closed", "partly", "open"] | str
    how: Literal["own", "typed", "read"] | str | None
    openedAt: str | None
    mayOpen: bool


class FileInfoLinked(TypedDict):
    """Of `files.get`."""

    place: str
    path: str
    stays: bool


class FileInfoWrittenHolds(TypedDict):
    """Of `files.get`."""

    what: Literal["pages", "sheets", "rows", "slides", "script_out", "frame_out", "form_out", "style_out", "picture_out", "address_out", "link_out", "other_out"] | str
    count: int


class FileInfoWritten(TypedDict):
    """Of `files.get`."""

    version: int
    newer: str | None
    madeFrom: str | None
    holds: list[FileInfoWrittenHolds] | None
    standsIn: bool


class FileInfoReadHolds(TypedDict):
    """Of `files.get`."""

    what: str
    count: int


class FileInfoReadNoticed(TypedDict):
    """Of `files.get`."""

    code: str
    count: int


class FileInfoRead(TypedDict):
    """Of `files.get`."""

    why: str | None
    holds: list[FileInfoReadHolds]
    noticed: list[FileInfoReadNoticed]


class FileInfoRecognised(TypedDict):
    """Of `files.get`."""

    pages: int
    words: int
    unsure: int
    unread: int


FileInfoPapersLeft = TypedDict("FileInfoPapersLeft", {"from": "int", "to": "int"})


class FileInfoBaseDocument(TypedDict):
    """Of `files.get`."""

    name: str
    title: str
    version: int
    isNow: bool


class FileInfoBase(TypedDict):
    """Of `files.get`."""

    id: str
    title: str
    document: FileInfoBaseDocument


class FileInfo(TypedDict):
    """Of `files.get`."""

    id: str
    name: str
    type: str
    size: int
    givenBy: str | None
    madeBy: FileInfoMadeBy | None
    addedAt: str
    question: str | None
    state: Literal["coming", "waiting", "ready", "refused"] | str
    received: int
    digest: str | None
    problem: FileInfoProblem | None
    hasPassword: bool
    lock: FileInfoLock | None
    lookedBy: str | None
    until: str | None
    linked: FileInfoLinked | None
    run: str | None
    written: FileInfoWritten | None
    isShut: bool
    read: FileInfoRead | None
    recognised: FileInfoRecognised | None
    hasPictures: bool
    papersLeft: list[FileInfoPapersLeft] | None
    base: FileInfoBase | None


class RunFileMadeByDrawn(TypedDict):
    """Of `runs.files`."""

    model: str
    width: int
    height: int


class RunFileMadeBy(TypedDict):
    """Of `runs.files`."""

    agent: str | None
    step: str
    template: str | None
    drawn: RunFileMadeByDrawn | None


class RunFileProblem(TypedDict):
    """Of `runs.files`."""

    code: str
    message: str


class RunFileLock(TypedDict):
    """Of `runs.files`."""

    state: Literal["closed", "partly", "open"] | str
    how: Literal["own", "typed", "read"] | str | None
    openedAt: str | None
    mayOpen: bool


class RunFileLinked(TypedDict):
    """Of `runs.files`."""

    place: str
    path: str
    stays: bool


class RunFileWrittenHolds(TypedDict):
    """Of `runs.files`."""

    what: Literal["pages", "sheets", "rows", "slides", "script_out", "frame_out", "form_out", "style_out", "picture_out", "address_out", "link_out", "other_out"] | str
    count: int


class RunFileWritten(TypedDict):
    """Of `runs.files`."""

    version: int
    newer: str | None
    madeFrom: str | None
    holds: list[RunFileWrittenHolds] | None
    standsIn: bool


class RunFileReadHolds(TypedDict):
    """Of `runs.files`."""

    what: str
    count: int


class RunFileReadNoticed(TypedDict):
    """Of `runs.files`."""

    code: str
    count: int


class RunFileRead(TypedDict):
    """Of `runs.files`."""

    why: str | None
    holds: list[RunFileReadHolds]
    noticed: list[RunFileReadNoticed]


class RunFileRecognised(TypedDict):
    """Of `runs.files`."""

    pages: int
    words: int
    unsure: int
    unread: int


RunFilePapersLeft = TypedDict("RunFilePapersLeft", {"from": "int", "to": "int"})


class RunFile(TypedDict):
    """Of `runs.files`."""

    id: str
    name: str
    type: str
    size: int
    givenBy: str | None
    madeBy: RunFileMadeBy | None
    addedAt: str
    question: str | None
    state: Literal["coming", "waiting", "ready", "refused"] | str
    received: int
    digest: str | None
    problem: RunFileProblem | None
    hasPassword: bool
    lock: RunFileLock | None
    lookedBy: str | None
    until: str | None
    linked: RunFileLinked | None
    run: str | None
    written: RunFileWritten | None
    isShut: bool
    read: RunFileRead | None
    recognised: RunFileRecognised | None
    hasPictures: bool
    papersLeft: list[RunFilePapersLeft] | None


class RunFiles(TypedDict):
    """Of `runs.files`."""

    files: list[RunFile]
    hidden: int


class RunRowStartedBy(TypedDict):
    """Of `runs.list`."""

    kind: Literal["person", "api", "schedule", "event", "workflow"] | str
    id: str
    name: str | None


class RunRowWaitsForPages(TypedDict):
    """Of `runs.list`."""

    read: int
    of: int


class RunRowWaitsFor(TypedDict):
    """Of `runs.list`."""

    about: Literal["approval", "question", "event", "time", "worker", "agent", "connection", "file", "stop", "model"] | str
    id: str
    role: str | None
    people: list[str]
    name: str | None
    key: str | None
    since: str
    until: str | None
    pages: RunRowWaitsForPages | None


class RunRowDoor(TypedDict):
    """Of `runs.list`."""

    agent: str
    namedCase: bool


class RunRowConnections(TypedDict):
    """Of `runs.list`."""

    name: str
    nameTitle: str | None
    key: str
    title: str | None


class RunRowFactsTools(TypedDict):
    """Of `runs.list`."""

    id: str
    title: str | None
    times: int
    errors: int
    tookMs: int


class RunRowFacts(TypedDict):
    """Of `runs.list`."""

    version: str
    tookMs: int | None
    isWorking: bool
    tools: list[RunRowFactsTools]
    tags: list[str]


class _RunRow(TypedDict, total=False):
    cameBack: int
    connections: list[RunRowConnections]
    facts: RunRowFacts | None


class RunRow(_RunRow):
    """Of `runs.list`."""

    id: str
    caseKey: str
    subject: str | None
    package: str
    workflow: str
    state: Literal["queued", "running", "waiting", "paused", "done", "failed", "canceled", "overdue"] | str
    startedBy: RunRowStartedBy
    isTest: bool
    createdAt: str
    endedAt: str | None
    deadlineAt: str | None
    costUsd: str
    waitsFor: list[RunRowWaitsFor]
    door: RunRowDoor | None
    workflowTitle: str | None


class _RunPage(TypedDict, total=False):
    timeZone: str


class RunPage(_RunPage):
    """Of `runs.list`."""

    runs: list[RunRow]
    next: str | None


class RunInfoStartedBy(TypedDict):
    """Of `runs.get`."""

    kind: Literal["person", "api", "schedule", "event", "workflow"] | str
    id: str
    name: str | None


class RunInfoWaitsForPages(TypedDict):
    """Of `runs.get`."""

    read: int
    of: int


class RunInfoWaitsFor(TypedDict):
    """Of `runs.get`."""

    about: Literal["approval", "question", "event", "time", "worker", "agent", "connection", "file", "stop", "model"] | str
    id: str
    role: str | None
    people: list[str]
    name: str | None
    key: str | None
    since: str
    until: str | None
    pages: RunInfoWaitsForPages | None


class RunInfoDoor(TypedDict):
    """Of `runs.get`."""

    agent: str
    namedCase: bool


class RunInfoConnections(TypedDict):
    """Of `runs.get`."""

    name: str
    nameTitle: str | None
    key: str
    title: str | None


class RunInfoRelease(TypedDict):
    """Of `runs.get`."""

    version: str
    digest: str
    state: Literal["installed", "retired", "revoked"] | str


class RunInfoChildren(TypedDict):
    """Of `runs.get`."""

    id: str
    package: str
    workflow: str
    subject: str | None
    state: Literal["queued", "running", "waiting", "paused", "done", "failed", "canceled", "overdue"] | str
    step: str | None


class RunInfoOthersUses(TypedDict):
    """Of `runs.get`."""

    package: str
    range: str
    version: str | None
    problem: str | None


class RunInfoOthersCalledBy(TypedDict):
    """Of `runs.get`."""

    package: str
    version: str
    agent: str | None


class RunInfoOthers(TypedDict):
    """Of `runs.get`."""

    uses: list[RunInfoOthersUses]
    calledBy: RunInfoOthersCalledBy | None


class RunInfoError(TypedDict):
    """Of `runs.get`."""

    code: str
    step: str | None


class RunInfoGoesOnFromAfter(TypedDict):
    """Of `runs.get`."""

    id: str
    workflow: str
    state: Literal["queued", "running", "waiting", "paused", "done", "failed", "canceled", "overdue"] | str


class RunInfoGoesOnFrom(TypedDict):
    """Of `runs.get`."""

    step: str
    after: RunInfoGoesOnFromAfter | None


RunInfoRepeats = TypedDict("RunInfoRepeats", {"run": "str", "from": "list[str] | None"})


class RunInfoRepeatedBy(TypedDict):
    """Of `runs.get`."""

    id: str
    state: Literal["queued", "running", "waiting", "paused", "done", "failed", "canceled", "overdue"] | str
    createdAt: str
    by: str | None


class RunInfoThroughKey(TypedDict):
    """Of `runs.get`."""

    id: str
    name: str | None


class RunInfoCameAgain(TypedDict):
    """Of `runs.get`."""

    came: int
    read: int
    run: str
    toRead: int


class RunInfoLetterBefore(TypedDict):
    """Of `runs.get`."""

    at: str
    run: str | None
    state: Literal["queued", "running", "waiting", "paused", "done", "failed", "canceled", "overdue"] | str | None


class RunInfoNamesStepsPlanMoney(TypedDict):
    """Of `runs.get`."""

    amount: str
    currency: str


class _RunInfoNamesStepsPlan(TypedDict, total=False):
    tokens: int
    timeoutMs: int


class RunInfoNamesStepsPlan(_RunInfoNamesStepsPlan):
    """Of `runs.get`."""

    goal: str
    max: int
    atOnce: int
    rounds: int
    money: RunInfoNamesStepsPlanMoney


class _RunInfoNamesSteps(TypedDict, total=False):
    branch: str
    classes: dict[str, str]
    plan: RunInfoNamesStepsPlan


class RunInfoNamesSteps(_RunInfoNamesSteps):
    """Of `runs.get`."""

    title: str
    kind: str
    parent: str | None


class RunInfoNamesRulesVariantsBy(TypedDict):
    """Of `runs.get`."""

    field: str
    title: str


class _RunInfoNamesRulesVariantsOf(TypedDict, total=False):
    note: str


class RunInfoNamesRulesVariantsOf(_RunInfoNamesRulesVariantsOf):
    """Of `runs.get`."""

    title: str
    notes: dict[str, str]


class RunInfoNamesRulesVariants(TypedDict):
    """Of `runs.get`."""

    by: RunInfoNamesRulesVariantsBy
    of: dict[str, RunInfoNamesRulesVariantsOf]


class _RunInfoNamesRules(TypedDict, total=False):
    variants: RunInfoNamesRulesVariants


class RunInfoNamesRules(_RunInfoNamesRules):
    """Of `runs.get`."""

    title: str
    notes: dict[str, str]


class RunInfoNamesOthers(TypedDict):
    """Of `runs.get`."""

    title: str
    workflows: dict[str, str]
    agents: dict[str, str]


class _RunInfoNames(TypedDict, total=False):
    connections: dict[str, str]
    others: dict[str, RunInfoNamesOthers]


class RunInfoNames(_RunInfoNames):
    """Of `runs.get`."""

    workflows: dict[str, str]
    steps: dict[str, RunInfoNamesSteps]
    tools: dict[str, str]
    undo: list[str]
    rules: dict[str, RunInfoNamesRules]
    agents: dict[str, str]


class RunInfoKnowledgeDocuments(TypedDict):
    """Of `runs.get`."""

    name: str
    title: str | None
    what: Literal["put", "remove"] | str
    wasThere: bool
    why: str | None


class RunInfoKnowledge(TypedDict):
    """Of `runs.get`."""

    step: str
    at: str
    base: str
    baseTitle: str | None
    state: Literal["reads", "waits", "answers", "refused", "unreadable", "replaced", "gone"] | str
    version: int | None
    count: int
    documents: list[RunInfoKnowledgeDocuments]
    mayOpen: bool


class RunInfoFactsTools(TypedDict):
    """Of `runs.get`."""

    id: str
    title: str | None
    times: int
    errors: int
    tookMs: int


class RunInfoFacts(TypedDict):
    """Of `runs.get`."""

    version: str
    tookMs: int | None
    isWorking: bool
    tools: list[RunInfoFactsTools]
    tags: list[str]


class RunInfoBudgetOwn(TypedDict):
    """Of `runs.get`."""

    what: Literal["tokens", "runs"] | str
    limit: int
    left: int


class _RunInfoBudget(TypedDict, total=False):
    package: str
    agent: str
    unit: str | None
    isClosed: Any
    isCall: Any
    isSlow: Any
    share: Literal["full", "grows"] | str
    says: str
    own: RunInfoBudgetOwn
    seconds: int


_RunInfoBudgetAlways = TypedDict("_RunInfoBudgetAlways", {"for": "Literal['unit', 'area', 'package', 'other_packages', 'agent', 'person', 'access_key'] | str", "per": "Literal['hour', 'day', 'week', 'month', 'any_60_minutes', 'any_24_hours', 'any_7_days'] | str", "until": "str", "isHeld": "bool", "message": "str"})


class RunInfoBudget(_RunInfoBudgetAlways, _RunInfoBudget):
    """Of `runs.get`."""


class _RunInfo(TypedDict, total=False):
    cameBack: int
    connections: list[RunInfoConnections]
    moreChildren: int
    others: RunInfoOthers
    hasTries: bool
    throughKey: RunInfoThroughKey
    letterBefore: RunInfoLetterBefore
    searches: dict[str, str]
    bases: dict[str, str]
    knowledge: list[RunInfoKnowledge]
    facts: RunInfoFacts | None
    budget: RunInfoBudget | None
    heldAt: str


class RunInfo(_RunInfo):
    """Of `runs.get`."""

    id: str
    caseKey: str
    subject: str | None
    package: str
    workflow: str
    state: Literal["queued", "running", "waiting", "paused", "done", "failed", "canceled", "overdue"] | str
    startedBy: RunInfoStartedBy
    isTest: bool
    createdAt: str
    endedAt: str | None
    deadlineAt: str | None
    costUsd: str
    waitsFor: list[RunInfoWaitsFor]
    door: RunInfoDoor | None
    release: RunInfoRelease
    parentRunId: str | None
    children: list[RunInfoChildren]
    error: RunInfoError | None
    goesOnFrom: RunInfoGoesOnFrom | None
    repeats: RunInfoRepeats | None
    repeatedBy: list[RunInfoRepeatedBy]
    cameAgain: RunInfoCameAgain | None
    isSettled: bool
    events: int
    lastEventAt: str | None
    values: Literal["shown", "own", "own_conversation", "hidden", "conversation", "deleted"] | str
    conversation: str | None
    recordDeleted: bool
    hasDecisionRecord: bool
    names: RunInfoNames


class WebhookInfoSecret(TypedDict):
    """Of `webhooks.list`."""

    source: Literal["stored", "vault", "aws", "azure"] | str
    reference: str | None
    since: str
    oldUntil: str | None


class WebhookInfoOff(TypedDict):
    """Of `webhooks.list`."""

    since: str
    why: Literal["person", "gone", "failed"] | str


class WebhookInfoLast(TypedDict):
    """Of `webhooks.list`."""

    at: str
    status: int | None
    code: str | None
    tookMs: int | None
    again: str | None


class WebhookInfo(TypedDict):
    """Of `webhooks.list`."""

    id: str
    kind: Literal["address", "host"] | str
    address: str
    events: list[str]
    workflows: list[str] | None
    withOutput: bool
    version: int
    addedAt: str
    addedBy: str
    secret: WebhookInfoSecret
    off: WebhookInfoOff | None
    waiting: int
    last: WebhookInfoLast | None


class WebhooksWorkflows(TypedDict):
    """Of `webhooks.list`."""

    id: str
    title: str


class Webhooks(TypedDict):
    """Of `webhooks.list`."""

    webhooks: list[WebhookInfo]
    workflows: list[WebhooksWorkflows]
    services: list[Literal["vault", "aws", "azure"] | str]


class WebhookCall(TypedDict):
    """Of `webhook_calls.list`."""

    id: str
    webhook: str
    address: str
    event: str
    run: str | None
    number: int | None
    state: Literal["waits", "sent", "given_up", "not_needed"] | str
    at: str
    tries: int
    triedAt: str | None
    again: str | None
    status: int | None
    code: str | None
    tookMs: int | None
    canSendAgain: bool


class WebhookCalls(TypedDict):
    """Of `webhook_calls.list`."""

    calls: list[WebhookCall]
    next: str | None
