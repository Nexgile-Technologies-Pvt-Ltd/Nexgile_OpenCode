/**
 * The ports of the local stack (#367 conventions, "Ports in the local stack", plus 4112, the fake
 * GitHub's HTTPS listener). Each is overridable with its NEXGILE_DEV_* variable. The doctor checks
 * all of them, including the ones reserved for services later issues add (4111, 4130, 5181), so
 * those issues do not change the doctor. The ports of the agent stack (`bun run agents:dev`,
 * docs/agents/local-stack.md) are here too: that command checks them, the doctor does not.
 */
import { portOf } from './env.ts'

export interface StackPort {
  env: string
  default: number
  /** What listens there. */
  label: string
  /** The Compose service that publishes it, when it is a container port. */
  compose?: 'postgres' | 'mail' | 's3' | 'otel'
  /** Checked only when this Compose profile is on. `agents`: a port of `bun run agents:dev` (AFD-5), which checks its ports itself. */
  profile?: string
}

export const STACK_PORTS: StackPort[] = [
  { env: 'NEXGILE_DEV_PLATFORM_PORT', default: 4100, label: 'platform-api' },
  { env: 'NEXGILE_DEV_PLATFORM_INTERNAL_PORT', default: 4101, label: 'platform-api internal listener' },
  { env: 'NEXGILE_DEV_GITHUB_PORT', default: 4110, label: 'fake GitHub' },
  { env: 'NEXGILE_DEV_GITLAB_PORT', default: 4111, label: 'fake GitLab (RUN-19)' },
  { env: 'NEXGILE_DEV_GITHUB_TLS_PORT', default: 4112, label: 'fake GitHub HTTPS (gh)' },
  { env: 'NEXGILE_DEV_LLM_PORT', default: 4120, label: 'fake model' },
  { env: 'NEXGILE_DEV_OAUTH_MCP_PORT', default: 4130, label: 'fake OAuth MCP server (WEB-16)' },
  { env: 'NEXGILE_DEV_DOCUMENTS_PORT', default: 4140, label: 'fake Microsoft and Confluence (SRC-2)' },
  { env: 'NEXGILE_DEV_AZURE_DEVOPS_PORT', default: 4141, label: 'fake Azure DevOps (RPO-3)' },
  { env: 'NEXGILE_DEV_BITBUCKET_PORT', default: 4142, label: 'fake Bitbucket (RPO-4)' },
  { env: 'NEXGILE_DEV_OPEN_GIT_PORT', default: 4143, label: 'fake open Git hosts (BLD-7)' },
  { env: 'NEXGILE_DEV_CHATS_PORT', default: 4145, label: 'made-up chat programs (DOR-5)' },
  { env: 'NEXGILE_DEV_CLOUDS_PORT', default: 4146, label: 'made-up clouds (MCH-13)' },
  { env: 'NEXGILE_DEV_WEB_PORT', default: 5180, label: 'web app' },
  { env: 'NEXGILE_DEV_FRAMES_PORT', default: 5181, label: 'frames origin (WEB-13)' },
  { env: 'NEXGILE_DEV_PG_PORT', default: 5442, label: 'PostgreSQL', compose: 'postgres' },
  { env: 'NEXGILE_DEV_SMTP_PORT', default: 1025, label: 'Mailpit SMTP', compose: 'mail' },
  { env: 'NEXGILE_DEV_MAIL_UI_PORT', default: 8025, label: 'Mailpit UI', compose: 'mail' },
  { env: 'NEXGILE_DEV_RUNNER_RPC_PORT', default: 9100, label: 'runner RPC' },
  { env: 'NEXGILE_DEV_RUNNER_HEALTH_PORT', default: 9101, label: 'runner health' },
  { env: 'NEXGILE_DEV_OIDC_PORT', default: 9400, label: 'development sign-in (OIDC)' },
  { env: 'NEXGILE_DEV_S3_PORT', default: 9500, label: 'S3 API', compose: 's3' },
  { env: 'NEXGILE_DEV_S3_CONSOLE_PORT', default: 9501, label: 'S3 console', compose: 's3' },
  { env: 'NEXGILE_DEV_OTLP_PORT', default: 4318, label: 'OTLP over HTTP (OPS-04)', compose: 'otel', profile: 'otel' },
  { env: 'NEXGILE_DEV_GRAFANA_PORT', default: 3300, label: 'Grafana (OPS-04)', compose: 'otel', profile: 'otel' },
  { env: 'NEXGILE_DEV_AGENT_RUNTIME_PORT', default: 4150, label: 'agent Runtime (AFD-5)', profile: 'agents' },
  { env: 'NEXGILE_DEV_BUSINESS_PORT', default: 4151, label: 'made-up business systems (AFD-5)', profile: 'agents' },
  { env: 'NEXGILE_DEV_AGENTS_LLM_PORT', default: 4152, label: 'scripted model of the agent stack (AFD-5)', profile: 'agents' },
  { env: 'NEXGILE_DEV_AGENTS_SIGN_IN_PORT', default: 4153, label: 'development sign-in of the agent stack (AFD-5)', profile: 'agents' },
  { env: 'NEXGILE_DEV_APPS_PORT', default: 4154, label: 'made-up outside services of the agent stack (BAS-3)', profile: 'agents' },
  { env: 'NEXGILE_DEV_AGENTS_BOXES_PORT', default: 4155, label: 'service of the sealed boxes of the agent stack (SBX-1)', profile: 'agents' },
  { env: 'NEXGILE_DEV_AGENTS_MCP_PORT', default: 4156, label: 'made-up MCP servers of the agent stack (CNX-11)', profile: 'agents' },
  { env: 'NEXGILE_DEV_BUSINESS_TLS_PORT', default: 4157, label: 'made-up systems of the agent stack, over TLS with a client certificate (CNX-13)', profile: 'agents' },
  { env: 'NEXGILE_DEV_MADE_UP_WEB_PORT', default: 4158, label: 'made-up web of the agent stack: searches, and sites behind a proxy (CNX-10)', profile: 'agents' },
  { env: 'NEXGILE_DEV_WAREHOUSES_PORT', default: 4160, label: 'made-up warehouses of the agent stack, with the five ports after it (DAT-2)', profile: 'agents' },
  { env: 'NEXGILE_DEV_WEBSITE_PORT', default: 4166, label: 'made-up website of the agent stack (KBS-6)', profile: 'agents' },
  { env: 'NEXGILE_DEV_DOCUMENT_COMPANY_PORT', default: 4172, label: 'made-up document systems of the agent stack, behind a proxy (KBS-8)', profile: 'agents' },
  { env: 'NEXGILE_DEV_MEMORIES_PORT', default: 4173, label: 'made-up memory services of the agent stack, behind a proxy (REM-1)', profile: 'agents' },
  { env: 'NEXGILE_DEV_GIT_HOST_PORT', default: 4174, label: 'made-up Git server of the agent stack (TOL-5)', profile: 'agents' },
  { env: 'NEXGILE_DEV_MODEL_MAKERS_PORT', default: 4175, label: 'made-up makers of models of the agent stack, behind a proxy (BLD-1)', profile: 'agents' },
  { env: 'NEXGILE_DEV_PAGE_READERS_PORT', default: 4176, label: 'made-up services that read pages of the agent stack, behind a proxy (BLD-4)', profile: 'agents' },
  { env: 'NEXGILE_DEV_INDEXES_PORT', default: 4180, label: 'made-up indexes of the agent stack, with the eight ports after it (KBS-7)', profile: 'agents' },
  { env: 'NEXGILE_DEV_AGENT_CONSOLE_PORT', default: 5182, label: 'agent console (AFD-5)', profile: 'agents' },
  { env: 'NEXGILE_DEV_AGENTS_PG_PORT', default: 5443, label: 'PostgreSQL of the agent stack (AFD-5)', profile: 'agents' },
  { env: 'NEXGILE_DEV_COMPANY_PG_PORT', default: 5446, label: 'PostgreSQL of the made-up company (PRV-1)', profile: 'agents' },
  { env: 'NEXGILE_DEV_COMPANY_ERP_PORT', default: 5447, label: 'ERP of the made-up company, a SQL Server (PRV-1)', profile: 'agents' },
  { env: 'NEXGILE_DEV_COMPANY_SUPPORT_PORT', default: 5448, label: 'Support of the made-up company, a MySQL (PRV-1)', profile: 'agents' },
  { env: 'NEXGILE_DEV_COMPANY_WAREHOUSE_PORT', default: 4190, label: 'warehouse of the made-up company, a made-up Snowflake (PRV-1)', profile: 'agents' },
  { env: 'NEXGILE_DEV_COMPANY_SALESFORCE_PORT', default: 4191, label: 'Salesforce of the made-up company (PRV-1)', profile: 'agents' },
]

export interface ResolvedPort extends StackPort { port: number }

/** The stack's ports for this run: the profile-only ones only when their profile is on. */
export function stackPorts(env: Record<string, string>, profiles: string[] = []): ResolvedPort[] {
  return STACK_PORTS
    .filter(p => !p.profile || profiles.includes(p.profile))
    .map(p => ({ ...p, port: portOf(env, p.env, p.default) }))
}

export function port(env: Record<string, string>, name: string): number {
  const entry = STACK_PORTS.find(p => p.env === name)
  if (!entry) throw new Error(`unknown stack port ${name}`)
  return portOf(env, name, entry.default)
}
