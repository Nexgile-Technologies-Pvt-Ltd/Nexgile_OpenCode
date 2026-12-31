/** The columns of the incidents in exports (AUT-6), held equal to docs/privacy/data-inventory.md by privacy/__tests__/export.test.ts. */
export const INCIDENT_ORG_COLUMNS = {
  incident_agents: [
    'org_id', 'id', 'name', 'is_on', 'on_since', 'project_ids', 'tools', 'severities', 'services', 'environments', 'workspace_id', 'repository_ids', 'sources', 'read_commands', 'secrets', 'note', 'tell', 'tell_host', 'room_id', 'may_repair',
    'budget_usd', 'per_day', 'time_zone', 'acts_for', 'problem', 'problem_at', 'version', 'created_by', 'created_at', 'changed_at',
  ],
  incidents: [
    'org_id', 'id', 'number', 'agent_id', 'project_id', 'title', 'service', 'environment', 'severity', 'tool', 'is_storm', 'repository_ids', 'state', 'why', 'began_at', 'first_alarm_at', 'last_alarm_at', 'over_at', 'round', 'begun_at', 'thread_id',
    'report', 'report_at', 'reports', 'says', 'said_at', 'repair_state', 'repair_why', 'repair_round', 'repair_thread_id', 'repair_by', 'repair_number', 'repair_url', 'draft', 'draft_version', 'draft_at', 'draft_by', 'version', 'created_at', 'changed_at',
  ],
  incident_alarms: ['org_id', 'incident_id', 'item_id', 'added_at', 'seen_times', 'seen_state', 'seen_began_at', 'is_current'],
  incident_events: ['org_id', 'id', 'incident_id', 'at', 'kind', 'data', 'by_user'],
  incident_messages: ['org_id', 'id', 'incident_id', 'kind', 'n', 'place', 'content', 'state', 'problem', 'tries', 'wanted_at', 'sent_at'],
} as const
export const INCIDENT_PERSONAL_COLUMNS = {
  incident_events: ['org_id', 'id', 'incident_id', 'at', 'kind'],
} as const
