// Written by scripts/agent-clients.ts from docs/agents/runtime-openapi.json. Do not change it by hand: run `bun run agents:clients`.
package com.nexgile.runtime;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/** The routes of the Runtime that a program may call, and the shapes of their answers. What an answer does not have is null. */
public final class Api {
    private Api() {}

    /** Each route that a program may call: its name, its method and its address. */
    static final String ROUTES = """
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
        """;

    /** How a value of an answer is read. */
    private static final class As {
        static <T> T read(Map<String, Object> from, String name, Function<Object, T> as) { return from.get(name) == null ? null : as.apply(from.get(name)); }
        static String text(Object value) { return value.toString(); }
        static OffsetDateTime time(Object value) { return OffsetDateTime.parse(value.toString()); }
        static Boolean flag(Object value) { return (Boolean) value; }
        static Long whole(Object value) { return ((Number) value).longValue(); }
        static BigDecimal number(Object value) { return new BigDecimal(value.toString()); }
        static Object any(Object value) { return value; }
        static <T> Function<Object, List<T>> list(Function<Object, T> as) { return value -> ((List<?>) value).stream().map(one -> one == null ? null : as.apply(one)).toList(); }
        static <T> Function<Object, Map<String, T>> map(Function<Object, T> as) {
            return value -> {
                var all = new LinkedHashMap<String, T>();
                Json.object(value).forEach((name, one) -> all.put(name, one == null ? null : as.apply(one)));
                return all;
            };
        }
    }

    /**
     * Of {@code me.get}.
     * @param bases can be null
     * @param alerts can be null
     * @param studio can be null
     * @param help can be null
     */
    public record MeAreasSees(Boolean starts, Boolean runs, Boolean bases, Boolean alerts, Boolean studio, Boolean help) {
        static MeAreasSees of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MeAreasSees(As.read(it, "starts", As::flag), As.read(it, "runs", As::flag), As.read(it, "bases", As::flag), As.read(it, "alerts", As::flag), As.read(it, "studio", As::flag), As.read(it, "help", As::flag));
        }
    }

    /**
     * Of {@code me.get}.
     * @param id unofficial, official, official-sensitive, protected, secret, top-secret
     */
    public record MeAreasClasses(String id, String name) {
        static MeAreasClasses of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MeAreasClasses(As.read(it, "id", As::text), As.read(it, "name", As::text));
        }
    }

    /**
     * Of {@code me.get}.
     * @param saidBy self, administrator
     */
    public record MeAreasAbsence(String firstDay, String lastDay, Boolean isNow, String saidBy) {
        static MeAreasAbsence of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MeAreasAbsence(As.read(it, "firstDay", As::text), As.read(it, "lastDay", As::text), As.read(it, "isNow", As::flag), As.read(it, "saidBy", As::text));
        }
    }

    /**
     * Of {@code me.get}.
     * @param features a2a, across, alerts, answer_sources, app_sources, budgets, changes_overview, channels, chat, computers, connections, event_addresses, files, flows, hosted, knowledge, knowledge_facts, mcp, memory, model_choice, models, organization_rules, outside_index, programs, public_agents, quality, questions, run_questions, runs, schedules, sealed_box, settings, signs, start_lists, tours, translations, usage, web, workbench; can be null
     * @param classes can be null
     * @param isCheck can be null
     * @param isForTests can be null
     * @param absence can be null
     */
    public record MeAreas(String id, String name, List<String> roles, MeAreasSees sees, List<String> features, List<MeAreasClasses> classes, Object isCheck, Object isForTests, MeAreasAbsence absence) {
        static MeAreas of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MeAreas(As.read(it, "id", As::text), As.read(it, "name", As::text), As.read(it, "roles", As.list(As::text)), As.read(it, "sees", MeAreasSees::of), As.read(it, "features", As.list(As::text)), As.read(it, "classes", As.list(MeAreasClasses::of)), As.read(it, "isCheck", As::any), As.read(it, "isForTests", As::any), As.read(it, "absence", MeAreasAbsence::of));
        }
    }

    /**
     * Of {@code me.get}.
     * @param kind person, access_key
     * @param email can be null
     */
    public record Me(String kind, String id, String name, String email, List<MeAreas> areas, String version, Boolean development) {
        static Me of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new Me(As.read(it, "kind", As::text), As.read(it, "id", As::text), As.read(it, "name", As::text), As.read(it, "email", As::text), As.read(it, "areas", As.list(MeAreas::of)), As.read(it, "version", As::text), As.read(it, "development", As::flag));
        }
    }

    /**
     * Of {@code guard.ask}.
     * @param role user, assistant, system, tool
     */
    public record GuardRequestMessages(String role, String text) {
        static GuardRequestMessages of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardRequestMessages(As.read(it, "role", As::text), As.read(it, "text", As::text));
        }
    }

    /**
     * Of {@code guard.ask}.
     * @param values can be null
     * @param answer can be null
     * @param onlyReads can be null
     */
    public record GuardRequestTool(String name, Map<String, Object> values, Object answer, Boolean onlyReads) {
        static GuardRequestTool of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardRequestTool(As.read(it, "name", As::text), As.read(it, "values", As.map(As::any)), As.read(it, "answer", As::any), As.read(it, "onlyReads", As::flag));
        }
    }

    /**
     * Of {@code guard.ask}.
     */
    public record GuardRequestYes(String ticket, String by) {
        static GuardRequestYes of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardRequestYes(As.read(it, "ticket", As::text), As.read(it, "by", As::text));
        }
    }

    /**
     * Of {@code guard.ask}.
     * @param kind prompt, tool_call, tool_answer, reply
     * @param text can be null
     * @param messages can be null
     * @param tool can be null
     * @param map can be null
     * @param talk can be null
     * @param isBeginning can be null
     * @param restore can be null
     * @param language en, de; can be null
     * @param yes can be null
     */
    public record GuardRequest(String kind, List<String> policies, String text, List<GuardRequestMessages> messages, GuardRequestTool tool, String map, String talk, Boolean isBeginning, Boolean restore, String language, GuardRequestYes yes) {
        static GuardRequest of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardRequest(As.read(it, "kind", As::text), As.read(it, "policies", As.list(As::text)), As.read(it, "text", As::text), As.read(it, "messages", As.list(GuardRequestMessages::of)), As.read(it, "tool", GuardRequestTool::of), As.read(it, "map", As::text), As.read(it, "talk", As::text), As.read(it, "isBeginning", As::flag), As.read(it, "restore", As::flag), As.read(it, "language", As::text), As.read(it, "yes", GuardRequestYes::of));
        }
    }

    /**
     * Of {@code guard.ask}.
     * @param role user, assistant, system, tool
     */
    public record GuardAnswerMessages(String role, String text) {
        static GuardAnswerMessages of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardAnswerMessages(As.read(it, "role", As::text), As.read(it, "text", As::text));
        }
    }

    /**
     * Of {@code guard.ask}.
     * @param values can be null
     * @param answer can be null
     * @param onlyReads can be null
     */
    public record GuardAnswerTool(String name, Map<String, Object> values, Object answer, Boolean onlyReads) {
        static GuardAnswerTool of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardAnswerTool(As.read(it, "name", As::text), As.read(it, "values", As.map(As::any)), As.read(it, "answer", As::any), As.read(it, "onlyReads", As::flag));
        }
    }

    /**
     * Of {@code guard.ask}.
     * @param what value, order, topic, harm, rule, server, off_topic, no_sense, tool, sign, depth, stop
     * @param name can be null
     * @param rule note, hide, ask, refuse
     * @param severity low, medium, high, critical
     */
    public record GuardFind(String what, String kind, String name, String rule, String severity, Long count, List<String> at) {
        static GuardFind of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardFind(As.read(it, "what", As::text), As.read(it, "kind", As::text), As.read(it, "name", As::text), As.read(it, "rule", As::text), As.read(it, "severity", As::text), As.read(it, "count", As::whole), As.read(it, "at", As.list(As::text)));
        }
    }

    /**
     * Of {@code guard.ask}.
     */
    public record GuardAsk(String question, String ticket, OffsetDateTime until) {
        static GuardAsk of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardAsk(As.read(it, "question", As::text), As.read(it, "ticket", As::text), As.read(it, "until", As::time));
        }
    }

    /**
     * Of {@code guard.ask}.
     */
    public record GuardAnswerOnly(List<String> topics, String says) {
        static GuardAnswerOnly of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardAnswerOnly(As.read(it, "topics", As.list(As::text)), As.read(it, "says", As::text));
        }
    }

    /**
     * Of {@code guard.ask}.
     * @param result go_on, changed, ask_a_person, blocked
     * @param text can be null
     * @param messages can be null
     * @param tool can be null
     * @param says can be null
     * @param ask can be null
     * @param only can be null
     * @param settled can be null
     * @param map can be null
     * @param mapUntil can be null
     */
    public record GuardAnswer(String result, String text, List<GuardAnswerMessages> messages, GuardAnswerTool tool, List<GuardFind> found, List<String> gaps, String says, GuardAsk ask, GuardAnswerOnly only, List<String> notPutBack, Long settled, String map, OffsetDateTime mapUntil, List<String> policies, String call) {
        static GuardAnswer of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardAnswer(As.read(it, "result", As::text), As.read(it, "text", As::text), As.read(it, "messages", As.list(GuardAnswerMessages::of)), As.read(it, "tool", GuardAnswerTool::of), As.read(it, "found", As.list(GuardFind::of)), As.read(it, "gaps", As.list(As::text)), As.read(it, "says", As::text), As.read(it, "ask", GuardAsk::of), As.read(it, "only", GuardAnswerOnly::of), As.read(it, "notPutBack", As.list(As::text)), As.read(it, "settled", As::whole), As.read(it, "map", As::text), As.read(it, "mapUntil", As::time), As.read(it, "policies", As.list(As::text)), As.read(it, "call", As::text));
        }
    }

    /**
     * Of {@code guard.restore}.
     * @param text can be null
     * @param value can be null
     */
    public record GuardRestored(String text, Object value, List<String> notPutBack, String call) {
        static GuardRestored of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardRestored(As.read(it, "text", As::text), As.read(it, "value", As::any), As.read(it, "notPutBack", As.list(As::text)), As.read(it, "call", As::text));
        }
    }

    /**
     * Of {@code guard.policies}.
     * @param title can be null
     */
    public record GuardPolicy(String name, Long version, String title, Object policy) {
        static GuardPolicy of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardPolicy(As.read(it, "name", As::text), As.read(it, "version", As::whole), As.read(it, "title", As::text), As.read(it, "policy", As::any));
        }
    }

    /**
     * Of {@code guard.policies}.
     */
    public record GuardPolicies(List<GuardPolicy> policies) {
        static GuardPolicies of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new GuardPolicies(As.read(it, "policies", As.list(GuardPolicy::of)));
        }
    }

    /**
     * Of {@code memory_entries.put}.
     */
    public record MemoryPlace(String id, Long version) {
        static MemoryPlace of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MemoryPlace(As.read(it, "id", As::text), As.read(it, "version", As::whole));
        }
    }

    /**
     * Of {@code memory_entries.put}.
     * @param is kept, changed, known, waits, refused
     * @param key can be null
     * @param entry can be null
     * @param why invalid, hidden, harmful, marked, rules, too_long, kind, owner, no_right, future, over, twice, other_owner, deleted, said_no, objected, full; can be null
     * @param message can be null
     */
    public record MemoryResult(String is, String key, MemoryPlace entry, List<String> hidden, String why, String message) {
        static MemoryResult of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MemoryResult(As.read(it, "is", As::text), As.read(it, "key", As::text), As.read(it, "entry", MemoryPlace::of), As.read(it, "hidden", As.list(As::text)), As.read(it, "why", As::text), As.read(it, "message", As::text));
        }
    }

    /**
     * Of {@code memory_entries.put}.
     */
    public record MemoryResults(List<MemoryResult> entries) {
        static MemoryResults of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MemoryResults(As.read(it, "entries", As.list(MemoryResult::of)));
        }
    }

    /**
     * Of {@code memory_entries.list}.
     */
    public record MemoryAgent(String package_, String agent) {
        static MemoryAgent of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MemoryAgent(As.read(it, "package", As::text), As.read(it, "agent", As::text));
        }
    }

    /**
     * Of {@code memory_entries.list}.
     * @param kind can be null
     * @param source can be null
     * @param key can be null
     * @param by program, agent, person
     * @param agent can be null
     */
    public record MemoryEntry(String id, Long version, Map<String, Object> owner, String text, String kind, String source, String key, OffsetDateTime at, OffsetDateTime writtenAt, OffsetDateTime until, String by, MemoryAgent agent) {
        static MemoryEntry of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MemoryEntry(As.read(it, "id", As::text), As.read(it, "version", As::whole), As.read(it, "owner", As.map(As::any)), As.read(it, "text", As::text), As.read(it, "kind", As::text), As.read(it, "source", As::text), As.read(it, "key", As::text), As.read(it, "at", As::time), As.read(it, "writtenAt", As::time), As.read(it, "until", As::time), As.read(it, "by", As::text), As.read(it, "agent", MemoryAgent::of));
        }
    }

    /**
     * Of {@code memory_entries.list}.
     * @param next can be null
     */
    public record MemoryPage(List<MemoryEntry> entries, String next) {
        static MemoryPage of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MemoryPage(As.read(it, "entries", As.list(MemoryEntry::of)), As.read(it, "next", As::text));
        }
    }

    /**
     * Of {@code memory_entries.find}.
     * @param kind can be null
     * @param source can be null
     * @param key can be null
     * @param by program, agent, person
     * @param agent can be null
     * @param found words, meaning, both
     * @param likeness can be null
     */
    public record MemoryHit(String id, Long version, Map<String, Object> owner, String text, String kind, String source, String key, OffsetDateTime at, OffsetDateTime writtenAt, OffsetDateTime until, String by, MemoryAgent agent, String found, BigDecimal likeness) {
        static MemoryHit of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MemoryHit(As.read(it, "id", As::text), As.read(it, "version", As::whole), As.read(it, "owner", As.map(As::any)), As.read(it, "text", As::text), As.read(it, "kind", As::text), As.read(it, "source", As::text), As.read(it, "key", As::text), As.read(it, "at", As::time), As.read(it, "writtenAt", As::time), As.read(it, "until", As::time), As.read(it, "by", As::text), As.read(it, "agent", MemoryAgent::of), As.read(it, "found", As::text), As.read(it, "likeness", As::number));
        }
    }

    /**
     * Of {@code memory_entries.find}.
     * @param without no_model, not_ready, away, stopped, late, kept, no_vector, only_codes, too_many, service_away; can be null
     */
    public record MemoryFound(List<MemoryHit> entries, Boolean more, String without) {
        static MemoryFound of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MemoryFound(As.read(it, "entries", As.list(MemoryHit::of)), As.read(it, "more", As::flag), As.read(it, "without", As::text));
        }
    }

    /**
     * Of {@code memory_entries.get}.
     * @param kind can be null
     * @param source can be null
     * @param by program, agent, person
     * @param program can be null
     */
    public record MemoryVersion(Long version, String text, String kind, String source, OffsetDateTime at, OffsetDateTime writtenAt, String by, String program) {
        static MemoryVersion of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MemoryVersion(As.read(it, "version", As::whole), As.read(it, "text", As::text), As.read(it, "kind", As::text), As.read(it, "source", As::text), As.read(it, "at", As::time), As.read(it, "writtenAt", As::time), As.read(it, "by", As::text), As.read(it, "program", As::text));
        }
    }

    /**
     * Of {@code memory_entries.get}.
     * @param kind can be null
     * @param source can be null
     * @param key can be null
     * @param by program, agent, person
     * @param agent can be null
     */
    public record MemoryHistory(String id, Long version, Map<String, Object> owner, String text, String kind, String source, String key, OffsetDateTime at, OffsetDateTime writtenAt, OffsetDateTime until, String by, MemoryAgent agent, List<MemoryVersion> versions) {
        static MemoryHistory of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new MemoryHistory(As.read(it, "id", As::text), As.read(it, "version", As::whole), As.read(it, "owner", As.map(As::any)), As.read(it, "text", As::text), As.read(it, "kind", As::text), As.read(it, "source", As::text), As.read(it, "key", As::text), As.read(it, "at", As::time), As.read(it, "writtenAt", As::time), As.read(it, "until", As::time), As.read(it, "by", As::text), As.read(it, "agent", MemoryAgent::of), As.read(it, "versions", As.list(MemoryVersion::of)));
        }
    }

    /**
     * Of {@code starts.list}.
     * @param atOnce can be null
     * @param perHour can be null
     * @param perSender can be null
     */
    public record StartInfoLimit(Long atOnce, Long perHour, Long perSender) {
        static StartInfoLimit of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfoLimit(As.read(it, "atOnce", As::whole), As.read(it, "perHour", As::whole), As.read(it, "perSender", As::whole));
        }
    }

    /**
     * Of {@code starts.list}.
     */
    public record StartInfoLine(Long waiting, OffsetDateTime since) {
        static StartInfoLine of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfoLine(As.read(it, "waiting", As::whole), As.read(it, "since", As::time));
        }
    }

    /**
     * Of {@code starts.list}.
     */
    public record StartInfoHeld(String runId, Long runs, OffsetDateTime since) {
        static StartInfoHeld of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfoHeld(As.read(it, "runId", As::text), As.read(it, "runs", As::whole), As.read(it, "since", As::time));
        }
    }

    /**
     * Of {@code starts.list}.
     * @param lastAt can be null
     */
    public record StartInfoThanks(Long letters, OffsetDateTime lastAt) {
        static StartInfoThanks of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfoThanks(As.read(it, "letters", As::whole), As.read(it, "lastAt", As::time));
        }
    }

    /**
     * Of {@code starts.list}.
     * @param proof signature, access_key
     * @param form standard, github, gitlab, stripe, shopify, slack, jira, salesforce, graph, hmac, header, basic, certificate; can be null
     */
    public record StartInfoEvent(String address, String proof, Boolean hasSecret, String form) {
        static StartInfoEvent of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfoEvent(As.read(it, "address", As::text), As.read(it, "proof", As::text), As.read(it, "hasSecret", As::flag), As.read(it, "form", As::text));
        }
    }

    /**
     * Of {@code starts.list}.
     * @param nextAt can be null
     * @param lastAt can be null
     * @param pausedAt can be null
     */
    public record StartInfoSchedule(String cron, String timeZone, Boolean isNeverLate, OffsetDateTime nextAt, OffsetDateTime lastAt, OffsetDateTime pausedAt) {
        static StartInfoSchedule of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfoSchedule(As.read(it, "cron", As::text), As.read(it, "timeZone", As::text), As.read(it, "isNeverLate", As::flag), As.read(it, "nextAt", As::time), As.read(it, "lastAt", As::time), As.read(it, "pausedAt", As::time));
        }
    }

    /**
     * Of {@code starts.list}.
     */
    public record StartInfoAppWhat(String en, String de) {
        static StartInfoAppWhat of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfoAppWhat(As.read(it, "en", As::text), As.read(it, "de", As::text));
        }
    }

    /**
     * Of {@code starts.list}.
     */
    public record StartInfoAppProblem(String code, String message) {
        static StartInfoAppProblem of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfoAppProblem(As.read(it, "code", As::text), As.read(it, "message", As::text));
        }
    }

    /**
     * Of {@code starts.list}.
     * @param page can be null
     */
    public record StartInfoAppEvents(String address, String page, Boolean hasSecret) {
        static StartInfoAppEvents of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfoAppEvents(As.read(it, "address", As::text), As.read(it, "page", As::text), As.read(it, "hasSecret", As::flag));
        }
    }

    /**
     * Of {@code starts.list}.
     * @param what can be null
     * @param since can be null
     * @param askedAt can be null
     * @param eventAt can be null
     * @param problem can be null
     * @param events can be null
     */
    public record StartInfoApp(String connection, String app, String system, String start, String version, StartInfoAppWhat what, Long everySeconds, OffsetDateTime since, OffsetDateTime askedAt, OffsetDateTime eventAt, StartInfoAppProblem problem, StartInfoAppEvents events) {
        static StartInfoApp of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfoApp(As.read(it, "connection", As::text), As.read(it, "app", As::text), As.read(it, "system", As::text), As.read(it, "start", As::text), As.read(it, "version", As::text), As.read(it, "what", StartInfoAppWhat::of), As.read(it, "everySeconds", As::whole), As.read(it, "since", As::time), As.read(it, "askedAt", As::time), As.read(it, "eventAt", As::time), As.read(it, "problem", StartInfoAppProblem::of), As.read(it, "events", StartInfoAppEvents::of));
        }
    }

    /**
     * Of {@code starts.list}.
     * @param workflowTitle can be null
     * @param title can be null
     * @param kind manual, api, event, app, schedule
     * @param line can be null
     * @param thanks can be null
     * @param event can be null
     * @param schedule can be null
     * @param app can be null
     */
    public record StartInfo(String id, String package_, String workflow, String workflowTitle, String name, String title, String kind, List<String> openTo, Boolean isForYou, StartInfoLimit limit, StartInfoLine line, List<StartInfoHeld> held, StartInfoThanks thanks, StartInfoEvent event, StartInfoSchedule schedule, StartInfoApp app) {
        static StartInfo of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartInfo(As.read(it, "id", As::text), As.read(it, "package", As::text), As.read(it, "workflow", As::text), As.read(it, "workflowTitle", As::text), As.read(it, "name", As::text), As.read(it, "title", As::text), As.read(it, "kind", As::text), As.read(it, "openTo", As.list(As::text)), As.read(it, "isForYou", As::flag), As.read(it, "limit", StartInfoLimit::of), As.read(it, "line", StartInfoLine::of), As.read(it, "held", As.list(StartInfoHeld::of)), As.read(it, "thanks", StartInfoThanks::of), As.read(it, "event", StartInfoEvent::of), As.read(it, "schedule", StartInfoSchedule::of), As.read(it, "app", StartInfoApp::of));
        }
    }

    /**
     * Of {@code starts.list}.
     */
    public record Starts(List<StartInfo> starts) {
        static Starts of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new Starts(As.read(it, "starts", As.list(StartInfo::of)));
        }
    }

    /**
     * Of {@code starts.form}.
     * @param form pause, end
     * @param until can be null
     */
    public record StartFormStopped(String form, OffsetDateTime since, OffsetDateTime until) {
        static StartFormStopped of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormStopped(As.read(it, "form", As::text), As.read(it, "since", As::time), As.read(it, "until", As::time));
        }
    }

    /**
     * Of {@code starts.form}.
     */
    public record StartFormNeedsPersonConnections(String id, String title) {
        static StartFormNeedsPersonConnections of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormNeedsPersonConnections(As.read(it, "id", As::text), As.read(it, "title", As::text));
        }
    }

    /**
     * Of {@code starts.form}.
     */
    public record StartFormNeedsPersonLimits(String id, String title) {
        static StartFormNeedsPersonLimits of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormNeedsPersonLimits(As.read(it, "id", As::text), As.read(it, "title", As::text));
        }
    }

    /**
     * Of {@code starts.form}.
     */
    public record StartFormNeedsPersonQuestions(String id, String title) {
        static StartFormNeedsPersonQuestions of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormNeedsPersonQuestions(As.read(it, "id", As::text), As.read(it, "title", As::text));
        }
    }

    /**
     * Of {@code starts.form}.
     */
    public record StartFormNeedsPersonNamed(String id, String title) {
        static StartFormNeedsPersonNamed of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormNeedsPersonNamed(As.read(it, "id", As::text), As.read(it, "title", As::text));
        }
    }

    /**
     * Of {@code starts.form}.
     * @param questions can be null
     * @param named can be null
     */
    public record StartFormNeedsPerson(List<StartFormNeedsPersonConnections> connections, List<StartFormNeedsPersonLimits> limits, List<StartFormNeedsPersonQuestions> questions, List<StartFormNeedsPersonNamed> named) {
        static StartFormNeedsPerson of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormNeedsPerson(As.read(it, "connections", As.list(StartFormNeedsPersonConnections::of)), As.read(it, "limits", As.list(StartFormNeedsPersonLimits::of)), As.read(it, "questions", As.list(StartFormNeedsPersonQuestions::of)), As.read(it, "named", As.list(StartFormNeedsPersonNamed::of)));
        }
    }

    /**
     * Of {@code starts.form}.
     */
    public record StartFormFilesLinks(String place, String title) {
        static StartFormFilesLinks of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormFilesLinks(As.read(it, "place", As::text), As.read(it, "title", As::text));
        }
    }

    /**
     * Of {@code starts.form}.
     * @param together can be null
     * @param lookedBy can be null
     */
    public record StartFormFiles(Long most, Long ofArea, Long together, String lookedBy, List<StartFormFilesLinks> links) {
        static StartFormFiles of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormFiles(As.read(it, "most", As::whole), As.read(it, "ofArea", As::whole), As.read(it, "together", As::whole), As.read(it, "lookedBy", As::text), As.read(it, "links", As.list(StartFormFilesLinks::of)));
        }
    }

    /**
     * Of {@code starts.form}.
     */
    public record StartFormExamples(String id, String title, Map<String, Object> input) {
        static StartFormExamples of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormExamples(As.read(it, "id", As::text), As.read(it, "title", As::text), As.read(it, "input", As.map(As::any)));
        }
    }

    /**
     * Of {@code starts.form}.
     * @param kind can be null
     * @param host can be null
     * @param state works, away, paused, not_tested, gone
     */
    public record StartFormConnectionsChoicesLeadsTo(String connection, String kind, String host, String state) {
        static StartFormConnectionsChoicesLeadsTo of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormConnectionsChoicesLeadsTo(As.read(it, "connection", As::text), As.read(it, "kind", As::text), As.read(it, "host", As::text), As.read(it, "state", As::text));
        }
    }

    /**
     * Of {@code starts.form}.
     * @param name can be null
     */
    public record StartFormConnectionsChoicesForKeys(String id, String name) {
        static StartFormConnectionsChoicesForKeys of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormConnectionsChoicesForKeys(As.read(it, "id", As::text), As.read(it, "name", As::text));
        }
    }

    /**
     * Of {@code starts.form}.
     */
    public record StartFormConnectionsChoicesFor(List<String> roles, List<StartFormConnectionsChoicesForKeys> keys) {
        static StartFormConnectionsChoicesFor of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormConnectionsChoicesFor(As.read(it, "roles", As.list(As::text)), As.read(it, "keys", As.list(StartFormConnectionsChoicesForKeys::of)));
        }
    }

    /**
     * Of {@code starts.form}.
     * @param leadsTo can be null
     * @param for_ can be null
     */
    public record StartFormConnectionsChoices(String key, String title, Boolean isForYou, StartFormConnectionsChoicesLeadsTo leadsTo, StartFormConnectionsChoicesFor for_) {
        static StartFormConnectionsChoices of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormConnectionsChoices(As.read(it, "key", As::text), As.read(it, "title", As::text), As.read(it, "isForYou", As::flag), As.read(it, "leadsTo", StartFormConnectionsChoicesLeadsTo::of), As.read(it, "for", StartFormConnectionsChoicesFor::of));
        }
    }

    /**
     * Of {@code starts.form}.
     * @param title can be null
     * @param usual can be null
     */
    public record StartFormConnections(String name, String title, String usual, List<StartFormConnectionsChoices> choices) {
        static StartFormConnections of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormConnections(As.read(it, "name", As::text), As.read(it, "title", As::text), As.read(it, "usual", As::text), As.read(it, "choices", As.list(StartFormConnectionsChoices::of)));
        }
    }

    /**
     * Of {@code starts.form}.
     * @param id unofficial, official, official-sensitive, protected, secret, top-secret
     */
    public record StartFormClasses(String id, String name) {
        static StartFormClasses of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartFormClasses(As.read(it, "id", As::text), As.read(it, "name", As::text));
        }
    }

    /**
     * Of {@code starts.form}.
     * @param kind manual, api, event, app, schedule
     * @param title can be null
     * @param description can be null
     * @param stopped can be null
     * @param needsPerson can be null
     * @param files can be null
     */
    public record StartForm(String id, String kind, String title, String package_, String packageTitle, String workflow, String workflowTitle, String description, Map<String, Object> input, StartFormStopped stopped, StartFormNeedsPerson needsPerson, Boolean isInYourName, StartFormFiles files, List<StartFormExamples> examples, List<StartFormConnections> connections, List<StartFormClasses> classes, List<String> realSystems) {
        static StartForm of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartForm(As.read(it, "id", As::text), As.read(it, "kind", As::text), As.read(it, "title", As::text), As.read(it, "package", As::text), As.read(it, "packageTitle", As::text), As.read(it, "workflow", As::text), As.read(it, "workflowTitle", As::text), As.read(it, "description", As::text), As.read(it, "input", As.map(As::any)), As.read(it, "stopped", StartFormStopped::of), As.read(it, "needsPerson", StartFormNeedsPerson::of), As.read(it, "isInYourName", As::flag), As.read(it, "files", StartFormFiles::of), As.read(it, "examples", As.list(StartFormExamples::of)), As.read(it, "connections", As.list(StartFormConnections::of)), As.read(it, "classes", As.list(StartFormClasses::of)), As.read(it, "realSystems", As.list(As::text)));
        }
    }

    /**
     * Of {@code runs.start}.
     * @param events run.done, run.failed, run.waits, approval.decided; can be null
     */
    public record StartRequestWebhook(String address, List<String> events) {
        static StartRequestWebhook of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartRequestWebhook(As.read(it, "address", As::text), As.read(it, "events", As.list(As::text)));
        }
    }

    /**
     * Of {@code runs.start}.
     * @param pause can be null
     * @param longer can be null
     * @param notAfter can be null
     * @param errors system_away, time_up, any; can be null
     * @param begins unchanged, from_start, from_failed_step; can be null
     * @param tellEach can be null
     */
    public record StartRequestTryAgain(Long times, String pause, Boolean longer, String notAfter, List<String> errors, String begins, Boolean tellEach) {
        static StartRequestTryAgain of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartRequestTryAgain(As.read(it, "times", As::whole), As.read(it, "pause", As::text), As.read(it, "longer", As::flag), As.read(it, "notAfter", As::text), As.read(it, "errors", As.list(As::text)), As.read(it, "begins", As::text), As.read(it, "tellEach", As::flag));
        }
    }

    /**
     * Of {@code runs.start}.
     * @param connections can be null
     * @param class_ unofficial, official, official-sensitive, protected, secret, top-secret; can be null
     * @param package_ can be null
     * @param trigger can be null
     * @param inMyName can be null
     * @param trial can be null
     * @param webhook can be null
     * @param tryAgain can be null
     */
    public record StartRequest(Map<String, Object> input, Map<String, String> connections, String class_, String package_, String trigger, Boolean inMyName, Boolean trial, StartRequestWebhook webhook, StartRequestTryAgain tryAgain) {
        static StartRequest of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartRequest(As.read(it, "input", As.map(As::any)), As.read(it, "connections", As.map(As::text)), As.read(it, "class", As::text), As.read(it, "package", As::text), As.read(it, "trigger", As::text), As.read(it, "inMyName", As::flag), As.read(it, "trial", As::flag), As.read(it, "webhook", StartRequestWebhook::of), As.read(it, "tryAgain", StartRequestTryAgain::of));
        }
    }

    /**
     * Of {@code runs.start}.
     * @param what tokens, runs
     */
    public record StartedWaitsForOwn(String what, Long limit, Long left) {
        static StartedWaitsForOwn of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartedWaitsForOwn(As.read(it, "what", As::text), As.read(it, "limit", As::whole), As.read(it, "left", As::whole));
        }
    }

    /**
     * Of {@code runs.start}.
     * @param for_ unit, area, package, other_packages, agent, person, access_key
     * @param package_ can be null
     * @param agent can be null
     * @param unit can be null
     * @param per hour, day, week, month, any_60_minutes, any_24_hours, any_7_days
     * @param isClosed can be null
     * @param isCall can be null
     * @param isSlow can be null
     * @param share full, grows; can be null
     * @param says can be null
     * @param own can be null
     * @param seconds can be null
     */
    public record StartedWaitsFor(String for_, String package_, String agent, String unit, String per, OffsetDateTime until, Boolean isHeld, Object isClosed, Object isCall, Object isSlow, String share, String says, StartedWaitsForOwn own, Long seconds, String message) {
        static StartedWaitsFor of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new StartedWaitsFor(As.read(it, "for", As::text), As.read(it, "package", As::text), As.read(it, "agent", As::text), As.read(it, "unit", As::text), As.read(it, "per", As::text), As.read(it, "until", As::time), As.read(it, "isHeld", As::flag), As.read(it, "isClosed", As::any), As.read(it, "isCall", As::any), As.read(it, "isSlow", As::any), As.read(it, "share", As::text), As.read(it, "says", As::text), As.read(it, "own", StartedWaitsForOwn::of), As.read(it, "seconds", As::whole), As.read(it, "message", As::text));
        }
    }

    /**
     * Of {@code runs.start}.
     * @param cameAs can be null
     * @param waitsFor can be null
     * @param callsWebhook can be null
     * @param isSeen can be null
     */
    public record Started(String runId, Boolean isNew, Long cameAs, StartedWaitsFor waitsFor, Boolean callsWebhook, Object isSeen) {
        static Started of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new Started(As.read(it, "runId", As::text), As.read(it, "isNew", As::flag), As.read(it, "cameAs", As::whole), As.read(it, "waitsFor", StartedWaitsFor::of), As.read(it, "callsWebhook", As::flag), As.read(it, "isSeen", As::any));
        }
    }

    /**
     * Of {@code events.tell}.
     * @param value can be null
     */
    public record TellRequest(String event, String key, Map<String, Object> value) {
        static TellRequest of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new TellRequest(As.read(it, "event", As::text), As.read(it, "key", As::text), As.read(it, "value", As.map(As::any)));
        }
    }

    /**
     * Of {@code events.tell}.
     */
    public record Told(BigDecimal heard) {
        static Told of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new Told(As.read(it, "heard", As::number));
        }
    }

    /**
     * Of {@code files.get}.
     */
    public record FileInfoMadeByDrawn(String model, Long width, Long height) {
        static FileInfoMadeByDrawn of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoMadeByDrawn(As.read(it, "model", As::text), As.read(it, "width", As::whole), As.read(it, "height", As::whole));
        }
    }

    /**
     * Of {@code files.get}.
     * @param agent can be null
     * @param template can be null
     * @param drawn can be null
     */
    public record FileInfoMadeBy(String agent, String step, String template, FileInfoMadeByDrawn drawn) {
        static FileInfoMadeBy of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoMadeBy(As.read(it, "agent", As::text), As.read(it, "step", As::text), As.read(it, "template", As::text), As.read(it, "drawn", FileInfoMadeByDrawn::of));
        }
    }

    /**
     * Of {@code files.get}.
     */
    public record FileInfoProblem(String code, String message) {
        static FileInfoProblem of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoProblem(As.read(it, "code", As::text), As.read(it, "message", As::text));
        }
    }

    /**
     * Of {@code files.get}.
     * @param state closed, partly, open
     * @param how own, typed, read; can be null
     * @param openedAt can be null
     */
    public record FileInfoLock(String state, String how, OffsetDateTime openedAt, Boolean mayOpen) {
        static FileInfoLock of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoLock(As.read(it, "state", As::text), As.read(it, "how", As::text), As.read(it, "openedAt", As::time), As.read(it, "mayOpen", As::flag));
        }
    }

    /**
     * Of {@code files.get}.
     */
    public record FileInfoLinked(String place, String path, Boolean stays) {
        static FileInfoLinked of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoLinked(As.read(it, "place", As::text), As.read(it, "path", As::text), As.read(it, "stays", As::flag));
        }
    }

    /**
     * Of {@code files.get}.
     * @param what pages, sheets, rows, slides, script_out, frame_out, form_out, style_out, picture_out, address_out, link_out, other_out
     */
    public record FileInfoWrittenHolds(String what, Long count) {
        static FileInfoWrittenHolds of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoWrittenHolds(As.read(it, "what", As::text), As.read(it, "count", As::whole));
        }
    }

    /**
     * Of {@code files.get}.
     * @param newer can be null
     * @param madeFrom can be null
     * @param holds can be null
     */
    public record FileInfoWritten(Long version, String newer, String madeFrom, List<FileInfoWrittenHolds> holds, Boolean standsIn) {
        static FileInfoWritten of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoWritten(As.read(it, "version", As::whole), As.read(it, "newer", As::text), As.read(it, "madeFrom", As::text), As.read(it, "holds", As.list(FileInfoWrittenHolds::of)), As.read(it, "standsIn", As::flag));
        }
    }

    /**
     * Of {@code files.get}.
     */
    public record FileInfoReadHolds(String what, Long count) {
        static FileInfoReadHolds of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoReadHolds(As.read(it, "what", As::text), As.read(it, "count", As::whole));
        }
    }

    /**
     * Of {@code files.get}.
     */
    public record FileInfoReadNoticed(String code, Long count) {
        static FileInfoReadNoticed of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoReadNoticed(As.read(it, "code", As::text), As.read(it, "count", As::whole));
        }
    }

    /**
     * Of {@code files.get}.
     * @param why can be null
     */
    public record FileInfoRead(String why, List<FileInfoReadHolds> holds, List<FileInfoReadNoticed> noticed) {
        static FileInfoRead of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoRead(As.read(it, "why", As::text), As.read(it, "holds", As.list(FileInfoReadHolds::of)), As.read(it, "noticed", As.list(FileInfoReadNoticed::of)));
        }
    }

    /**
     * Of {@code files.get}.
     */
    public record FileInfoRecognised(Long pages, Long words, Long unsure, Long unread) {
        static FileInfoRecognised of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoRecognised(As.read(it, "pages", As::whole), As.read(it, "words", As::whole), As.read(it, "unsure", As::whole), As.read(it, "unread", As::whole));
        }
    }

    /**
     * Of {@code files.get}.
     */
    public record FileInfoPapersLeft(Long from, Long to) {
        static FileInfoPapersLeft of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoPapersLeft(As.read(it, "from", As::whole), As.read(it, "to", As::whole));
        }
    }

    /**
     * Of {@code files.get}.
     */
    public record FileInfoBaseDocument(String name, String title, Long version, Boolean isNow) {
        static FileInfoBaseDocument of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoBaseDocument(As.read(it, "name", As::text), As.read(it, "title", As::text), As.read(it, "version", As::whole), As.read(it, "isNow", As::flag));
        }
    }

    /**
     * Of {@code files.get}.
     */
    public record FileInfoBase(String id, String title, FileInfoBaseDocument document) {
        static FileInfoBase of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfoBase(As.read(it, "id", As::text), As.read(it, "title", As::text), As.read(it, "document", FileInfoBaseDocument::of));
        }
    }

    /**
     * Of {@code files.get}.
     * @param givenBy can be null
     * @param madeBy can be null
     * @param question can be null
     * @param state coming, waiting, ready, refused
     * @param digest can be null
     * @param problem can be null
     * @param lock can be null
     * @param lookedBy can be null
     * @param until can be null
     * @param linked can be null
     * @param run can be null
     * @param written can be null
     * @param read can be null
     * @param recognised can be null
     * @param papersLeft can be null
     * @param base can be null
     */
    public record FileInfo(String id, String name, String type, Long size, String givenBy, FileInfoMadeBy madeBy, OffsetDateTime addedAt, String question, String state, Long received, String digest, FileInfoProblem problem, Boolean hasPassword, FileInfoLock lock, String lookedBy, OffsetDateTime until, FileInfoLinked linked, String run, FileInfoWritten written, Boolean isShut, FileInfoRead read, FileInfoRecognised recognised, Boolean hasPictures, List<FileInfoPapersLeft> papersLeft, FileInfoBase base) {
        static FileInfo of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new FileInfo(As.read(it, "id", As::text), As.read(it, "name", As::text), As.read(it, "type", As::text), As.read(it, "size", As::whole), As.read(it, "givenBy", As::text), As.read(it, "madeBy", FileInfoMadeBy::of), As.read(it, "addedAt", As::time), As.read(it, "question", As::text), As.read(it, "state", As::text), As.read(it, "received", As::whole), As.read(it, "digest", As::text), As.read(it, "problem", FileInfoProblem::of), As.read(it, "hasPassword", As::flag), As.read(it, "lock", FileInfoLock::of), As.read(it, "lookedBy", As::text), As.read(it, "until", As::time), As.read(it, "linked", FileInfoLinked::of), As.read(it, "run", As::text), As.read(it, "written", FileInfoWritten::of), As.read(it, "isShut", As::flag), As.read(it, "read", FileInfoRead::of), As.read(it, "recognised", FileInfoRecognised::of), As.read(it, "hasPictures", As::flag), As.read(it, "papersLeft", As.list(FileInfoPapersLeft::of)), As.read(it, "base", FileInfoBase::of));
        }
    }

    /**
     * Of {@code runs.files}.
     */
    public record RunFileMadeByDrawn(String model, Long width, Long height) {
        static RunFileMadeByDrawn of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileMadeByDrawn(As.read(it, "model", As::text), As.read(it, "width", As::whole), As.read(it, "height", As::whole));
        }
    }

    /**
     * Of {@code runs.files}.
     * @param agent can be null
     * @param template can be null
     * @param drawn can be null
     */
    public record RunFileMadeBy(String agent, String step, String template, RunFileMadeByDrawn drawn) {
        static RunFileMadeBy of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileMadeBy(As.read(it, "agent", As::text), As.read(it, "step", As::text), As.read(it, "template", As::text), As.read(it, "drawn", RunFileMadeByDrawn::of));
        }
    }

    /**
     * Of {@code runs.files}.
     */
    public record RunFileProblem(String code, String message) {
        static RunFileProblem of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileProblem(As.read(it, "code", As::text), As.read(it, "message", As::text));
        }
    }

    /**
     * Of {@code runs.files}.
     * @param state closed, partly, open
     * @param how own, typed, read; can be null
     * @param openedAt can be null
     */
    public record RunFileLock(String state, String how, OffsetDateTime openedAt, Boolean mayOpen) {
        static RunFileLock of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileLock(As.read(it, "state", As::text), As.read(it, "how", As::text), As.read(it, "openedAt", As::time), As.read(it, "mayOpen", As::flag));
        }
    }

    /**
     * Of {@code runs.files}.
     */
    public record RunFileLinked(String place, String path, Boolean stays) {
        static RunFileLinked of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileLinked(As.read(it, "place", As::text), As.read(it, "path", As::text), As.read(it, "stays", As::flag));
        }
    }

    /**
     * Of {@code runs.files}.
     * @param what pages, sheets, rows, slides, script_out, frame_out, form_out, style_out, picture_out, address_out, link_out, other_out
     */
    public record RunFileWrittenHolds(String what, Long count) {
        static RunFileWrittenHolds of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileWrittenHolds(As.read(it, "what", As::text), As.read(it, "count", As::whole));
        }
    }

    /**
     * Of {@code runs.files}.
     * @param newer can be null
     * @param madeFrom can be null
     * @param holds can be null
     */
    public record RunFileWritten(Long version, String newer, String madeFrom, List<RunFileWrittenHolds> holds, Boolean standsIn) {
        static RunFileWritten of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileWritten(As.read(it, "version", As::whole), As.read(it, "newer", As::text), As.read(it, "madeFrom", As::text), As.read(it, "holds", As.list(RunFileWrittenHolds::of)), As.read(it, "standsIn", As::flag));
        }
    }

    /**
     * Of {@code runs.files}.
     */
    public record RunFileReadHolds(String what, Long count) {
        static RunFileReadHolds of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileReadHolds(As.read(it, "what", As::text), As.read(it, "count", As::whole));
        }
    }

    /**
     * Of {@code runs.files}.
     */
    public record RunFileReadNoticed(String code, Long count) {
        static RunFileReadNoticed of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileReadNoticed(As.read(it, "code", As::text), As.read(it, "count", As::whole));
        }
    }

    /**
     * Of {@code runs.files}.
     * @param why can be null
     */
    public record RunFileRead(String why, List<RunFileReadHolds> holds, List<RunFileReadNoticed> noticed) {
        static RunFileRead of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileRead(As.read(it, "why", As::text), As.read(it, "holds", As.list(RunFileReadHolds::of)), As.read(it, "noticed", As.list(RunFileReadNoticed::of)));
        }
    }

    /**
     * Of {@code runs.files}.
     */
    public record RunFileRecognised(Long pages, Long words, Long unsure, Long unread) {
        static RunFileRecognised of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFileRecognised(As.read(it, "pages", As::whole), As.read(it, "words", As::whole), As.read(it, "unsure", As::whole), As.read(it, "unread", As::whole));
        }
    }

    /**
     * Of {@code runs.files}.
     */
    public record RunFilePapersLeft(Long from, Long to) {
        static RunFilePapersLeft of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFilePapersLeft(As.read(it, "from", As::whole), As.read(it, "to", As::whole));
        }
    }

    /**
     * Of {@code runs.files}.
     * @param givenBy can be null
     * @param madeBy can be null
     * @param question can be null
     * @param state coming, waiting, ready, refused
     * @param digest can be null
     * @param problem can be null
     * @param lock can be null
     * @param lookedBy can be null
     * @param until can be null
     * @param linked can be null
     * @param run can be null
     * @param written can be null
     * @param read can be null
     * @param recognised can be null
     * @param papersLeft can be null
     */
    public record RunFile(String id, String name, String type, Long size, String givenBy, RunFileMadeBy madeBy, OffsetDateTime addedAt, String question, String state, Long received, String digest, RunFileProblem problem, Boolean hasPassword, RunFileLock lock, String lookedBy, OffsetDateTime until, RunFileLinked linked, String run, RunFileWritten written, Boolean isShut, RunFileRead read, RunFileRecognised recognised, Boolean hasPictures, List<RunFilePapersLeft> papersLeft) {
        static RunFile of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFile(As.read(it, "id", As::text), As.read(it, "name", As::text), As.read(it, "type", As::text), As.read(it, "size", As::whole), As.read(it, "givenBy", As::text), As.read(it, "madeBy", RunFileMadeBy::of), As.read(it, "addedAt", As::time), As.read(it, "question", As::text), As.read(it, "state", As::text), As.read(it, "received", As::whole), As.read(it, "digest", As::text), As.read(it, "problem", RunFileProblem::of), As.read(it, "hasPassword", As::flag), As.read(it, "lock", RunFileLock::of), As.read(it, "lookedBy", As::text), As.read(it, "until", As::time), As.read(it, "linked", RunFileLinked::of), As.read(it, "run", As::text), As.read(it, "written", RunFileWritten::of), As.read(it, "isShut", As::flag), As.read(it, "read", RunFileRead::of), As.read(it, "recognised", RunFileRecognised::of), As.read(it, "hasPictures", As::flag), As.read(it, "papersLeft", As.list(RunFilePapersLeft::of)));
        }
    }

    /**
     * Of {@code runs.files}.
     */
    public record RunFiles(List<RunFile> files, Long hidden) {
        static RunFiles of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunFiles(As.read(it, "files", As.list(RunFile::of)), As.read(it, "hidden", As::whole));
        }
    }

    /**
     * Of {@code runs.list}.
     * @param kind person, api, schedule, event, workflow
     * @param name can be null
     */
    public record RunRowStartedBy(String kind, String id, String name) {
        static RunRowStartedBy of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunRowStartedBy(As.read(it, "kind", As::text), As.read(it, "id", As::text), As.read(it, "name", As::text));
        }
    }

    /**
     * Of {@code runs.list}.
     */
    public record RunRowWaitsForPages(Long read, Long of) {
        static RunRowWaitsForPages of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunRowWaitsForPages(As.read(it, "read", As::whole), As.read(it, "of", As::whole));
        }
    }

    /**
     * Of {@code runs.list}.
     * @param about approval, question, event, time, worker, agent, connection, file, stop, model
     * @param role can be null
     * @param name can be null
     * @param key can be null
     * @param until can be null
     * @param pages can be null
     */
    public record RunRowWaitsFor(String about, String id, String role, List<String> people, String name, String key, OffsetDateTime since, OffsetDateTime until, RunRowWaitsForPages pages) {
        static RunRowWaitsFor of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunRowWaitsFor(As.read(it, "about", As::text), As.read(it, "id", As::text), As.read(it, "role", As::text), As.read(it, "people", As.list(As::text)), As.read(it, "name", As::text), As.read(it, "key", As::text), As.read(it, "since", As::time), As.read(it, "until", As::time), As.read(it, "pages", RunRowWaitsForPages::of));
        }
    }

    /**
     * Of {@code runs.list}.
     */
    public record RunRowDoor(String agent, Boolean namedCase) {
        static RunRowDoor of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunRowDoor(As.read(it, "agent", As::text), As.read(it, "namedCase", As::flag));
        }
    }

    /**
     * Of {@code runs.list}.
     * @param nameTitle can be null
     * @param title can be null
     */
    public record RunRowConnections(String name, String nameTitle, String key, String title) {
        static RunRowConnections of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunRowConnections(As.read(it, "name", As::text), As.read(it, "nameTitle", As::text), As.read(it, "key", As::text), As.read(it, "title", As::text));
        }
    }

    /**
     * Of {@code runs.list}.
     * @param title can be null
     */
    public record RunRowFactsTools(String id, String title, Long times, Long errors, Long tookMs) {
        static RunRowFactsTools of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunRowFactsTools(As.read(it, "id", As::text), As.read(it, "title", As::text), As.read(it, "times", As::whole), As.read(it, "errors", As::whole), As.read(it, "tookMs", As::whole));
        }
    }

    /**
     * Of {@code runs.list}.
     * @param tookMs can be null
     */
    public record RunRowFacts(String version, Long tookMs, Boolean isWorking, List<RunRowFactsTools> tools, List<String> tags) {
        static RunRowFacts of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunRowFacts(As.read(it, "version", As::text), As.read(it, "tookMs", As::whole), As.read(it, "isWorking", As::flag), As.read(it, "tools", As.list(RunRowFactsTools::of)), As.read(it, "tags", As.list(As::text)));
        }
    }

    /**
     * Of {@code runs.list}.
     * @param subject can be null
     * @param state queued, running, waiting, paused, done, failed, canceled, overdue
     * @param endedAt can be null
     * @param deadlineAt can be null
     * @param door can be null
     * @param cameBack can be null
     * @param connections can be null
     * @param workflowTitle can be null
     * @param facts can be null
     */
    public record RunRow(String id, String caseKey, String subject, String package_, String workflow, String state, RunRowStartedBy startedBy, Boolean isTest, OffsetDateTime createdAt, OffsetDateTime endedAt, OffsetDateTime deadlineAt, String costUsd, List<RunRowWaitsFor> waitsFor, RunRowDoor door, Long cameBack, List<RunRowConnections> connections, String workflowTitle, RunRowFacts facts) {
        static RunRow of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunRow(As.read(it, "id", As::text), As.read(it, "caseKey", As::text), As.read(it, "subject", As::text), As.read(it, "package", As::text), As.read(it, "workflow", As::text), As.read(it, "state", As::text), As.read(it, "startedBy", RunRowStartedBy::of), As.read(it, "isTest", As::flag), As.read(it, "createdAt", As::time), As.read(it, "endedAt", As::time), As.read(it, "deadlineAt", As::time), As.read(it, "costUsd", As::text), As.read(it, "waitsFor", As.list(RunRowWaitsFor::of)), As.read(it, "door", RunRowDoor::of), As.read(it, "cameBack", As::whole), As.read(it, "connections", As.list(RunRowConnections::of)), As.read(it, "workflowTitle", As::text), As.read(it, "facts", RunRowFacts::of));
        }
    }

    /**
     * Of {@code runs.list}.
     * @param next can be null
     * @param timeZone can be null
     */
    public record RunPage(List<RunRow> runs, String next, String timeZone) {
        static RunPage of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunPage(As.read(it, "runs", As.list(RunRow::of)), As.read(it, "next", As::text), As.read(it, "timeZone", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param kind person, api, schedule, event, workflow
     * @param name can be null
     */
    public record RunInfoStartedBy(String kind, String id, String name) {
        static RunInfoStartedBy of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoStartedBy(As.read(it, "kind", As::text), As.read(it, "id", As::text), As.read(it, "name", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     */
    public record RunInfoWaitsForPages(Long read, Long of) {
        static RunInfoWaitsForPages of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoWaitsForPages(As.read(it, "read", As::whole), As.read(it, "of", As::whole));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param about approval, question, event, time, worker, agent, connection, file, stop, model
     * @param role can be null
     * @param name can be null
     * @param key can be null
     * @param until can be null
     * @param pages can be null
     */
    public record RunInfoWaitsFor(String about, String id, String role, List<String> people, String name, String key, OffsetDateTime since, OffsetDateTime until, RunInfoWaitsForPages pages) {
        static RunInfoWaitsFor of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoWaitsFor(As.read(it, "about", As::text), As.read(it, "id", As::text), As.read(it, "role", As::text), As.read(it, "people", As.list(As::text)), As.read(it, "name", As::text), As.read(it, "key", As::text), As.read(it, "since", As::time), As.read(it, "until", As::time), As.read(it, "pages", RunInfoWaitsForPages::of));
        }
    }

    /**
     * Of {@code runs.get}.
     */
    public record RunInfoDoor(String agent, Boolean namedCase) {
        static RunInfoDoor of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoDoor(As.read(it, "agent", As::text), As.read(it, "namedCase", As::flag));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param nameTitle can be null
     * @param title can be null
     */
    public record RunInfoConnections(String name, String nameTitle, String key, String title) {
        static RunInfoConnections of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoConnections(As.read(it, "name", As::text), As.read(it, "nameTitle", As::text), As.read(it, "key", As::text), As.read(it, "title", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param state installed, retired, revoked
     */
    public record RunInfoRelease(String version, String digest, String state) {
        static RunInfoRelease of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoRelease(As.read(it, "version", As::text), As.read(it, "digest", As::text), As.read(it, "state", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param subject can be null
     * @param state queued, running, waiting, paused, done, failed, canceled, overdue
     * @param step can be null
     */
    public record RunInfoChildren(String id, String package_, String workflow, String subject, String state, String step) {
        static RunInfoChildren of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoChildren(As.read(it, "id", As::text), As.read(it, "package", As::text), As.read(it, "workflow", As::text), As.read(it, "subject", As::text), As.read(it, "state", As::text), As.read(it, "step", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param version can be null
     * @param problem can be null
     */
    public record RunInfoOthersUses(String package_, String range, String version, String problem) {
        static RunInfoOthersUses of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoOthersUses(As.read(it, "package", As::text), As.read(it, "range", As::text), As.read(it, "version", As::text), As.read(it, "problem", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param agent can be null
     */
    public record RunInfoOthersCalledBy(String package_, String version, String agent) {
        static RunInfoOthersCalledBy of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoOthersCalledBy(As.read(it, "package", As::text), As.read(it, "version", As::text), As.read(it, "agent", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param calledBy can be null
     */
    public record RunInfoOthers(List<RunInfoOthersUses> uses, RunInfoOthersCalledBy calledBy) {
        static RunInfoOthers of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoOthers(As.read(it, "uses", As.list(RunInfoOthersUses::of)), As.read(it, "calledBy", RunInfoOthersCalledBy::of));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param step can be null
     */
    public record RunInfoError(String code, String step) {
        static RunInfoError of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoError(As.read(it, "code", As::text), As.read(it, "step", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param state queued, running, waiting, paused, done, failed, canceled, overdue
     */
    public record RunInfoGoesOnFromAfter(String id, String workflow, String state) {
        static RunInfoGoesOnFromAfter of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoGoesOnFromAfter(As.read(it, "id", As::text), As.read(it, "workflow", As::text), As.read(it, "state", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param after can be null
     */
    public record RunInfoGoesOnFrom(String step, RunInfoGoesOnFromAfter after) {
        static RunInfoGoesOnFrom of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoGoesOnFrom(As.read(it, "step", As::text), As.read(it, "after", RunInfoGoesOnFromAfter::of));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param from can be null
     */
    public record RunInfoRepeats(String run, List<String> from) {
        static RunInfoRepeats of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoRepeats(As.read(it, "run", As::text), As.read(it, "from", As.list(As::text)));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param state queued, running, waiting, paused, done, failed, canceled, overdue
     * @param by can be null
     */
    public record RunInfoRepeatedBy(String id, String state, OffsetDateTime createdAt, String by) {
        static RunInfoRepeatedBy of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoRepeatedBy(As.read(it, "id", As::text), As.read(it, "state", As::text), As.read(it, "createdAt", As::time), As.read(it, "by", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param name can be null
     */
    public record RunInfoThroughKey(String id, String name) {
        static RunInfoThroughKey of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoThroughKey(As.read(it, "id", As::text), As.read(it, "name", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     */
    public record RunInfoCameAgain(Long came, Long read, String run, Long toRead) {
        static RunInfoCameAgain of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoCameAgain(As.read(it, "came", As::whole), As.read(it, "read", As::whole), As.read(it, "run", As::text), As.read(it, "toRead", As::whole));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param run can be null
     * @param state queued, running, waiting, paused, done, failed, canceled, overdue; can be null
     */
    public record RunInfoLetterBefore(OffsetDateTime at, String run, String state) {
        static RunInfoLetterBefore of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoLetterBefore(As.read(it, "at", As::time), As.read(it, "run", As::text), As.read(it, "state", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     */
    public record RunInfoNamesStepsPlanMoney(String amount, String currency) {
        static RunInfoNamesStepsPlanMoney of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoNamesStepsPlanMoney(As.read(it, "amount", As::text), As.read(it, "currency", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param tokens can be null
     * @param timeoutMs can be null
     */
    public record RunInfoNamesStepsPlan(String goal, Long max, Long atOnce, Long rounds, RunInfoNamesStepsPlanMoney money, Long tokens, Long timeoutMs) {
        static RunInfoNamesStepsPlan of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoNamesStepsPlan(As.read(it, "goal", As::text), As.read(it, "max", As::whole), As.read(it, "atOnce", As::whole), As.read(it, "rounds", As::whole), As.read(it, "money", RunInfoNamesStepsPlanMoney::of), As.read(it, "tokens", As::whole), As.read(it, "timeoutMs", As::whole));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param parent can be null
     * @param branch can be null
     * @param classes can be null
     * @param plan can be null
     */
    public record RunInfoNamesSteps(String title, String kind, String parent, String branch, Map<String, String> classes, RunInfoNamesStepsPlan plan) {
        static RunInfoNamesSteps of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoNamesSteps(As.read(it, "title", As::text), As.read(it, "kind", As::text), As.read(it, "parent", As::text), As.read(it, "branch", As::text), As.read(it, "classes", As.map(As::text)), As.read(it, "plan", RunInfoNamesStepsPlan::of));
        }
    }

    /**
     * Of {@code runs.get}.
     */
    public record RunInfoNamesRulesVariantsBy(String field, String title) {
        static RunInfoNamesRulesVariantsBy of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoNamesRulesVariantsBy(As.read(it, "field", As::text), As.read(it, "title", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param note can be null
     */
    public record RunInfoNamesRulesVariantsOf(String title, String note, Map<String, String> notes) {
        static RunInfoNamesRulesVariantsOf of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoNamesRulesVariantsOf(As.read(it, "title", As::text), As.read(it, "note", As::text), As.read(it, "notes", As.map(As::text)));
        }
    }

    /**
     * Of {@code runs.get}.
     */
    public record RunInfoNamesRulesVariants(RunInfoNamesRulesVariantsBy by, Map<String, RunInfoNamesRulesVariantsOf> of) {
        static RunInfoNamesRulesVariants of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoNamesRulesVariants(As.read(it, "by", RunInfoNamesRulesVariantsBy::of), As.read(it, "of", As.map(RunInfoNamesRulesVariantsOf::of)));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param variants can be null
     */
    public record RunInfoNamesRules(String title, Map<String, String> notes, RunInfoNamesRulesVariants variants) {
        static RunInfoNamesRules of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoNamesRules(As.read(it, "title", As::text), As.read(it, "notes", As.map(As::text)), As.read(it, "variants", RunInfoNamesRulesVariants::of));
        }
    }

    /**
     * Of {@code runs.get}.
     */
    public record RunInfoNamesOthers(String title, Map<String, String> workflows, Map<String, String> agents) {
        static RunInfoNamesOthers of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoNamesOthers(As.read(it, "title", As::text), As.read(it, "workflows", As.map(As::text)), As.read(it, "agents", As.map(As::text)));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param connections can be null
     * @param others can be null
     */
    public record RunInfoNames(Map<String, String> workflows, Map<String, RunInfoNamesSteps> steps, Map<String, String> tools, List<String> undo, Map<String, RunInfoNamesRules> rules, Map<String, String> agents, Map<String, String> connections, Map<String, RunInfoNamesOthers> others) {
        static RunInfoNames of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoNames(As.read(it, "workflows", As.map(As::text)), As.read(it, "steps", As.map(RunInfoNamesSteps::of)), As.read(it, "tools", As.map(As::text)), As.read(it, "undo", As.list(As::text)), As.read(it, "rules", As.map(RunInfoNamesRules::of)), As.read(it, "agents", As.map(As::text)), As.read(it, "connections", As.map(As::text)), As.read(it, "others", As.map(RunInfoNamesOthers::of)));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param title can be null
     * @param what put, remove
     * @param why can be null
     */
    public record RunInfoKnowledgeDocuments(String name, String title, String what, Boolean wasThere, String why) {
        static RunInfoKnowledgeDocuments of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoKnowledgeDocuments(As.read(it, "name", As::text), As.read(it, "title", As::text), As.read(it, "what", As::text), As.read(it, "wasThere", As::flag), As.read(it, "why", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param baseTitle can be null
     * @param state reads, waits, answers, refused, unreadable, replaced, gone
     * @param version can be null
     */
    public record RunInfoKnowledge(String step, OffsetDateTime at, String base, String baseTitle, String state, Long version, Long count, List<RunInfoKnowledgeDocuments> documents, Boolean mayOpen) {
        static RunInfoKnowledge of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoKnowledge(As.read(it, "step", As::text), As.read(it, "at", As::time), As.read(it, "base", As::text), As.read(it, "baseTitle", As::text), As.read(it, "state", As::text), As.read(it, "version", As::whole), As.read(it, "count", As::whole), As.read(it, "documents", As.list(RunInfoKnowledgeDocuments::of)), As.read(it, "mayOpen", As::flag));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param title can be null
     */
    public record RunInfoFactsTools(String id, String title, Long times, Long errors, Long tookMs) {
        static RunInfoFactsTools of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoFactsTools(As.read(it, "id", As::text), As.read(it, "title", As::text), As.read(it, "times", As::whole), As.read(it, "errors", As::whole), As.read(it, "tookMs", As::whole));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param tookMs can be null
     */
    public record RunInfoFacts(String version, Long tookMs, Boolean isWorking, List<RunInfoFactsTools> tools, List<String> tags) {
        static RunInfoFacts of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoFacts(As.read(it, "version", As::text), As.read(it, "tookMs", As::whole), As.read(it, "isWorking", As::flag), As.read(it, "tools", As.list(RunInfoFactsTools::of)), As.read(it, "tags", As.list(As::text)));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param what tokens, runs
     */
    public record RunInfoBudgetOwn(String what, Long limit, Long left) {
        static RunInfoBudgetOwn of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoBudgetOwn(As.read(it, "what", As::text), As.read(it, "limit", As::whole), As.read(it, "left", As::whole));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param for_ unit, area, package, other_packages, agent, person, access_key
     * @param package_ can be null
     * @param agent can be null
     * @param unit can be null
     * @param per hour, day, week, month, any_60_minutes, any_24_hours, any_7_days
     * @param isClosed can be null
     * @param isCall can be null
     * @param isSlow can be null
     * @param share full, grows; can be null
     * @param says can be null
     * @param own can be null
     * @param seconds can be null
     */
    public record RunInfoBudget(String for_, String package_, String agent, String unit, String per, OffsetDateTime until, Boolean isHeld, Object isClosed, Object isCall, Object isSlow, String share, String says, RunInfoBudgetOwn own, Long seconds, String message) {
        static RunInfoBudget of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfoBudget(As.read(it, "for", As::text), As.read(it, "package", As::text), As.read(it, "agent", As::text), As.read(it, "unit", As::text), As.read(it, "per", As::text), As.read(it, "until", As::time), As.read(it, "isHeld", As::flag), As.read(it, "isClosed", As::any), As.read(it, "isCall", As::any), As.read(it, "isSlow", As::any), As.read(it, "share", As::text), As.read(it, "says", As::text), As.read(it, "own", RunInfoBudgetOwn::of), As.read(it, "seconds", As::whole), As.read(it, "message", As::text));
        }
    }

    /**
     * Of {@code runs.get}.
     * @param subject can be null
     * @param state queued, running, waiting, paused, done, failed, canceled, overdue
     * @param endedAt can be null
     * @param deadlineAt can be null
     * @param door can be null
     * @param cameBack can be null
     * @param connections can be null
     * @param parentRunId can be null
     * @param moreChildren can be null
     * @param others can be null
     * @param error can be null
     * @param goesOnFrom can be null
     * @param repeats can be null
     * @param hasTries can be null
     * @param throughKey can be null
     * @param cameAgain can be null
     * @param letterBefore can be null
     * @param lastEventAt can be null
     * @param values shown, own, own_conversation, hidden, conversation, deleted
     * @param conversation can be null
     * @param searches can be null
     * @param bases can be null
     * @param knowledge can be null
     * @param facts can be null
     * @param budget can be null
     * @param heldAt can be null
     */
    public record RunInfo(String id, String caseKey, String subject, String package_, String workflow, String state, RunInfoStartedBy startedBy, Boolean isTest, OffsetDateTime createdAt, OffsetDateTime endedAt, OffsetDateTime deadlineAt, String costUsd, List<RunInfoWaitsFor> waitsFor, RunInfoDoor door, Long cameBack, List<RunInfoConnections> connections, RunInfoRelease release, String parentRunId, List<RunInfoChildren> children, Long moreChildren, RunInfoOthers others, RunInfoError error, RunInfoGoesOnFrom goesOnFrom, RunInfoRepeats repeats, List<RunInfoRepeatedBy> repeatedBy, Boolean hasTries, RunInfoThroughKey throughKey, RunInfoCameAgain cameAgain, RunInfoLetterBefore letterBefore, Boolean isSettled, Long events, OffsetDateTime lastEventAt, String values, String conversation, Boolean recordDeleted, Boolean hasDecisionRecord, RunInfoNames names, Map<String, String> searches, Map<String, String> bases, List<RunInfoKnowledge> knowledge, RunInfoFacts facts, RunInfoBudget budget, String heldAt) {
        static RunInfo of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new RunInfo(As.read(it, "id", As::text), As.read(it, "caseKey", As::text), As.read(it, "subject", As::text), As.read(it, "package", As::text), As.read(it, "workflow", As::text), As.read(it, "state", As::text), As.read(it, "startedBy", RunInfoStartedBy::of), As.read(it, "isTest", As::flag), As.read(it, "createdAt", As::time), As.read(it, "endedAt", As::time), As.read(it, "deadlineAt", As::time), As.read(it, "costUsd", As::text), As.read(it, "waitsFor", As.list(RunInfoWaitsFor::of)), As.read(it, "door", RunInfoDoor::of), As.read(it, "cameBack", As::whole), As.read(it, "connections", As.list(RunInfoConnections::of)), As.read(it, "release", RunInfoRelease::of), As.read(it, "parentRunId", As::text), As.read(it, "children", As.list(RunInfoChildren::of)), As.read(it, "moreChildren", As::whole), As.read(it, "others", RunInfoOthers::of), As.read(it, "error", RunInfoError::of), As.read(it, "goesOnFrom", RunInfoGoesOnFrom::of), As.read(it, "repeats", RunInfoRepeats::of), As.read(it, "repeatedBy", As.list(RunInfoRepeatedBy::of)), As.read(it, "hasTries", As::flag), As.read(it, "throughKey", RunInfoThroughKey::of), As.read(it, "cameAgain", RunInfoCameAgain::of), As.read(it, "letterBefore", RunInfoLetterBefore::of), As.read(it, "isSettled", As::flag), As.read(it, "events", As::whole), As.read(it, "lastEventAt", As::time), As.read(it, "values", As::text), As.read(it, "conversation", As::text), As.read(it, "recordDeleted", As::flag), As.read(it, "hasDecisionRecord", As::flag), As.read(it, "names", RunInfoNames::of), As.read(it, "searches", As.map(As::text)), As.read(it, "bases", As.map(As::text)), As.read(it, "knowledge", As.list(RunInfoKnowledge::of)), As.read(it, "facts", RunInfoFacts::of), As.read(it, "budget", RunInfoBudget::of), As.read(it, "heldAt", As::text));
        }
    }

    /**
     * Of {@code webhooks.list}.
     * @param source stored, vault, aws, azure
     * @param reference can be null
     * @param oldUntil can be null
     */
    public record WebhookInfoSecret(String source, String reference, OffsetDateTime since, OffsetDateTime oldUntil) {
        static WebhookInfoSecret of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new WebhookInfoSecret(As.read(it, "source", As::text), As.read(it, "reference", As::text), As.read(it, "since", As::time), As.read(it, "oldUntil", As::time));
        }
    }

    /**
     * Of {@code webhooks.list}.
     * @param why person, gone, failed
     */
    public record WebhookInfoOff(OffsetDateTime since, String why) {
        static WebhookInfoOff of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new WebhookInfoOff(As.read(it, "since", As::time), As.read(it, "why", As::text));
        }
    }

    /**
     * Of {@code webhooks.list}.
     * @param status can be null
     * @param code can be null
     * @param tookMs can be null
     * @param again can be null
     */
    public record WebhookInfoLast(OffsetDateTime at, Long status, String code, Long tookMs, OffsetDateTime again) {
        static WebhookInfoLast of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new WebhookInfoLast(As.read(it, "at", As::time), As.read(it, "status", As::whole), As.read(it, "code", As::text), As.read(it, "tookMs", As::whole), As.read(it, "again", As::time));
        }
    }

    /**
     * Of {@code webhooks.list}.
     * @param kind address, host
     * @param workflows can be null
     * @param off can be null
     * @param last can be null
     */
    public record WebhookInfo(String id, String kind, String address, List<String> events, List<String> workflows, Boolean withOutput, Long version, OffsetDateTime addedAt, String addedBy, WebhookInfoSecret secret, WebhookInfoOff off, Long waiting, WebhookInfoLast last) {
        static WebhookInfo of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new WebhookInfo(As.read(it, "id", As::text), As.read(it, "kind", As::text), As.read(it, "address", As::text), As.read(it, "events", As.list(As::text)), As.read(it, "workflows", As.list(As::text)), As.read(it, "withOutput", As::flag), As.read(it, "version", As::whole), As.read(it, "addedAt", As::time), As.read(it, "addedBy", As::text), As.read(it, "secret", WebhookInfoSecret::of), As.read(it, "off", WebhookInfoOff::of), As.read(it, "waiting", As::whole), As.read(it, "last", WebhookInfoLast::of));
        }
    }

    /**
     * Of {@code webhooks.list}.
     */
    public record WebhooksWorkflows(String id, String title) {
        static WebhooksWorkflows of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new WebhooksWorkflows(As.read(it, "id", As::text), As.read(it, "title", As::text));
        }
    }

    /**
     * Of {@code webhooks.list}.
     * @param services vault, aws, azure
     */
    public record Webhooks(List<WebhookInfo> webhooks, List<WebhooksWorkflows> workflows, List<String> services) {
        static Webhooks of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new Webhooks(As.read(it, "webhooks", As.list(WebhookInfo::of)), As.read(it, "workflows", As.list(WebhooksWorkflows::of)), As.read(it, "services", As.list(As::text)));
        }
    }

    /**
     * Of {@code webhook_calls.list}.
     * @param run can be null
     * @param number can be null
     * @param state waits, sent, given_up, not_needed
     * @param triedAt can be null
     * @param again can be null
     * @param status can be null
     * @param code can be null
     * @param tookMs can be null
     */
    public record WebhookCall(String id, String webhook, String address, String event, String run, Long number, String state, OffsetDateTime at, Long tries, OffsetDateTime triedAt, OffsetDateTime again, Long status, String code, Long tookMs, Boolean canSendAgain) {
        static WebhookCall of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new WebhookCall(As.read(it, "id", As::text), As.read(it, "webhook", As::text), As.read(it, "address", As::text), As.read(it, "event", As::text), As.read(it, "run", As::text), As.read(it, "number", As::whole), As.read(it, "state", As::text), As.read(it, "at", As::time), As.read(it, "tries", As::whole), As.read(it, "triedAt", As::time), As.read(it, "again", As::time), As.read(it, "status", As::whole), As.read(it, "code", As::text), As.read(it, "tookMs", As::whole), As.read(it, "canSendAgain", As::flag));
        }
    }

    /**
     * Of {@code webhook_calls.list}.
     * @param next can be null
     */
    public record WebhookCalls(List<WebhookCall> calls, String next) {
        static WebhookCalls of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new WebhookCalls(As.read(it, "calls", As.list(WebhookCall::of)), As.read(it, "next", As::text));
        }
    }
}
