/**
 * The status page's components (OPS-04 step 9; OPS-10's launch gate lists the same names, STATUS_COMPONENTS in
 * scripts/launch/gate.ts, and a test keeps them equal) and the alerts that turn each one "degraded" by themselves
 * (updater.js). Plain JavaScript, so the updater's k6 bundle and the Bun tests read the same file.
 *
 * An alert counts when its name matches and every label given here matches too. Only alerts customers feel now are
 * named: the synthetic checks' (D10: "components turn degraded from the synthetic checks' alerts") and the fast SLO
 * burns and service-wide alerts of the same service, never an alert about one organisation or one workspace. "Now":
 * each one's shortest window and its `for` are at most 15 minutes (a test holds this), so a component turns degraded
 * within about 15 minutes of an outage and back within about 15 minutes of its end. A slow burn (30 minutes and 6
 * hours) would hold the page degraded for half an hour after a fix, or turn it degraded after a short outage had
 * ended, so those stay alerts for the on-call person only. A component with no alert (Git integration: clone failures
 * are measured over 30 minutes) is set by people alone. A person sets partial or major outage, or maintenance, by
 * hand; the updater never touches those.
 */

/** @typedef {{ alertname: string, labels?: Record<string, string> }} AlertRule */
/** @typedef {{ name: string, description: string, alerts: AlertRule[] }} StatusComponent */

/** @type {StatusComponent[]} */
export const COMPONENTS = [
  {
    name: 'Web app',
    description: 'Opening Nexgile Cloud and Nexgile Specs in the browser.',
    alerts: [
      { alertname: 'SyntheticCheckFailing', labels: { job: 'nexgile-web' } },
      { alertname: 'WebAppAvailabilityBudgetBurnFast' },
    ],
  },
  {
    name: 'Sign-in',
    description: 'Signing in, with email and password or with single sign-on.',
    alerts: [{ alertname: 'SignInFailuresHigh' }],
  },
  {
    name: 'API',
    description: 'Everything the app and other tools ask of Nexgile Cloud.',
    alerts: [
      { alertname: 'SyntheticCheckFailing', labels: { job: 'nexgile-api' } },
      { alertname: 'ApiAvailabilityBudgetBurnFast' },
      { alertname: 'ApiLatencyP95' },
    ],
  },
  {
    name: 'Agent tasks',
    description: 'Opening workspaces, starting tasks and the agents working in them.',
    alerts: [
      { alertname: 'SyntheticCheckFailing', labels: { job: 'nexgile-workspace' } },
      { alertname: 'GatewayConnectBudgetBurnFast' },
      { alertname: 'TaskStartRunningP95' },
      { alertname: 'TaskQueueAge' },
      { alertname: 'TaskDurabilityBudgetBurnFast' },
      { alertname: 'RunnerStartFailures' },
    ],
  },
  {
    name: 'Git integration',
    description: 'Cloning, pushing and GitHub events in workspaces and specs.',
    // Clone failures are measured over 30 minutes (RunnerCloneFailures): too slow for the page, so people set it
    alerts: [],
  },
  {
    name: 'Specs editing',
    description: 'Writing specs together and seeing each other’s edits.',
    alerts: [
      { alertname: 'SpecsEditPropagationP95' },
      { alertname: 'SpecsCollabPersistSlow' },
      { alertname: 'SpecsCollabBufferHigh' },
      { alertname: 'SpecsCollabFanoutDisconnected' },
    ],
  },
  {
    name: 'MCP endpoint',
    description: 'Coding agents reaching specs and work items through MCP.',
    alerts: [{ alertname: 'SpecsMcpAvailabilityBudgetBurnFast' }, { alertname: 'SpecsMcpToolFailures' }],
  },
]
