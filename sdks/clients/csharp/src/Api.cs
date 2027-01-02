// Written by scripts/agent-clients.ts from docs/agents/runtime-openapi.json. Do not change it by hand: run `bun run agents:clients`.
#nullable enable
// a shape has the name that it has everywhere
#pragma warning disable CA1716
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Nexgile.Runtime.Shapes;

internal static class Api
{
    /// <summary>Each route that a program may call: its name, its method and its address.</summary>
    internal const string Routes = """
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
}

/// <summary>Of <c>me.get</c>.</summary>
public sealed record MeAreasSees
{
    [JsonPropertyName("starts")] public bool Starts { get; init; }
    [JsonPropertyName("runs")] public bool Runs { get; init; }
    [JsonPropertyName("bases")] public bool? Bases { get; init; }
    [JsonPropertyName("alerts")] public bool? Alerts { get; init; }
    [JsonPropertyName("studio")] public bool? Studio { get; init; }
    [JsonPropertyName("help")] public bool? Help { get; init; }
}

/// <summary>Of <c>me.get</c>.</summary>
public sealed record MeAreasClasses
{
    /// <summary>unofficial, official, official-sensitive, protected, secret, top-secret</summary>
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
}

/// <summary>Of <c>me.get</c>.</summary>
public sealed record MeAreasAbsence
{
    [JsonPropertyName("firstDay")] public string FirstDay { get; init; } = null!;
    [JsonPropertyName("lastDay")] public string LastDay { get; init; } = null!;
    [JsonPropertyName("isNow")] public bool IsNow { get; init; }
    /// <summary>self, administrator</summary>
    [JsonPropertyName("saidBy")] public string SaidBy { get; init; } = null!;
}

/// <summary>Of <c>me.get</c>.</summary>
public sealed record MeAreas
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("roles")] public IReadOnlyList<string> Roles { get; init; } = null!;
    [JsonPropertyName("sees")] public MeAreasSees Sees { get; init; } = null!;
    /// <summary>a2a, across, alerts, answer_sources, app_sources, budgets, changes_overview, channels, chat, computers, connections, event_addresses, files, flows, hosted, knowledge, knowledge_facts, mcp, memory, model_choice, models, organization_rules, outside_index, programs, public_agents, quality, questions, run_questions, runs, schedules, sealed_box, settings, signs, start_lists, tours, translations, usage, web, workbench</summary>
    [JsonPropertyName("features")] public IReadOnlyList<string>? Features { get; init; }
    [JsonPropertyName("classes")] public IReadOnlyList<MeAreasClasses>? Classes { get; init; }
    [JsonPropertyName("isCheck")] public JsonElement? IsCheck { get; init; }
    [JsonPropertyName("isForTests")] public JsonElement? IsForTests { get; init; }
    [JsonPropertyName("absence")] public MeAreasAbsence? Absence { get; init; }
}

/// <summary>Of <c>me.get</c>.</summary>
public sealed record Me
{
    /// <summary>person, access_key</summary>
    [JsonPropertyName("kind")] public string Kind { get; init; } = null!;
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("email")] public string? Email { get; init; }
    [JsonPropertyName("areas")] public IReadOnlyList<MeAreas> Areas { get; init; } = null!;
    [JsonPropertyName("version")] public string Version { get; init; } = null!;
    [JsonPropertyName("development")] public bool Development { get; init; }
}

/// <summary>Of <c>guard.ask</c>.</summary>
public sealed record GuardRequestMessages
{
    /// <summary>user, assistant, system, tool</summary>
    [JsonPropertyName("role")] public string Role { get; init; } = null!;
    [JsonPropertyName("text")] public string Text { get; init; } = null!;
}

/// <summary>Of <c>guard.ask</c>.</summary>
public sealed record GuardRequestTool
{
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("values")] public IReadOnlyDictionary<string, JsonElement>? Values { get; init; }
    [JsonPropertyName("answer")] public JsonElement? Answer { get; init; }
    [JsonPropertyName("onlyReads")] public bool? OnlyReads { get; init; }
}

/// <summary>Of <c>guard.ask</c>.</summary>
public sealed record GuardRequestYes
{
    [JsonPropertyName("ticket")] public string Ticket { get; init; } = null!;
    [JsonPropertyName("by")] public string By { get; init; } = null!;
}

/// <summary>Of <c>guard.ask</c>.</summary>
public sealed record GuardRequest
{
    /// <summary>prompt, tool_call, tool_answer, reply</summary>
    [JsonPropertyName("kind")] public string Kind { get; init; } = null!;
    [JsonPropertyName("policies")] public IReadOnlyList<string> Policies { get; init; } = null!;
    [JsonPropertyName("text")] public string? Text { get; init; }
    [JsonPropertyName("messages")] public IReadOnlyList<GuardRequestMessages>? Messages { get; init; }
    [JsonPropertyName("tool")] public GuardRequestTool? Tool { get; init; }
    [JsonPropertyName("map")] public string? Map { get; init; }
    [JsonPropertyName("talk")] public string? Talk { get; init; }
    [JsonPropertyName("isBeginning")] public bool? IsBeginning { get; init; }
    [JsonPropertyName("restore")] public bool? Restore { get; init; }
    /// <summary>en, de</summary>
    [JsonPropertyName("language")] public string? Language { get; init; }
    [JsonPropertyName("yes")] public GuardRequestYes? Yes { get; init; }
}

/// <summary>Of <c>guard.ask</c>.</summary>
public sealed record GuardAnswerMessages
{
    /// <summary>user, assistant, system, tool</summary>
    [JsonPropertyName("role")] public string Role { get; init; } = null!;
    [JsonPropertyName("text")] public string Text { get; init; } = null!;
}

/// <summary>Of <c>guard.ask</c>.</summary>
public sealed record GuardAnswerTool
{
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("values")] public IReadOnlyDictionary<string, JsonElement>? Values { get; init; }
    [JsonPropertyName("answer")] public JsonElement? Answer { get; init; }
    [JsonPropertyName("onlyReads")] public bool? OnlyReads { get; init; }
}

/// <summary>Of <c>guard.ask</c>.</summary>
public sealed record GuardFind
{
    /// <summary>value, order, topic, harm, rule, server, off_topic, no_sense, tool, sign, depth, stop</summary>
    [JsonPropertyName("what")] public string What { get; init; } = null!;
    [JsonPropertyName("kind")] public string Kind { get; init; } = null!;
    [JsonPropertyName("name")] public string? Name { get; init; }
    /// <summary>note, hide, ask, refuse</summary>
    [JsonPropertyName("rule")] public string Rule { get; init; } = null!;
    /// <summary>low, medium, high, critical</summary>
    [JsonPropertyName("severity")] public string Severity { get; init; } = null!;
    [JsonPropertyName("count")] public long Count { get; init; }
    [JsonPropertyName("at")] public IReadOnlyList<string> At { get; init; } = null!;
}

/// <summary>Of <c>guard.ask</c>.</summary>
public sealed record GuardAsk
{
    [JsonPropertyName("question")] public string Question { get; init; } = null!;
    [JsonPropertyName("ticket")] public string Ticket { get; init; } = null!;
    [JsonPropertyName("until")] public DateTimeOffset Until { get; init; }
}

/// <summary>Of <c>guard.ask</c>.</summary>
public sealed record GuardAnswerOnly
{
    [JsonPropertyName("topics")] public IReadOnlyList<string> Topics { get; init; } = null!;
    [JsonPropertyName("says")] public string Says { get; init; } = null!;
}

/// <summary>Of <c>guard.ask</c>.</summary>
public sealed record GuardAnswer
{
    /// <summary>go_on, changed, ask_a_person, blocked</summary>
    [JsonPropertyName("result")] public string Result { get; init; } = null!;
    [JsonPropertyName("text")] public string? Text { get; init; }
    [JsonPropertyName("messages")] public IReadOnlyList<GuardAnswerMessages>? Messages { get; init; }
    [JsonPropertyName("tool")] public GuardAnswerTool? Tool { get; init; }
    [JsonPropertyName("found")] public IReadOnlyList<GuardFind> Found { get; init; } = null!;
    [JsonPropertyName("gaps")] public IReadOnlyList<string> Gaps { get; init; } = null!;
    [JsonPropertyName("says")] public string? Says { get; init; }
    [JsonPropertyName("ask")] public GuardAsk? Ask { get; init; }
    [JsonPropertyName("only")] public GuardAnswerOnly? Only { get; init; }
    [JsonPropertyName("notPutBack")] public IReadOnlyList<string> NotPutBack { get; init; } = null!;
    [JsonPropertyName("settled")] public long? Settled { get; init; }
    [JsonPropertyName("map")] public string? Map { get; init; }
    [JsonPropertyName("mapUntil")] public DateTimeOffset? MapUntil { get; init; }
    [JsonPropertyName("policies")] public IReadOnlyList<string> Policies { get; init; } = null!;
    [JsonPropertyName("call")] public string Call { get; init; } = null!;
}

/// <summary>Of <c>guard.restore</c>.</summary>
public sealed record GuardRestored
{
    [JsonPropertyName("text")] public string? Text { get; init; }
    [JsonPropertyName("value")] public JsonElement? Value { get; init; }
    [JsonPropertyName("notPutBack")] public IReadOnlyList<string> NotPutBack { get; init; } = null!;
    [JsonPropertyName("call")] public string Call { get; init; } = null!;
}

/// <summary>Of <c>guard.policies</c>.</summary>
public sealed record GuardPolicy
{
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("version")] public long Version { get; init; }
    [JsonPropertyName("title")] public string? Title { get; init; }
    [JsonPropertyName("policy")] public JsonElement Policy { get; init; }
}

/// <summary>Of <c>guard.policies</c>.</summary>
public sealed record GuardPolicies
{
    [JsonPropertyName("policies")] public IReadOnlyList<GuardPolicy> Policies { get; init; } = null!;
}

/// <summary>Of <c>memory_entries.put</c>.</summary>
public sealed record MemoryPlace
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("version")] public long Version { get; init; }
}

/// <summary>Of <c>memory_entries.put</c>.</summary>
public sealed record MemoryResult
{
    /// <summary>kept, changed, known, waits, refused</summary>
    [JsonPropertyName("is")] public string Is { get; init; } = null!;
    [JsonPropertyName("key")] public string? Key { get; init; }
    [JsonPropertyName("entry")] public MemoryPlace? Entry { get; init; }
    [JsonPropertyName("hidden")] public IReadOnlyList<string> Hidden { get; init; } = null!;
    /// <summary>invalid, hidden, harmful, marked, rules, too_long, kind, owner, no_right, future, over, twice, other_owner, deleted, said_no, objected, full</summary>
    [JsonPropertyName("why")] public string? Why { get; init; }
    [JsonPropertyName("message")] public string? Message { get; init; }
}

/// <summary>Of <c>memory_entries.put</c>.</summary>
public sealed record MemoryResults
{
    [JsonPropertyName("entries")] public IReadOnlyList<MemoryResult> Entries { get; init; } = null!;
}

/// <summary>Of <c>memory_entries.list</c>.</summary>
public sealed record MemoryAgent
{
    [JsonPropertyName("package")] public string Package { get; init; } = null!;
    [JsonPropertyName("agent")] public string Agent { get; init; } = null!;
}

/// <summary>Of <c>memory_entries.list</c>.</summary>
public sealed record MemoryEntry
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("version")] public long Version { get; init; }
    [JsonPropertyName("owner")] public IReadOnlyDictionary<string, JsonElement> Owner { get; init; } = null!;
    [JsonPropertyName("text")] public string Text { get; init; } = null!;
    [JsonPropertyName("kind")] public string? Kind { get; init; }
    [JsonPropertyName("source")] public string? Source { get; init; }
    [JsonPropertyName("key")] public string? Key { get; init; }
    [JsonPropertyName("at")] public DateTimeOffset At { get; init; }
    [JsonPropertyName("writtenAt")] public DateTimeOffset WrittenAt { get; init; }
    [JsonPropertyName("until")] public DateTimeOffset Until { get; init; }
    /// <summary>program, agent, person</summary>
    [JsonPropertyName("by")] public string By { get; init; } = null!;
    [JsonPropertyName("agent")] public MemoryAgent? Agent { get; init; }
}

/// <summary>Of <c>memory_entries.list</c>.</summary>
public sealed record MemoryPage
{
    [JsonPropertyName("entries")] public IReadOnlyList<MemoryEntry> Entries { get; init; } = null!;
    [JsonPropertyName("next")] public string? Next { get; init; }
}

/// <summary>Of <c>memory_entries.find</c>.</summary>
public sealed record MemoryHit
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("version")] public long Version { get; init; }
    [JsonPropertyName("owner")] public IReadOnlyDictionary<string, JsonElement> Owner { get; init; } = null!;
    [JsonPropertyName("text")] public string Text { get; init; } = null!;
    [JsonPropertyName("kind")] public string? Kind { get; init; }
    [JsonPropertyName("source")] public string? Source { get; init; }
    [JsonPropertyName("key")] public string? Key { get; init; }
    [JsonPropertyName("at")] public DateTimeOffset At { get; init; }
    [JsonPropertyName("writtenAt")] public DateTimeOffset WrittenAt { get; init; }
    [JsonPropertyName("until")] public DateTimeOffset Until { get; init; }
    /// <summary>program, agent, person</summary>
    [JsonPropertyName("by")] public string By { get; init; } = null!;
    [JsonPropertyName("agent")] public MemoryAgent? Agent { get; init; }
    /// <summary>words, meaning, both</summary>
    [JsonPropertyName("found")] public string Found { get; init; } = null!;
    [JsonPropertyName("likeness")] public decimal? Likeness { get; init; }
}

/// <summary>Of <c>memory_entries.find</c>.</summary>
public sealed record MemoryFound
{
    [JsonPropertyName("entries")] public IReadOnlyList<MemoryHit> Entries { get; init; } = null!;
    [JsonPropertyName("more")] public bool More { get; init; }
    /// <summary>no_model, not_ready, away, stopped, late, kept, no_vector, only_codes, too_many, service_away</summary>
    [JsonPropertyName("without")] public string? Without { get; init; }
}

/// <summary>Of <c>memory_entries.get</c>.</summary>
public sealed record MemoryVersion
{
    [JsonPropertyName("version")] public long Version { get; init; }
    [JsonPropertyName("text")] public string Text { get; init; } = null!;
    [JsonPropertyName("kind")] public string? Kind { get; init; }
    [JsonPropertyName("source")] public string? Source { get; init; }
    [JsonPropertyName("at")] public DateTimeOffset At { get; init; }
    [JsonPropertyName("writtenAt")] public DateTimeOffset WrittenAt { get; init; }
    /// <summary>program, agent, person</summary>
    [JsonPropertyName("by")] public string By { get; init; } = null!;
    [JsonPropertyName("program")] public string? Program { get; init; }
}

/// <summary>Of <c>memory_entries.get</c>.</summary>
public sealed record MemoryHistory
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("version")] public long Version { get; init; }
    [JsonPropertyName("owner")] public IReadOnlyDictionary<string, JsonElement> Owner { get; init; } = null!;
    [JsonPropertyName("text")] public string Text { get; init; } = null!;
    [JsonPropertyName("kind")] public string? Kind { get; init; }
    [JsonPropertyName("source")] public string? Source { get; init; }
    [JsonPropertyName("key")] public string? Key { get; init; }
    [JsonPropertyName("at")] public DateTimeOffset At { get; init; }
    [JsonPropertyName("writtenAt")] public DateTimeOffset WrittenAt { get; init; }
    [JsonPropertyName("until")] public DateTimeOffset Until { get; init; }
    /// <summary>program, agent, person</summary>
    [JsonPropertyName("by")] public string By { get; init; } = null!;
    [JsonPropertyName("agent")] public MemoryAgent? Agent { get; init; }
    [JsonPropertyName("versions")] public IReadOnlyList<MemoryVersion> Versions { get; init; } = null!;
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfoLimit
{
    [JsonPropertyName("atOnce")] public long? AtOnce { get; init; }
    [JsonPropertyName("perHour")] public long? PerHour { get; init; }
    [JsonPropertyName("perSender")] public long? PerSender { get; init; }
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfoLine
{
    [JsonPropertyName("waiting")] public long Waiting { get; init; }
    [JsonPropertyName("since")] public DateTimeOffset Since { get; init; }
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfoHeld
{
    [JsonPropertyName("runId")] public string RunId { get; init; } = null!;
    [JsonPropertyName("runs")] public long Runs { get; init; }
    [JsonPropertyName("since")] public DateTimeOffset Since { get; init; }
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfoThanks
{
    [JsonPropertyName("letters")] public long Letters { get; init; }
    [JsonPropertyName("lastAt")] public DateTimeOffset? LastAt { get; init; }
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfoEvent
{
    [JsonPropertyName("address")] public string Address { get; init; } = null!;
    /// <summary>signature, access_key</summary>
    [JsonPropertyName("proof")] public string Proof { get; init; } = null!;
    [JsonPropertyName("hasSecret")] public bool HasSecret { get; init; }
    /// <summary>standard, github, gitlab, stripe, shopify, slack, jira, salesforce, graph, hmac, header, basic, certificate</summary>
    [JsonPropertyName("form")] public string? Form { get; init; }
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfoSchedule
{
    [JsonPropertyName("cron")] public string Cron { get; init; } = null!;
    [JsonPropertyName("timeZone")] public string TimeZone { get; init; } = null!;
    [JsonPropertyName("isNeverLate")] public bool IsNeverLate { get; init; }
    [JsonPropertyName("nextAt")] public DateTimeOffset? NextAt { get; init; }
    [JsonPropertyName("lastAt")] public DateTimeOffset? LastAt { get; init; }
    [JsonPropertyName("pausedAt")] public DateTimeOffset? PausedAt { get; init; }
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfoAppWhat
{
    [JsonPropertyName("en")] public string En { get; init; } = null!;
    [JsonPropertyName("de")] public string De { get; init; } = null!;
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfoAppProblem
{
    [JsonPropertyName("code")] public string Code { get; init; } = null!;
    [JsonPropertyName("message")] public string Message { get; init; } = null!;
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfoAppEvents
{
    [JsonPropertyName("address")] public string Address { get; init; } = null!;
    [JsonPropertyName("page")] public string? Page { get; init; }
    [JsonPropertyName("hasSecret")] public bool HasSecret { get; init; }
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfoApp
{
    [JsonPropertyName("connection")] public string Connection { get; init; } = null!;
    [JsonPropertyName("app")] public string App { get; init; } = null!;
    [JsonPropertyName("system")] public string System { get; init; } = null!;
    [JsonPropertyName("start")] public string Start { get; init; } = null!;
    [JsonPropertyName("version")] public string Version { get; init; } = null!;
    [JsonPropertyName("what")] public StartInfoAppWhat? What { get; init; }
    [JsonPropertyName("everySeconds")] public long EverySeconds { get; init; }
    [JsonPropertyName("since")] public DateTimeOffset? Since { get; init; }
    [JsonPropertyName("askedAt")] public DateTimeOffset? AskedAt { get; init; }
    [JsonPropertyName("eventAt")] public DateTimeOffset? EventAt { get; init; }
    [JsonPropertyName("problem")] public StartInfoAppProblem? Problem { get; init; }
    [JsonPropertyName("events")] public StartInfoAppEvents? Events { get; init; }
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record StartInfo
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("package")] public string Package { get; init; } = null!;
    [JsonPropertyName("workflow")] public string Workflow { get; init; } = null!;
    [JsonPropertyName("workflowTitle")] public string? WorkflowTitle { get; init; }
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("title")] public string? Title { get; init; }
    /// <summary>manual, api, event, app, schedule</summary>
    [JsonPropertyName("kind")] public string Kind { get; init; } = null!;
    [JsonPropertyName("openTo")] public IReadOnlyList<string> OpenTo { get; init; } = null!;
    [JsonPropertyName("isForYou")] public bool IsForYou { get; init; }
    [JsonPropertyName("limit")] public StartInfoLimit Limit { get; init; } = null!;
    [JsonPropertyName("line")] public StartInfoLine? Line { get; init; }
    [JsonPropertyName("held")] public IReadOnlyList<StartInfoHeld> Held { get; init; } = null!;
    [JsonPropertyName("thanks")] public StartInfoThanks? Thanks { get; init; }
    [JsonPropertyName("event")] public StartInfoEvent? Event { get; init; }
    [JsonPropertyName("schedule")] public StartInfoSchedule? Schedule { get; init; }
    [JsonPropertyName("app")] public StartInfoApp? App { get; init; }
}

/// <summary>Of <c>starts.list</c>.</summary>
public sealed record Starts
{
    [JsonPropertyName("starts")] public IReadOnlyList<StartInfo> StartsValue { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormStopped
{
    /// <summary>pause, end</summary>
    [JsonPropertyName("form")] public string Form { get; init; } = null!;
    [JsonPropertyName("since")] public DateTimeOffset Since { get; init; }
    [JsonPropertyName("until")] public DateTimeOffset? Until { get; init; }
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormNeedsPersonConnections
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormNeedsPersonLimits
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormNeedsPersonQuestions
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormNeedsPersonNamed
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormNeedsPerson
{
    [JsonPropertyName("connections")] public IReadOnlyList<StartFormNeedsPersonConnections> Connections { get; init; } = null!;
    [JsonPropertyName("limits")] public IReadOnlyList<StartFormNeedsPersonLimits> Limits { get; init; } = null!;
    [JsonPropertyName("questions")] public IReadOnlyList<StartFormNeedsPersonQuestions>? Questions { get; init; }
    [JsonPropertyName("named")] public IReadOnlyList<StartFormNeedsPersonNamed>? Named { get; init; }
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormFilesLinks
{
    [JsonPropertyName("place")] public string Place { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormFiles
{
    [JsonPropertyName("most")] public long Most { get; init; }
    [JsonPropertyName("ofArea")] public long OfArea { get; init; }
    [JsonPropertyName("together")] public long? Together { get; init; }
    [JsonPropertyName("lookedBy")] public string? LookedBy { get; init; }
    [JsonPropertyName("links")] public IReadOnlyList<StartFormFilesLinks> Links { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormExamples
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
    [JsonPropertyName("input")] public IReadOnlyDictionary<string, JsonElement> Input { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormConnectionsChoicesLeadsTo
{
    [JsonPropertyName("connection")] public string Connection { get; init; } = null!;
    [JsonPropertyName("kind")] public string? Kind { get; init; }
    [JsonPropertyName("host")] public string? Host { get; init; }
    /// <summary>works, away, paused, not_tested, gone</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormConnectionsChoicesForKeys
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("name")] public string? Name { get; init; }
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormConnectionsChoicesFor
{
    [JsonPropertyName("roles")] public IReadOnlyList<string> Roles { get; init; } = null!;
    [JsonPropertyName("keys")] public IReadOnlyList<StartFormConnectionsChoicesForKeys> Keys { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormConnectionsChoices
{
    [JsonPropertyName("key")] public string Key { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
    [JsonPropertyName("isForYou")] public bool IsForYou { get; init; }
    [JsonPropertyName("leadsTo")] public StartFormConnectionsChoicesLeadsTo? LeadsTo { get; init; }
    [JsonPropertyName("for")] public StartFormConnectionsChoicesFor? For { get; init; }
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormConnections
{
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("title")] public string? Title { get; init; }
    [JsonPropertyName("usual")] public string? Usual { get; init; }
    [JsonPropertyName("choices")] public IReadOnlyList<StartFormConnectionsChoices> Choices { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartFormClasses
{
    /// <summary>unofficial, official, official-sensitive, protected, secret, top-secret</summary>
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
}

/// <summary>Of <c>starts.form</c>.</summary>
public sealed record StartForm
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    /// <summary>manual, api, event, app, schedule</summary>
    [JsonPropertyName("kind")] public string Kind { get; init; } = null!;
    [JsonPropertyName("title")] public string? Title { get; init; }
    [JsonPropertyName("package")] public string Package { get; init; } = null!;
    [JsonPropertyName("packageTitle")] public string PackageTitle { get; init; } = null!;
    [JsonPropertyName("workflow")] public string Workflow { get; init; } = null!;
    [JsonPropertyName("workflowTitle")] public string WorkflowTitle { get; init; } = null!;
    [JsonPropertyName("description")] public string? Description { get; init; }
    [JsonPropertyName("input")] public IReadOnlyDictionary<string, JsonElement> Input { get; init; } = null!;
    [JsonPropertyName("stopped")] public StartFormStopped? Stopped { get; init; }
    [JsonPropertyName("needsPerson")] public StartFormNeedsPerson? NeedsPerson { get; init; }
    [JsonPropertyName("isInYourName")] public bool IsInYourName { get; init; }
    [JsonPropertyName("files")] public StartFormFiles? Files { get; init; }
    [JsonPropertyName("examples")] public IReadOnlyList<StartFormExamples> Examples { get; init; } = null!;
    [JsonPropertyName("connections")] public IReadOnlyList<StartFormConnections> Connections { get; init; } = null!;
    [JsonPropertyName("classes")] public IReadOnlyList<StartFormClasses> Classes { get; init; } = null!;
    [JsonPropertyName("realSystems")] public IReadOnlyList<string> RealSystems { get; init; } = null!;
}

/// <summary>Of <c>runs.start</c>.</summary>
public sealed record StartRequestWebhook
{
    [JsonPropertyName("address")] public string Address { get; init; } = null!;
    /// <summary>run.done, run.failed, run.waits, approval.decided</summary>
    [JsonPropertyName("events")] public IReadOnlyList<string>? Events { get; init; }
}

/// <summary>Of <c>runs.start</c>.</summary>
public sealed record StartRequestTryAgain
{
    [JsonPropertyName("times")] public long Times { get; init; }
    [JsonPropertyName("pause")] public string? Pause { get; init; }
    [JsonPropertyName("longer")] public bool? Longer { get; init; }
    [JsonPropertyName("notAfter")] public string? NotAfter { get; init; }
    /// <summary>system_away, time_up, any</summary>
    [JsonPropertyName("errors")] public IReadOnlyList<string>? Errors { get; init; }
    /// <summary>unchanged, from_start, from_failed_step</summary>
    [JsonPropertyName("begins")] public string? Begins { get; init; }
    [JsonPropertyName("tellEach")] public bool? TellEach { get; init; }
}

/// <summary>Of <c>runs.start</c>.</summary>
public sealed record StartRequest
{
    [JsonPropertyName("input")] public IReadOnlyDictionary<string, JsonElement> Input { get; init; } = null!;
    [JsonPropertyName("connections")] public IReadOnlyDictionary<string, string>? Connections { get; init; }
    /// <summary>unofficial, official, official-sensitive, protected, secret, top-secret</summary>
    [JsonPropertyName("class")] public string? Class { get; init; }
    [JsonPropertyName("package")] public string? Package { get; init; }
    [JsonPropertyName("trigger")] public string? Trigger { get; init; }
    [JsonPropertyName("inMyName")] public bool? InMyName { get; init; }
    [JsonPropertyName("trial")] public bool? Trial { get; init; }
    [JsonPropertyName("webhook")] public StartRequestWebhook? Webhook { get; init; }
    [JsonPropertyName("tryAgain")] public StartRequestTryAgain? TryAgain { get; init; }
}

/// <summary>Of <c>runs.start</c>.</summary>
public sealed record StartedWaitsForOwn
{
    /// <summary>tokens, runs</summary>
    [JsonPropertyName("what")] public string What { get; init; } = null!;
    [JsonPropertyName("limit")] public long Limit { get; init; }
    [JsonPropertyName("left")] public long Left { get; init; }
}

/// <summary>Of <c>runs.start</c>.</summary>
public sealed record StartedWaitsFor
{
    /// <summary>unit, area, package, other_packages, agent, person, access_key</summary>
    [JsonPropertyName("for")] public string For { get; init; } = null!;
    [JsonPropertyName("package")] public string? Package { get; init; }
    [JsonPropertyName("agent")] public string? Agent { get; init; }
    [JsonPropertyName("unit")] public string? Unit { get; init; }
    /// <summary>hour, day, week, month, any_60_minutes, any_24_hours, any_7_days</summary>
    [JsonPropertyName("per")] public string Per { get; init; } = null!;
    [JsonPropertyName("until")] public DateTimeOffset Until { get; init; }
    [JsonPropertyName("isHeld")] public bool IsHeld { get; init; }
    [JsonPropertyName("isClosed")] public JsonElement? IsClosed { get; init; }
    [JsonPropertyName("isCall")] public JsonElement? IsCall { get; init; }
    [JsonPropertyName("isSlow")] public JsonElement? IsSlow { get; init; }
    /// <summary>full, grows</summary>
    [JsonPropertyName("share")] public string? Share { get; init; }
    [JsonPropertyName("says")] public string? Says { get; init; }
    [JsonPropertyName("own")] public StartedWaitsForOwn? Own { get; init; }
    [JsonPropertyName("seconds")] public long? Seconds { get; init; }
    [JsonPropertyName("message")] public string Message { get; init; } = null!;
}

/// <summary>Of <c>runs.start</c>.</summary>
public sealed record Started
{
    [JsonPropertyName("runId")] public string RunId { get; init; } = null!;
    [JsonPropertyName("isNew")] public bool IsNew { get; init; }
    [JsonPropertyName("cameAs")] public long? CameAs { get; init; }
    [JsonPropertyName("waitsFor")] public StartedWaitsFor? WaitsFor { get; init; }
    [JsonPropertyName("callsWebhook")] public bool? CallsWebhook { get; init; }
    [JsonPropertyName("isSeen")] public JsonElement? IsSeen { get; init; }
}

/// <summary>Of <c>events.tell</c>.</summary>
public sealed record TellRequest
{
    [JsonPropertyName("event")] public string Event { get; init; } = null!;
    [JsonPropertyName("key")] public string Key { get; init; } = null!;
    [JsonPropertyName("value")] public IReadOnlyDictionary<string, JsonElement>? Value { get; init; }
}

/// <summary>Of <c>events.tell</c>.</summary>
public sealed record Told
{
    [JsonPropertyName("heard")] public decimal Heard { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoMadeByDrawn
{
    [JsonPropertyName("model")] public string Model { get; init; } = null!;
    [JsonPropertyName("width")] public long Width { get; init; }
    [JsonPropertyName("height")] public long Height { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoMadeBy
{
    [JsonPropertyName("agent")] public string? Agent { get; init; }
    [JsonPropertyName("step")] public string Step { get; init; } = null!;
    [JsonPropertyName("template")] public string? Template { get; init; }
    [JsonPropertyName("drawn")] public FileInfoMadeByDrawn? Drawn { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoProblem
{
    [JsonPropertyName("code")] public string Code { get; init; } = null!;
    [JsonPropertyName("message")] public string Message { get; init; } = null!;
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoLock
{
    /// <summary>closed, partly, open</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
    /// <summary>own, typed, read</summary>
    [JsonPropertyName("how")] public string? How { get; init; }
    [JsonPropertyName("openedAt")] public DateTimeOffset? OpenedAt { get; init; }
    [JsonPropertyName("mayOpen")] public bool MayOpen { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoLinked
{
    [JsonPropertyName("place")] public string Place { get; init; } = null!;
    [JsonPropertyName("path")] public string Path { get; init; } = null!;
    [JsonPropertyName("stays")] public bool Stays { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoWrittenHolds
{
    /// <summary>pages, sheets, rows, slides, script_out, frame_out, form_out, style_out, picture_out, address_out, link_out, other_out</summary>
    [JsonPropertyName("what")] public string What { get; init; } = null!;
    [JsonPropertyName("count")] public long Count { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoWritten
{
    [JsonPropertyName("version")] public long Version { get; init; }
    [JsonPropertyName("newer")] public string? Newer { get; init; }
    [JsonPropertyName("madeFrom")] public string? MadeFrom { get; init; }
    [JsonPropertyName("holds")] public IReadOnlyList<FileInfoWrittenHolds>? Holds { get; init; }
    [JsonPropertyName("standsIn")] public bool StandsIn { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoReadHolds
{
    [JsonPropertyName("what")] public string What { get; init; } = null!;
    [JsonPropertyName("count")] public long Count { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoReadNoticed
{
    [JsonPropertyName("code")] public string Code { get; init; } = null!;
    [JsonPropertyName("count")] public long Count { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoRead
{
    [JsonPropertyName("why")] public string? Why { get; init; }
    [JsonPropertyName("holds")] public IReadOnlyList<FileInfoReadHolds> Holds { get; init; } = null!;
    [JsonPropertyName("noticed")] public IReadOnlyList<FileInfoReadNoticed> Noticed { get; init; } = null!;
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoRecognised
{
    [JsonPropertyName("pages")] public long Pages { get; init; }
    [JsonPropertyName("words")] public long Words { get; init; }
    [JsonPropertyName("unsure")] public long Unsure { get; init; }
    [JsonPropertyName("unread")] public long Unread { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoPapersLeft
{
    [JsonPropertyName("from")] public long From { get; init; }
    [JsonPropertyName("to")] public long To { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoBaseDocument
{
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
    [JsonPropertyName("version")] public long Version { get; init; }
    [JsonPropertyName("isNow")] public bool IsNow { get; init; }
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfoBase
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
    [JsonPropertyName("document")] public FileInfoBaseDocument Document { get; init; } = null!;
}

/// <summary>Of <c>files.get</c>.</summary>
public sealed record FileInfo
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("type")] public string Type { get; init; } = null!;
    [JsonPropertyName("size")] public long Size { get; init; }
    [JsonPropertyName("givenBy")] public string? GivenBy { get; init; }
    [JsonPropertyName("madeBy")] public FileInfoMadeBy? MadeBy { get; init; }
    [JsonPropertyName("addedAt")] public DateTimeOffset AddedAt { get; init; }
    [JsonPropertyName("question")] public string? Question { get; init; }
    /// <summary>coming, waiting, ready, refused</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
    [JsonPropertyName("received")] public long Received { get; init; }
    [JsonPropertyName("digest")] public string? Digest { get; init; }
    [JsonPropertyName("problem")] public FileInfoProblem? Problem { get; init; }
    [JsonPropertyName("hasPassword")] public bool HasPassword { get; init; }
    [JsonPropertyName("lock")] public FileInfoLock? Lock { get; init; }
    [JsonPropertyName("lookedBy")] public string? LookedBy { get; init; }
    [JsonPropertyName("until")] public DateTimeOffset? Until { get; init; }
    [JsonPropertyName("linked")] public FileInfoLinked? Linked { get; init; }
    [JsonPropertyName("run")] public string? Run { get; init; }
    [JsonPropertyName("written")] public FileInfoWritten? Written { get; init; }
    [JsonPropertyName("isShut")] public bool IsShut { get; init; }
    [JsonPropertyName("read")] public FileInfoRead? Read { get; init; }
    [JsonPropertyName("recognised")] public FileInfoRecognised? Recognised { get; init; }
    [JsonPropertyName("hasPictures")] public bool HasPictures { get; init; }
    [JsonPropertyName("papersLeft")] public IReadOnlyList<FileInfoPapersLeft>? PapersLeft { get; init; }
    [JsonPropertyName("base")] public FileInfoBase? Base { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileMadeByDrawn
{
    [JsonPropertyName("model")] public string Model { get; init; } = null!;
    [JsonPropertyName("width")] public long Width { get; init; }
    [JsonPropertyName("height")] public long Height { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileMadeBy
{
    [JsonPropertyName("agent")] public string? Agent { get; init; }
    [JsonPropertyName("step")] public string Step { get; init; } = null!;
    [JsonPropertyName("template")] public string? Template { get; init; }
    [JsonPropertyName("drawn")] public RunFileMadeByDrawn? Drawn { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileProblem
{
    [JsonPropertyName("code")] public string Code { get; init; } = null!;
    [JsonPropertyName("message")] public string Message { get; init; } = null!;
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileLock
{
    /// <summary>closed, partly, open</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
    /// <summary>own, typed, read</summary>
    [JsonPropertyName("how")] public string? How { get; init; }
    [JsonPropertyName("openedAt")] public DateTimeOffset? OpenedAt { get; init; }
    [JsonPropertyName("mayOpen")] public bool MayOpen { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileLinked
{
    [JsonPropertyName("place")] public string Place { get; init; } = null!;
    [JsonPropertyName("path")] public string Path { get; init; } = null!;
    [JsonPropertyName("stays")] public bool Stays { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileWrittenHolds
{
    /// <summary>pages, sheets, rows, slides, script_out, frame_out, form_out, style_out, picture_out, address_out, link_out, other_out</summary>
    [JsonPropertyName("what")] public string What { get; init; } = null!;
    [JsonPropertyName("count")] public long Count { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileWritten
{
    [JsonPropertyName("version")] public long Version { get; init; }
    [JsonPropertyName("newer")] public string? Newer { get; init; }
    [JsonPropertyName("madeFrom")] public string? MadeFrom { get; init; }
    [JsonPropertyName("holds")] public IReadOnlyList<RunFileWrittenHolds>? Holds { get; init; }
    [JsonPropertyName("standsIn")] public bool StandsIn { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileReadHolds
{
    [JsonPropertyName("what")] public string What { get; init; } = null!;
    [JsonPropertyName("count")] public long Count { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileReadNoticed
{
    [JsonPropertyName("code")] public string Code { get; init; } = null!;
    [JsonPropertyName("count")] public long Count { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileRead
{
    [JsonPropertyName("why")] public string? Why { get; init; }
    [JsonPropertyName("holds")] public IReadOnlyList<RunFileReadHolds> Holds { get; init; } = null!;
    [JsonPropertyName("noticed")] public IReadOnlyList<RunFileReadNoticed> Noticed { get; init; } = null!;
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFileRecognised
{
    [JsonPropertyName("pages")] public long Pages { get; init; }
    [JsonPropertyName("words")] public long Words { get; init; }
    [JsonPropertyName("unsure")] public long Unsure { get; init; }
    [JsonPropertyName("unread")] public long Unread { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFilePapersLeft
{
    [JsonPropertyName("from")] public long From { get; init; }
    [JsonPropertyName("to")] public long To { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFile
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("type")] public string Type { get; init; } = null!;
    [JsonPropertyName("size")] public long Size { get; init; }
    [JsonPropertyName("givenBy")] public string? GivenBy { get; init; }
    [JsonPropertyName("madeBy")] public RunFileMadeBy? MadeBy { get; init; }
    [JsonPropertyName("addedAt")] public DateTimeOffset AddedAt { get; init; }
    [JsonPropertyName("question")] public string? Question { get; init; }
    /// <summary>coming, waiting, ready, refused</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
    [JsonPropertyName("received")] public long Received { get; init; }
    [JsonPropertyName("digest")] public string? Digest { get; init; }
    [JsonPropertyName("problem")] public RunFileProblem? Problem { get; init; }
    [JsonPropertyName("hasPassword")] public bool HasPassword { get; init; }
    [JsonPropertyName("lock")] public RunFileLock? Lock { get; init; }
    [JsonPropertyName("lookedBy")] public string? LookedBy { get; init; }
    [JsonPropertyName("until")] public DateTimeOffset? Until { get; init; }
    [JsonPropertyName("linked")] public RunFileLinked? Linked { get; init; }
    [JsonPropertyName("run")] public string? Run { get; init; }
    [JsonPropertyName("written")] public RunFileWritten? Written { get; init; }
    [JsonPropertyName("isShut")] public bool IsShut { get; init; }
    [JsonPropertyName("read")] public RunFileRead? Read { get; init; }
    [JsonPropertyName("recognised")] public RunFileRecognised? Recognised { get; init; }
    [JsonPropertyName("hasPictures")] public bool HasPictures { get; init; }
    [JsonPropertyName("papersLeft")] public IReadOnlyList<RunFilePapersLeft>? PapersLeft { get; init; }
}

/// <summary>Of <c>runs.files</c>.</summary>
public sealed record RunFiles
{
    [JsonPropertyName("files")] public IReadOnlyList<RunFile> Files { get; init; } = null!;
    [JsonPropertyName("hidden")] public long Hidden { get; init; }
}

/// <summary>Of <c>runs.list</c>.</summary>
public sealed record RunRowStartedBy
{
    /// <summary>person, api, schedule, event, workflow</summary>
    [JsonPropertyName("kind")] public string Kind { get; init; } = null!;
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("name")] public string? Name { get; init; }
}

/// <summary>Of <c>runs.list</c>.</summary>
public sealed record RunRowWaitsForPages
{
    [JsonPropertyName("read")] public long Read { get; init; }
    [JsonPropertyName("of")] public long Of { get; init; }
}

/// <summary>Of <c>runs.list</c>.</summary>
public sealed record RunRowWaitsFor
{
    /// <summary>approval, question, event, time, worker, agent, connection, file, stop, model</summary>
    [JsonPropertyName("about")] public string About { get; init; } = null!;
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("role")] public string? Role { get; init; }
    [JsonPropertyName("people")] public IReadOnlyList<string> People { get; init; } = null!;
    [JsonPropertyName("name")] public string? Name { get; init; }
    [JsonPropertyName("key")] public string? Key { get; init; }
    [JsonPropertyName("since")] public DateTimeOffset Since { get; init; }
    [JsonPropertyName("until")] public DateTimeOffset? Until { get; init; }
    [JsonPropertyName("pages")] public RunRowWaitsForPages? Pages { get; init; }
}

/// <summary>Of <c>runs.list</c>.</summary>
public sealed record RunRowDoor
{
    [JsonPropertyName("agent")] public string Agent { get; init; } = null!;
    [JsonPropertyName("namedCase")] public bool NamedCase { get; init; }
}

/// <summary>Of <c>runs.list</c>.</summary>
public sealed record RunRowConnections
{
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("nameTitle")] public string? NameTitle { get; init; }
    [JsonPropertyName("key")] public string Key { get; init; } = null!;
    [JsonPropertyName("title")] public string? Title { get; init; }
}

/// <summary>Of <c>runs.list</c>.</summary>
public sealed record RunRowFactsTools
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("title")] public string? Title { get; init; }
    [JsonPropertyName("times")] public long Times { get; init; }
    [JsonPropertyName("errors")] public long Errors { get; init; }
    [JsonPropertyName("tookMs")] public long TookMs { get; init; }
}

/// <summary>Of <c>runs.list</c>.</summary>
public sealed record RunRowFacts
{
    [JsonPropertyName("version")] public string Version { get; init; } = null!;
    [JsonPropertyName("tookMs")] public long? TookMs { get; init; }
    [JsonPropertyName("isWorking")] public bool IsWorking { get; init; }
    [JsonPropertyName("tools")] public IReadOnlyList<RunRowFactsTools> Tools { get; init; } = null!;
    [JsonPropertyName("tags")] public IReadOnlyList<string> Tags { get; init; } = null!;
}

/// <summary>Of <c>runs.list</c>.</summary>
public sealed record RunRow
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("caseKey")] public string CaseKey { get; init; } = null!;
    [JsonPropertyName("subject")] public string? Subject { get; init; }
    [JsonPropertyName("package")] public string Package { get; init; } = null!;
    [JsonPropertyName("workflow")] public string Workflow { get; init; } = null!;
    /// <summary>queued, running, waiting, paused, done, failed, canceled, overdue</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
    [JsonPropertyName("startedBy")] public RunRowStartedBy StartedBy { get; init; } = null!;
    [JsonPropertyName("isTest")] public bool IsTest { get; init; }
    [JsonPropertyName("createdAt")] public DateTimeOffset CreatedAt { get; init; }
    [JsonPropertyName("endedAt")] public DateTimeOffset? EndedAt { get; init; }
    [JsonPropertyName("deadlineAt")] public DateTimeOffset? DeadlineAt { get; init; }
    [JsonPropertyName("costUsd")] public string CostUsd { get; init; } = null!;
    [JsonPropertyName("waitsFor")] public IReadOnlyList<RunRowWaitsFor> WaitsFor { get; init; } = null!;
    [JsonPropertyName("door")] public RunRowDoor? Door { get; init; }
    [JsonPropertyName("cameBack")] public long? CameBack { get; init; }
    [JsonPropertyName("connections")] public IReadOnlyList<RunRowConnections>? Connections { get; init; }
    [JsonPropertyName("workflowTitle")] public string? WorkflowTitle { get; init; }
    [JsonPropertyName("facts")] public RunRowFacts? Facts { get; init; }
}

/// <summary>Of <c>runs.list</c>.</summary>
public sealed record RunPage
{
    [JsonPropertyName("runs")] public IReadOnlyList<RunRow> Runs { get; init; } = null!;
    [JsonPropertyName("next")] public string? Next { get; init; }
    [JsonPropertyName("timeZone")] public string? TimeZone { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoStartedBy
{
    /// <summary>person, api, schedule, event, workflow</summary>
    [JsonPropertyName("kind")] public string Kind { get; init; } = null!;
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("name")] public string? Name { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoWaitsForPages
{
    [JsonPropertyName("read")] public long Read { get; init; }
    [JsonPropertyName("of")] public long Of { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoWaitsFor
{
    /// <summary>approval, question, event, time, worker, agent, connection, file, stop, model</summary>
    [JsonPropertyName("about")] public string About { get; init; } = null!;
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("role")] public string? Role { get; init; }
    [JsonPropertyName("people")] public IReadOnlyList<string> People { get; init; } = null!;
    [JsonPropertyName("name")] public string? Name { get; init; }
    [JsonPropertyName("key")] public string? Key { get; init; }
    [JsonPropertyName("since")] public DateTimeOffset Since { get; init; }
    [JsonPropertyName("until")] public DateTimeOffset? Until { get; init; }
    [JsonPropertyName("pages")] public RunInfoWaitsForPages? Pages { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoDoor
{
    [JsonPropertyName("agent")] public string Agent { get; init; } = null!;
    [JsonPropertyName("namedCase")] public bool NamedCase { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoConnections
{
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("nameTitle")] public string? NameTitle { get; init; }
    [JsonPropertyName("key")] public string Key { get; init; } = null!;
    [JsonPropertyName("title")] public string? Title { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoRelease
{
    [JsonPropertyName("version")] public string Version { get; init; } = null!;
    [JsonPropertyName("digest")] public string Digest { get; init; } = null!;
    /// <summary>installed, retired, revoked</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoChildren
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("package")] public string Package { get; init; } = null!;
    [JsonPropertyName("workflow")] public string Workflow { get; init; } = null!;
    [JsonPropertyName("subject")] public string? Subject { get; init; }
    /// <summary>queued, running, waiting, paused, done, failed, canceled, overdue</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
    [JsonPropertyName("step")] public string? Step { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoOthersUses
{
    [JsonPropertyName("package")] public string Package { get; init; } = null!;
    [JsonPropertyName("range")] public string Range { get; init; } = null!;
    [JsonPropertyName("version")] public string? Version { get; init; }
    [JsonPropertyName("problem")] public string? Problem { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoOthersCalledBy
{
    [JsonPropertyName("package")] public string Package { get; init; } = null!;
    [JsonPropertyName("version")] public string Version { get; init; } = null!;
    [JsonPropertyName("agent")] public string? Agent { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoOthers
{
    [JsonPropertyName("uses")] public IReadOnlyList<RunInfoOthersUses> Uses { get; init; } = null!;
    [JsonPropertyName("calledBy")] public RunInfoOthersCalledBy? CalledBy { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoError
{
    [JsonPropertyName("code")] public string Code { get; init; } = null!;
    [JsonPropertyName("step")] public string? Step { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoGoesOnFromAfter
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("workflow")] public string Workflow { get; init; } = null!;
    /// <summary>queued, running, waiting, paused, done, failed, canceled, overdue</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoGoesOnFrom
{
    [JsonPropertyName("step")] public string Step { get; init; } = null!;
    [JsonPropertyName("after")] public RunInfoGoesOnFromAfter? After { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoRepeats
{
    [JsonPropertyName("run")] public string Run { get; init; } = null!;
    [JsonPropertyName("from")] public IReadOnlyList<string>? From { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoRepeatedBy
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    /// <summary>queued, running, waiting, paused, done, failed, canceled, overdue</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
    [JsonPropertyName("createdAt")] public DateTimeOffset CreatedAt { get; init; }
    [JsonPropertyName("by")] public string? By { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoThroughKey
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("name")] public string? Name { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoCameAgain
{
    [JsonPropertyName("came")] public long Came { get; init; }
    [JsonPropertyName("read")] public long Read { get; init; }
    [JsonPropertyName("run")] public string Run { get; init; } = null!;
    [JsonPropertyName("toRead")] public long ToRead { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoLetterBefore
{
    [JsonPropertyName("at")] public DateTimeOffset At { get; init; }
    [JsonPropertyName("run")] public string? Run { get; init; }
    /// <summary>queued, running, waiting, paused, done, failed, canceled, overdue</summary>
    [JsonPropertyName("state")] public string? State { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoNamesStepsPlanMoney
{
    [JsonPropertyName("amount")] public string Amount { get; init; } = null!;
    [JsonPropertyName("currency")] public string Currency { get; init; } = null!;
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoNamesStepsPlan
{
    [JsonPropertyName("goal")] public string Goal { get; init; } = null!;
    [JsonPropertyName("max")] public long Max { get; init; }
    [JsonPropertyName("atOnce")] public long AtOnce { get; init; }
    [JsonPropertyName("rounds")] public long Rounds { get; init; }
    [JsonPropertyName("money")] public RunInfoNamesStepsPlanMoney Money { get; init; } = null!;
    [JsonPropertyName("tokens")] public long? Tokens { get; init; }
    [JsonPropertyName("timeoutMs")] public long? TimeoutMs { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoNamesSteps
{
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
    [JsonPropertyName("kind")] public string Kind { get; init; } = null!;
    [JsonPropertyName("parent")] public string? Parent { get; init; }
    [JsonPropertyName("branch")] public string? Branch { get; init; }
    [JsonPropertyName("classes")] public IReadOnlyDictionary<string, string>? Classes { get; init; }
    [JsonPropertyName("plan")] public RunInfoNamesStepsPlan? Plan { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoNamesRulesVariantsBy
{
    [JsonPropertyName("field")] public string Field { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoNamesRulesVariantsOf
{
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
    [JsonPropertyName("note")] public string? Note { get; init; }
    [JsonPropertyName("notes")] public IReadOnlyDictionary<string, string> Notes { get; init; } = null!;
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoNamesRulesVariants
{
    [JsonPropertyName("by")] public RunInfoNamesRulesVariantsBy By { get; init; } = null!;
    [JsonPropertyName("of")] public IReadOnlyDictionary<string, RunInfoNamesRulesVariantsOf> Of { get; init; } = null!;
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoNamesRules
{
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
    [JsonPropertyName("notes")] public IReadOnlyDictionary<string, string> Notes { get; init; } = null!;
    [JsonPropertyName("variants")] public RunInfoNamesRulesVariants? Variants { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoNamesOthers
{
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
    [JsonPropertyName("workflows")] public IReadOnlyDictionary<string, string> Workflows { get; init; } = null!;
    [JsonPropertyName("agents")] public IReadOnlyDictionary<string, string> Agents { get; init; } = null!;
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoNames
{
    [JsonPropertyName("workflows")] public IReadOnlyDictionary<string, string> Workflows { get; init; } = null!;
    [JsonPropertyName("steps")] public IReadOnlyDictionary<string, RunInfoNamesSteps> Steps { get; init; } = null!;
    [JsonPropertyName("tools")] public IReadOnlyDictionary<string, string> Tools { get; init; } = null!;
    [JsonPropertyName("undo")] public IReadOnlyList<string> Undo { get; init; } = null!;
    [JsonPropertyName("rules")] public IReadOnlyDictionary<string, RunInfoNamesRules> Rules { get; init; } = null!;
    [JsonPropertyName("agents")] public IReadOnlyDictionary<string, string> Agents { get; init; } = null!;
    [JsonPropertyName("connections")] public IReadOnlyDictionary<string, string>? Connections { get; init; }
    [JsonPropertyName("others")] public IReadOnlyDictionary<string, RunInfoNamesOthers>? Others { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoKnowledgeDocuments
{
    [JsonPropertyName("name")] public string Name { get; init; } = null!;
    [JsonPropertyName("title")] public string? Title { get; init; }
    /// <summary>put, remove</summary>
    [JsonPropertyName("what")] public string What { get; init; } = null!;
    [JsonPropertyName("wasThere")] public bool WasThere { get; init; }
    [JsonPropertyName("why")] public string? Why { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoKnowledge
{
    [JsonPropertyName("step")] public string Step { get; init; } = null!;
    [JsonPropertyName("at")] public DateTimeOffset At { get; init; }
    [JsonPropertyName("base")] public string Base { get; init; } = null!;
    [JsonPropertyName("baseTitle")] public string? BaseTitle { get; init; }
    /// <summary>reads, waits, answers, refused, unreadable, replaced, gone</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
    [JsonPropertyName("version")] public long? Version { get; init; }
    [JsonPropertyName("count")] public long Count { get; init; }
    [JsonPropertyName("documents")] public IReadOnlyList<RunInfoKnowledgeDocuments> Documents { get; init; } = null!;
    [JsonPropertyName("mayOpen")] public bool MayOpen { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoFactsTools
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("title")] public string? Title { get; init; }
    [JsonPropertyName("times")] public long Times { get; init; }
    [JsonPropertyName("errors")] public long Errors { get; init; }
    [JsonPropertyName("tookMs")] public long TookMs { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoFacts
{
    [JsonPropertyName("version")] public string Version { get; init; } = null!;
    [JsonPropertyName("tookMs")] public long? TookMs { get; init; }
    [JsonPropertyName("isWorking")] public bool IsWorking { get; init; }
    [JsonPropertyName("tools")] public IReadOnlyList<RunInfoFactsTools> Tools { get; init; } = null!;
    [JsonPropertyName("tags")] public IReadOnlyList<string> Tags { get; init; } = null!;
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoBudgetOwn
{
    /// <summary>tokens, runs</summary>
    [JsonPropertyName("what")] public string What { get; init; } = null!;
    [JsonPropertyName("limit")] public long Limit { get; init; }
    [JsonPropertyName("left")] public long Left { get; init; }
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfoBudget
{
    /// <summary>unit, area, package, other_packages, agent, person, access_key</summary>
    [JsonPropertyName("for")] public string For { get; init; } = null!;
    [JsonPropertyName("package")] public string? Package { get; init; }
    [JsonPropertyName("agent")] public string? Agent { get; init; }
    [JsonPropertyName("unit")] public string? Unit { get; init; }
    /// <summary>hour, day, week, month, any_60_minutes, any_24_hours, any_7_days</summary>
    [JsonPropertyName("per")] public string Per { get; init; } = null!;
    [JsonPropertyName("until")] public DateTimeOffset Until { get; init; }
    [JsonPropertyName("isHeld")] public bool IsHeld { get; init; }
    [JsonPropertyName("isClosed")] public JsonElement? IsClosed { get; init; }
    [JsonPropertyName("isCall")] public JsonElement? IsCall { get; init; }
    [JsonPropertyName("isSlow")] public JsonElement? IsSlow { get; init; }
    /// <summary>full, grows</summary>
    [JsonPropertyName("share")] public string? Share { get; init; }
    [JsonPropertyName("says")] public string? Says { get; init; }
    [JsonPropertyName("own")] public RunInfoBudgetOwn? Own { get; init; }
    [JsonPropertyName("seconds")] public long? Seconds { get; init; }
    [JsonPropertyName("message")] public string Message { get; init; } = null!;
}

/// <summary>Of <c>runs.get</c>.</summary>
public sealed record RunInfo
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("caseKey")] public string CaseKey { get; init; } = null!;
    [JsonPropertyName("subject")] public string? Subject { get; init; }
    [JsonPropertyName("package")] public string Package { get; init; } = null!;
    [JsonPropertyName("workflow")] public string Workflow { get; init; } = null!;
    /// <summary>queued, running, waiting, paused, done, failed, canceled, overdue</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
    [JsonPropertyName("startedBy")] public RunInfoStartedBy StartedBy { get; init; } = null!;
    [JsonPropertyName("isTest")] public bool IsTest { get; init; }
    [JsonPropertyName("createdAt")] public DateTimeOffset CreatedAt { get; init; }
    [JsonPropertyName("endedAt")] public DateTimeOffset? EndedAt { get; init; }
    [JsonPropertyName("deadlineAt")] public DateTimeOffset? DeadlineAt { get; init; }
    [JsonPropertyName("costUsd")] public string CostUsd { get; init; } = null!;
    [JsonPropertyName("waitsFor")] public IReadOnlyList<RunInfoWaitsFor> WaitsFor { get; init; } = null!;
    [JsonPropertyName("door")] public RunInfoDoor? Door { get; init; }
    [JsonPropertyName("cameBack")] public long? CameBack { get; init; }
    [JsonPropertyName("connections")] public IReadOnlyList<RunInfoConnections>? Connections { get; init; }
    [JsonPropertyName("release")] public RunInfoRelease Release { get; init; } = null!;
    [JsonPropertyName("parentRunId")] public string? ParentRunId { get; init; }
    [JsonPropertyName("children")] public IReadOnlyList<RunInfoChildren> Children { get; init; } = null!;
    [JsonPropertyName("moreChildren")] public long? MoreChildren { get; init; }
    [JsonPropertyName("others")] public RunInfoOthers? Others { get; init; }
    [JsonPropertyName("error")] public RunInfoError? Error { get; init; }
    [JsonPropertyName("goesOnFrom")] public RunInfoGoesOnFrom? GoesOnFrom { get; init; }
    [JsonPropertyName("repeats")] public RunInfoRepeats? Repeats { get; init; }
    [JsonPropertyName("repeatedBy")] public IReadOnlyList<RunInfoRepeatedBy> RepeatedBy { get; init; } = null!;
    [JsonPropertyName("hasTries")] public bool? HasTries { get; init; }
    [JsonPropertyName("throughKey")] public RunInfoThroughKey? ThroughKey { get; init; }
    [JsonPropertyName("cameAgain")] public RunInfoCameAgain? CameAgain { get; init; }
    [JsonPropertyName("letterBefore")] public RunInfoLetterBefore? LetterBefore { get; init; }
    [JsonPropertyName("isSettled")] public bool IsSettled { get; init; }
    [JsonPropertyName("events")] public long Events { get; init; }
    [JsonPropertyName("lastEventAt")] public DateTimeOffset? LastEventAt { get; init; }
    /// <summary>shown, own, own_conversation, hidden, conversation, deleted</summary>
    [JsonPropertyName("values")] public string Values { get; init; } = null!;
    [JsonPropertyName("conversation")] public string? Conversation { get; init; }
    [JsonPropertyName("recordDeleted")] public bool RecordDeleted { get; init; }
    [JsonPropertyName("hasDecisionRecord")] public bool HasDecisionRecord { get; init; }
    [JsonPropertyName("names")] public RunInfoNames Names { get; init; } = null!;
    [JsonPropertyName("searches")] public IReadOnlyDictionary<string, string>? Searches { get; init; }
    [JsonPropertyName("bases")] public IReadOnlyDictionary<string, string>? Bases { get; init; }
    [JsonPropertyName("knowledge")] public IReadOnlyList<RunInfoKnowledge>? Knowledge { get; init; }
    [JsonPropertyName("facts")] public RunInfoFacts? Facts { get; init; }
    [JsonPropertyName("budget")] public RunInfoBudget? Budget { get; init; }
    [JsonPropertyName("heldAt")] public string? HeldAt { get; init; }
}

/// <summary>Of <c>webhooks.list</c>.</summary>
public sealed record WebhookInfoSecret
{
    /// <summary>stored, vault, aws, azure</summary>
    [JsonPropertyName("source")] public string Source { get; init; } = null!;
    [JsonPropertyName("reference")] public string? Reference { get; init; }
    [JsonPropertyName("since")] public DateTimeOffset Since { get; init; }
    [JsonPropertyName("oldUntil")] public DateTimeOffset? OldUntil { get; init; }
}

/// <summary>Of <c>webhooks.list</c>.</summary>
public sealed record WebhookInfoOff
{
    [JsonPropertyName("since")] public DateTimeOffset Since { get; init; }
    /// <summary>person, gone, failed</summary>
    [JsonPropertyName("why")] public string Why { get; init; } = null!;
}

/// <summary>Of <c>webhooks.list</c>.</summary>
public sealed record WebhookInfoLast
{
    [JsonPropertyName("at")] public DateTimeOffset At { get; init; }
    [JsonPropertyName("status")] public long? Status { get; init; }
    [JsonPropertyName("code")] public string? Code { get; init; }
    [JsonPropertyName("tookMs")] public long? TookMs { get; init; }
    [JsonPropertyName("again")] public DateTimeOffset? Again { get; init; }
}

/// <summary>Of <c>webhooks.list</c>.</summary>
public sealed record WebhookInfo
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    /// <summary>address, host</summary>
    [JsonPropertyName("kind")] public string Kind { get; init; } = null!;
    [JsonPropertyName("address")] public string Address { get; init; } = null!;
    [JsonPropertyName("events")] public IReadOnlyList<string> Events { get; init; } = null!;
    [JsonPropertyName("workflows")] public IReadOnlyList<string>? Workflows { get; init; }
    [JsonPropertyName("withOutput")] public bool WithOutput { get; init; }
    [JsonPropertyName("version")] public long Version { get; init; }
    [JsonPropertyName("addedAt")] public DateTimeOffset AddedAt { get; init; }
    [JsonPropertyName("addedBy")] public string AddedBy { get; init; } = null!;
    [JsonPropertyName("secret")] public WebhookInfoSecret Secret { get; init; } = null!;
    [JsonPropertyName("off")] public WebhookInfoOff? Off { get; init; }
    [JsonPropertyName("waiting")] public long Waiting { get; init; }
    [JsonPropertyName("last")] public WebhookInfoLast? Last { get; init; }
}

/// <summary>Of <c>webhooks.list</c>.</summary>
public sealed record WebhooksWorkflows
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("title")] public string Title { get; init; } = null!;
}

/// <summary>Of <c>webhooks.list</c>.</summary>
public sealed record Webhooks
{
    [JsonPropertyName("webhooks")] public IReadOnlyList<WebhookInfo> WebhooksValue { get; init; } = null!;
    [JsonPropertyName("workflows")] public IReadOnlyList<WebhooksWorkflows> Workflows { get; init; } = null!;
    /// <summary>vault, aws, azure</summary>
    [JsonPropertyName("services")] public IReadOnlyList<string> Services { get; init; } = null!;
}

/// <summary>Of <c>webhook_calls.list</c>.</summary>
public sealed record WebhookCall
{
    [JsonPropertyName("id")] public string Id { get; init; } = null!;
    [JsonPropertyName("webhook")] public string Webhook { get; init; } = null!;
    [JsonPropertyName("address")] public string Address { get; init; } = null!;
    [JsonPropertyName("event")] public string Event { get; init; } = null!;
    [JsonPropertyName("run")] public string? Run { get; init; }
    [JsonPropertyName("number")] public long? Number { get; init; }
    /// <summary>waits, sent, given_up, not_needed</summary>
    [JsonPropertyName("state")] public string State { get; init; } = null!;
    [JsonPropertyName("at")] public DateTimeOffset At { get; init; }
    [JsonPropertyName("tries")] public long Tries { get; init; }
    [JsonPropertyName("triedAt")] public DateTimeOffset? TriedAt { get; init; }
    [JsonPropertyName("again")] public DateTimeOffset? Again { get; init; }
    [JsonPropertyName("status")] public long? Status { get; init; }
    [JsonPropertyName("code")] public string? Code { get; init; }
    [JsonPropertyName("tookMs")] public long? TookMs { get; init; }
    [JsonPropertyName("canSendAgain")] public bool CanSendAgain { get; init; }
}

/// <summary>Of <c>webhook_calls.list</c>.</summary>
public sealed record WebhookCalls
{
    [JsonPropertyName("calls")] public IReadOnlyList<WebhookCall> Calls { get; init; } = null!;
    [JsonPropertyName("next")] public string? Next { get; init; }
}
