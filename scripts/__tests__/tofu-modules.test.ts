/**
 * OPS-02 (#416) M1 and OPS-11 (#437) M1: the OpenTofu module contracts under infra/tofu.
 *
 * Always: every module has its contract files (variables.tf, outputs.tf and
 * contract.tf, which every provider implementation keeps byte for byte), the
 * inputs and outputs of OPS-02 step 2, one pinned OpenTofu version, no
 * provider resource in a contract file and no secret anywhere.
 *
 * With OpenTofu installed at the pinned version (or NEXGILE_TOFU_TESTS=1,
 * which makes a missing tofu a failure): `tofu fmt -check`, and `tofu
 * validate` and `tofu test` for every module, every provider implementation
 * (modules/<name>/<cloud>/, on a mocked provider: OPS-02 M2) and every
 * environment (envs/<env>/, without its backend), with TF_DATA_DIR in a
 * temporary folder so nothing is written into the source tree, and one plugin
 * cache so each pinned provider downloads once (TF_PLUGIN_CACHE_DIR, when set,
 * is used instead).
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import { RESOURCE_CLASSES } from '../../apps/platform-api/src/modules/runners/provider.ts'
import { FRAME_HTML_CACHE_CONTROL, KIT_CACHE_CONTROL } from '../../apps/web/frames/headers.ts'
import { TASKS } from '../../infra/deploy/task.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const TOFU_DIR = join(ROOT, 'infra', 'tofu')
const MODULES_DIR = join(TOFU_DIR, 'modules')

/** OPS-02 step 2: the inputs and outputs each module contract must have. */
const CONTRACTS: Record<string, { inputs: string[]; outputs: string[] }> = {
  'network': { inputs: ['env', 'cidr', 'zones'], outputs: ['network_id', 'private_subnet_ids', 'public_subnet_ids', 'runner_subnet_ids', 'runner_subnet_cidrs', 'nat_egress_ips'] },
  'postgres': {
    // OPS-06: point-in-time recovery and snapshots kept, and the copies in the backup region
    inputs: ['env', 'engine_version', 'instance_size', 'storage_gb', 'ha', 'pitr_enabled', 'kms_key_id', 'subnet_ids', 'allowed_from', 'pitr_retention_days', 'snapshot_retention_days', 'backup_region'],
    outputs: ['endpoint', 'port', 'admin_secret_ref', 'ca_bundle'],
  },
  // OPS-06: objects copied to the backup region (replica: where the copy is, when the cloud keeps it in another bucket)
  'object-storage': { inputs: ['buckets', 'replica_region'], outputs: ['bucket_names', 'endpoint', 'public_endpoint', 'platform_api_identity', 'platform_api_principal', 'replica'] },
  'kms': { inputs: ['purposes', 'replica_region'], outputs: ['key_ids', 'replica_key_ids'] },
  'registry': { inputs: ['repositories', 'immutable_tags', 'scan_on_push'], outputs: ['repository_urls'] },
  'dns-tls': { inputs: ['zone_name', 'records', 'certificate_names', 'cdn_shared_with', 'cdn_own_certificates', 'own_certificate_ids', 'email'], outputs: ['certificate_ids', 'cdn_own_certificate_ids'] },
  // api_load_balancer and api_edge: on AWS the CDN reaches the API's internal load balancer and enforces OPS-13's edge
  'cdn-static-site': { inputs: ['bucket', 'host_name', 'certificate_id', 'headers_file', 'path_routes', 'api_origin_url', 'api_load_balancer', 'api_edge'], outputs: ['cdn_host_name', 'dns_records', 'api_cdn_origin_id'] },
  'secrets': { inputs: ['names', 'replica'], outputs: ['secret_refs'] },
  'api-service': {
    inputs: [
      'image', 'cpu', 'memory_mb', 'min_instances', 'max_instances', 'health_path', 'env_vars', 'secret_refs', 'lb_idle_timeout_seconds', 'internal_port',
      'internal_allowed_subnet_ids', 'cluster_id', 'identity', 'origin_host_name', 'certificate_id', 'internal_tls', 'task_commands',
    ],
    outputs: ['public_url', 'load_balancer', 'internal_address', 'service_identity', 'edge'],
  },
  // CTL-10: an installation for one customer sends its email itself
  'mail': { inputs: ['domain', 'zone_name', 'zone_id', 'reports_to', 'dmarc_policy', 'data_location'], outputs: ['smtp_host', 'smtp_port', 'domain', 'dmarc'] },
  'watch': { inputs: ['alert_recipients', 'app_host', 'cdn_certificate_id', 'database_id', 'database_storage_gb'], outputs: ['watched', 'probe'] },
  // CTL-16: previews of apps in front of the same API, on a domain of their own
  'previews': { inputs: ['domain', 'certificate_id', 'api_origin_url', 'api_load_balancer', 'api_cdn_origin_id'], outputs: ['address', 'host_pattern', 'dns_records'] },
  'budgets': { inputs: ['monthly_budget_usd', 'actual_thresholds', 'forecast_thresholds', 'alert_recipients'], outputs: [] },
  // OPS-10 adds the launch-status role of the weekly Launch check workflow
  // OPS-06 adds the role of the staging DR drill workflow, which may only start the drill's job
  // OPS-03 adds the read-only role of the nightly drift workflow
  'ci-access': { inputs: ['repository', 'github_environment', 'dr_drill_permissions'], outputs: ['deploy_role_id', 'launch_status_role_id', 'dr_drill_role_id', 'dr_drill_oidc_subject', 'drift_role_id', 'drift_oidc_subject'] },
  // D2: the environment's managed Kubernetes cluster, shared by api-service and runner-hosts.
  'cluster': { inputs: ['kubernetes_version', 'subnet_ids', 'kms_key_id', 'admin_identities', 'deployer_identities', 'api_allowed_cidrs'], outputs: ['cluster_id', 'api_endpoint', 'ca_certificate', 'namespaces'] },
  // OPS-11 step 3: the runner hosts, on the cluster's node pool of their own.
  'runner-hosts': {
    inputs: ['cluster_id', 'subnet_ids', 'host_size', 'min_hosts', 'max_hosts', 'runtime', 'warm_pool', 'volume_default_gb', 'volume_max_gb', 'kms_key_id', 'egress', 'resource_classes', 'platform_internal', 'denied_cidrs'],
    outputs: ['host_pool_id', 'runtime_class_name', 'runner_identity', 'egress_ips', 'network_rules', 'runner_settings', 'volume_policy'],
  },
  // OPS-02 step 8: the operator and read-only support roles, the one-off tasks each group may start (api-service's
  // task_commands) and the alert when someone takes the break-glass role.
  'access': {
    // OPS-03: ci-access's drift role, which reads the cluster's kept objects for the nightly drift plan
    inputs: ['cluster_id', 'operator_principals', 'support_principals', 'launch_status_role_id', 'drift_role_id', 'break_glass_role_name', 'alert_recipients', 'data_key_id', 'database_id', 'restore_buckets'],
    outputs: ['operator_role_id', 'support_role_id', 'kubernetes_groups', 'task_commands', 'break_glass_alert_id'],
  },
  // OPS-06 step 3: a container run to completion on a schedule or by hand (the daily dump, the DR drill, its cleanup).
  'scheduled-job': {
    inputs: ['name', 'image', 'command', 'schedule', 'cpu', 'memory_mb', 'scratch_gb', 'timeout_minutes', 'env_vars', 'secret_refs', 'subnet_ids', 'permissions'],
    outputs: ['job_id', 'job_cluster_id', 'identity', 'secret_reader', 'network_identity', 'starter_permissions', 'log_id'],
  },
  // OPS-04 step 2: the environment's collector, beyond what the deploy applies (infra/observability/apply.ts collector).
  'otel-collector': {
    inputs: ['cluster_id', 'secret_refs'],
    outputs: ['namespace', 'service_account', 'identity', 'otlp_host', 'otlp_port', 'otlp_endpoint'],
  },
}

/** Files a provider implementation (modules/<name>/<provider>/) copies byte for byte. */
const CONTRACT_FILES = ['variables.tf', 'outputs.tf', 'contract.tf']

/**
 * Text that looks like a secret. A PEM block is one, except a certificate: a CA
 * bundle (postgres/azure's server roots) is public, and a private key in the same
 * file is still caught.
 */
const SECRET_PATTERNS = [/-----BEGIN (?!CERTIFICATE-----)/, /ghs_[A-Za-z0-9]/, /ghp_[A-Za-z0-9]/, /github_pat_/, /sk-ant-/, /AKIA[A-Z0-9]{16}/, /xox[abps]-[A-Za-z0-9]/]

const read = (path: string) => readFileSync(path, 'utf-8')
const names = (text: string, kind: 'variable' | 'output') => [...text.matchAll(new RegExp(`^${kind} "([^"]+)"`, 'gm'))].map(m => m[1])
const requiredVersion = (text: string) => text.match(/required_version\s*=\s*"([^"]+)"/)?.[1]

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (name === '.terraform') return []
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** One top-level block per entry: its kind and the text up to the next top-level block. */
function blocks(text: string): { kind: string; name: string; body: string }[] {
  const starts = [...text.matchAll(/^(variable|output|resource|data|provider|module|locals|terraform|check|import|moved|removed)\b[^\n]*\{/gm)]
  return starts.map((m, i) => ({
    kind: m[1],
    name: m[0].match(/"([^"]+)"/)?.[1] ?? '',
    body: text.slice(m.index!, starts[i + 1]?.index ?? text.length),
  }))
}

// The modules an OPS-17 conformance environment is built from (envs/conformance-<cloud>): their env also takes conf<run>.
const CONFORMANCE_MODULES = ['budgets', 'cluster', 'kms', 'network', 'object-storage', 'postgres', 'registry', 'runner-hosts', 'secrets']

const moduleNames = existsSync(MODULES_DIR) ? readdirSync(MODULES_DIR).filter(n => statSync(join(MODULES_DIR, n)).isDirectory()).sort() : []

/** The clouds D2 supports (ADR 0002): each module gets one folder per cloud, modules/<name>/<cloud>/ (OPS-02 M2). */
const CLOUDS = ['aws', 'gcp', 'azure', 'oci']
const isDir = (path: string) => existsSync(path) && statSync(path).isDirectory()
/** [module, cloud] of every provider implementation written so far. */
const providerFolders = moduleNames.flatMap(m => readdirSync(join(MODULES_DIR, m)).filter(n => n !== 'tests' && n !== '.terraform' && isDir(join(MODULES_DIR, m, n))).map(p => [m, p] as const))
/**
 * Modules that a composition (tests/compose, the shape of envs/<env>, and single-customer) feeds values made by other modules. On an
 * environment's first apply those values (ids, ARNs) exist only after apply, so each provider folder of these
 * modules has a run that plans with such values (tests/unknown-ids): its count and for_each must not need them.
 */
const FED_MODULES: string[] = [join(TOFU_DIR, 'tests', 'compose', 'main.tf'), join(TOFU_DIR, 'single-customer', 'main.tf')].filter(main => existsSync(main)).flatMap(main =>
  blocks(readFileSync(main, 'utf-8'))
    .filter(b => b.kind === 'module' && /\bmodule\./.test(b.body.replace(/^\s*#.*$/gm, '')))
    .map(b => b.body.match(/source\s*=\s*"(?:\.\.\/)+modules\/([\w-]+)(?:\/\$\{var\.cloud\})?"/)?.[1] ?? '')
    .filter(Boolean),
)
const ENVS_DIR = join(TOFU_DIR, 'envs')
const envNames = isDir(ENVS_DIR) ? readdirSync(ENVS_DIR).filter(n => isDir(join(ENVS_DIR, n))).sort() : []

describe('infra/tofu module contracts (static)', () => {
  it('has exactly the modules of OPS-02 step 2 and OPS-11 step 3', () => {
    expect(moduleNames).toEqual(Object.keys(CONTRACTS).sort())
  })

  it("cdn-static-site caches frame.html and the kit as WEB-13's frames headers say (apps/web/frames/headers.ts)", () => {
    const contract = read(join(MODULES_DIR, 'cdn-static-site', 'contract.tf'))
    expect(contract).toContain(`{ path_pattern = "/\${local.default_document}", cache_control = "${FRAME_HTML_CACHE_CONTROL}" }`)
    expect(contract).toContain(`{ path_pattern = "/kit/*", cache_control = "${KIT_CACHE_CONTROL}" }`)
    expect(contract).toContain('removed_response_headers = var.bucket == "web-frames" ? ["Set-Cookie"] : []')
  })

  it("cdn-static-site passes every header a Git host's webhook handler reads (platform-api's modules/git)", () => {
    // A CDN that passes only named headers (CloudFront) drops the rest: on staging every GitHub delivery was
    // refused 401, signature "missing", until the webhook paths had lists of their own (16 December 2026).
    const contract = read(join(MODULES_DIR, 'cdn-static-site', 'contract.tf'))
    const git = join(ROOT, 'apps', 'platform-api', 'src', 'modules', 'git')
    const handlers = { '/api/v1/webhooks/github': join(git, 'github', 'webhooks.ts'), '/api/v1/webhooks/gitlab/*': join(git, 'gitlab-webhooks.ts') }
    for (const [path, file] of Object.entries(handlers)) {
      const line = contract.split('\n').find(l => l.includes(`{ path_pattern = "${path}", origin_url = var.api_origin_url, forward_headers = [`))
      expect({ path, declared: line !== undefined }).toEqual({ path, declared: true })
      const passed = [...line!.slice(line!.indexOf('forward_headers')).matchAll(/"([^"]+)"/g)].map(m => m[1]!.toLowerCase()).sort()
      const wanted = [...new Set([...read(file).matchAll(/headers\.get\('([a-z0-9-]+)'\)/g)].map(m => m[1]!))].sort()
      expect(wanted.length).toBeGreaterThanOrEqual(3)
      expect({ path, passed }).toEqual({ path, passed: wanted })
      expect(passed.length).toBeLessThanOrEqual(10)
    }
    // RPO-3.3: Azure DevOps sends its password in Authorization, which every path of the API passes: no list of its own
    const azure = [...new Set([...read(join(git, 'azure-devops', 'webhooks.ts')).matchAll(/headers\.get\('([a-z0-9-]+)'\)/g)].map(m => m[1]!))]
    expect(azure).toEqual(['authorization'])
    expect(contract).toMatch(/api_forward_headers\s*=\s*\[[^\]]*"Authorization"/)
    expect(contract).toContain('{ path_pattern = "/api/*", origin_url = var.api_origin_url, websocket = true, forward_headers = local.api_forward_headers')
  })

  // The size with a graphics card (MCH-10) runs on a pool that runner-hosts does not make (docs/cloud/runner-hosting.md)
  it("runner-hosts keeps PLT-07's resource classes (RESOURCE_CLASSES in provider.ts)", () => {
    const text = read(join(MODULES_DIR, 'runner-hosts', 'variables.tf'))
    const block = text.slice(text.indexOf('variable "resource_classes"'))
    const defaults = Object.fromEntries(
      [...block.slice(0, block.indexOf('validation')).matchAll(/^\s+(\w+)\s+=\s+\{\s*cpus = (\d+), memory_mib = (\d+), disk_gib = (\d+), pids = (\d+) \}$/gm)].map(m => [
        m[1],
        { cpus: Number(m[2]), memoryMiB: Number(m[3]), diskGiB: Number(m[4]), pids: Number(m[5]) },
      ]),
    )
    const { gpu: _, ...plain } = RESOURCE_CLASSES
    expect(defaults).toEqual(JSON.parse(JSON.stringify(plain)))
  })

  it("every api-service provider keeps tasks.tf and the task admission policy byte for byte (one-off tasks, OPS-02 step 8)", () => {
    const dir = join(MODULES_DIR, 'api-service')
    const providers = readdirSync(dir).filter(n => n !== 'tests' && n !== '.terraform' && statSync(join(dir, n)).isDirectory())
    expect(providers).toContain('aws')
    for (const name of ['tasks.tf', 'task-policy.yaml.tftpl']) {
      for (const provider of providers) {
        expect({ provider, file: name, same: read(join(dir, provider, name)) === read(join(dir, 'aws', name)) }).toEqual({ provider, file: name, same: true })
      }
    }
  })

  it("every runner-hosts provider keeps platform-api's access, the namespace's pod security and their admission policies byte for byte (OPS-11 M2)", () => {
    const dir = join(MODULES_DIR, 'runner-hosts')
    const providers = readdirSync(dir).filter(n => n !== 'tests' && n !== '.terraform' && statSync(join(dir, n)).isDirectory())
    for (const cloud of CLOUDS) expect(providers).toContain(cloud)
    for (const name of ['platform-access.tf', 'runner-provider-policy.yaml.tftpl', 'pod-security.tf', 'runner-pod-security.yaml.tftpl', 'runner-pod-security-guest.yaml.tftpl']) {
      for (const provider of providers) {
        expect({ provider, file: name, same: read(join(dir, provider, name)) === read(join(dir, 'aws', name)) }).toEqual({ provider, file: name, same: true })
      }
    }
  })

  it('access hands api-service the task groups it binds to roles, and the same commands as infra/deploy/task.ts', () => {
    const contract = read(join(MODULES_DIR, 'access', 'contract.tf'))
    expect(contract).toContain(`admin_command         = ${JSON.stringify(TASKS.admin.command).replaceAll(',', ', ')}`)
    expect(contract).toContain(`launch_status_command = ${JSON.stringify(TASKS['launch-status'].command).replaceAll(',', ', ')}`)
    expect(TASKS.admin.args).toBe(true)
    expect(TASKS['launch-status'].args).toBe(false)
  })

  it("the drift group reads exactly the Kubernetes kinds the AWS modules keep, and never a Secret (OPS-03)", () => {
    // What each kubernetes_* resource type keeps, as <api group>/<resource>; kubernetes_manifest names its own.
    const TYPES: Record<string, string> = {
      kubernetes_namespace_v1: '/namespaces',
      kubernetes_service_account_v1: '/serviceaccounts',
      kubernetes_service_v1: '/services',
      kubernetes_config_map_v1: '/configmaps',
      kubernetes_secret_v1: '/secrets',
      kubernetes_deployment_v1: 'apps/deployments',
      kubernetes_daemon_set_v1: 'apps/daemonsets',
      kubernetes_stateful_set_v1: 'apps/statefulsets',
      kubernetes_horizontal_pod_autoscaler_v2: 'autoscaling/horizontalpodautoscalers',
      kubernetes_pod_disruption_budget_v1: 'policy/poddisruptionbudgets',
      kubernetes_network_policy_v1: 'networking.k8s.io/networkpolicies',
      kubernetes_ingress_v1: 'networking.k8s.io/ingresses',
      kubernetes_ingress_class_v1: 'networking.k8s.io/ingressclasses',
      kubernetes_role_v1: 'rbac.authorization.k8s.io/roles',
      kubernetes_role_binding_v1: 'rbac.authorization.k8s.io/rolebindings',
      kubernetes_cluster_role_v1: 'rbac.authorization.k8s.io/clusterroles',
      kubernetes_cluster_role_binding_v1: 'rbac.authorization.k8s.io/clusterrolebindings',
      kubernetes_storage_class_v1: 'storage.k8s.io/storageclasses',
    }
    const plural = (kind: string) => {
      const lower = kind.toLowerCase()
      return lower.endsWith('y') ? `${lower.slice(0, -1)}ies` : lower.endsWith('s') ? `${lower}es` : `${lower}s`
    }
    const kept = new Set<string>()
    const unknown: string[] = []
    for (const m of moduleNames) {
      const dir = join(MODULES_DIR, m, 'aws')
      if (!existsSync(dir)) continue
      for (const file of readdirSync(dir).filter((f) => f.endsWith('.tf') || f.endsWith('.yaml.tftpl'))) {
        const text = read(join(dir, file))
        for (const [, type] of text.matchAll(/^resource "(kubernetes_[a-z0-9_]+)"/gm)) {
          if (type === 'kubernetes_manifest') continue
          if (TYPES[type!]) kept.add(TYPES[type!]!)
          else unknown.push(`${m}/aws/${file}: ${type}`)
        }
        // A manifest's apiVersion and kind, in HCL (apiVersion = "…") or in a YAML template (apiVersion: …).
        for (const [, apiVersion, kind] of text.matchAll(/^\s*apiVersion\s*[=:]\s*"?([a-z0-9.\/-]+)"?\s*\n\s*kind\s*[=:]\s*"?([A-Za-z]+)"?/gm)) {
          const group = apiVersion!.includes('/') ? apiVersion!.split('/')[0]! : ''
          kept.add(`${group}/${plural(kind!)}`)
        }
      }
    }
    expect(unknown).toEqual([])
    const access = read(join(MODULES_DIR, 'access', 'aws', 'main.tf'))
    const reads = new Set<string>()
    for (const [, group, resources] of access.matchAll(/\{ group = "([^"]*)", resources = \[([^\]]*)\] \}/g)) {
      for (const [, r] of resources!.matchAll(/"([^"]+)"/g)) reads.add(`${group}/${r}`)
    }
    expect(reads.has('/secrets')).toBe(false)
    expect(kept.has('/secrets')).toBe(false)
    expect([...reads].sort()).toEqual([...kept].sort())
  })

  it('pins one OpenTofu version of 1.8 or later, used by every module', () => {
    const pinned = requiredVersion(read(join(TOFU_DIR, 'versions.tf')))
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/)
    const [major, minor] = pinned!.split('.').map(Number)
    expect(major > 1 || (major === 1 && minor >= 8)).toBe(true)
    for (const m of moduleNames) {
      expect({ module: m, version: requiredVersion(read(join(MODULES_DIR, m, 'versions.tf'))) }).toEqual({ module: m, version: pinned })
    }
  })

  it('ignores local state and working folders, and tracks no state file', () => {
    const ignore = read(join(TOFU_DIR, '.gitignore'))
    for (const pattern of ['.terraform/', '*.tfstate', '*.tfstate.*', '*.tfplan']) expect(ignore).toContain(pattern)
    const tracked = spawnSync('git', ['ls-files', 'infra/tofu'], { cwd: ROOT, encoding: 'utf-8' }).stdout
    expect(tracked.split('\n').filter(f => /\.tfstate|\.tfplan$|\/\.terraform\//.test(f))).toEqual([])
  })

  it('holds no secret-looking text in any file', () => {
    const hits = walk(TOFU_DIR).flatMap(path => SECRET_PATTERNS.filter(re => re.test(read(path))).map(re => `${path.slice(ROOT.length + 1)}: ${re}`))
    expect(hits).toEqual([])
  })

  for (const m of Object.keys(CONTRACTS)) {
    describe(m, () => {
      const dir = join(MODULES_DIR, m)
      const file = (name: string) => (existsSync(join(dir, name)) ? read(join(dir, name)) : '')

      it('has the contract files, a stub and at least one tofu test file', () => {
        for (const name of [...CONTRACT_FILES, 'versions.tf', 'stub.tf']) {
          expect({ module: m, file: name, exists: existsSync(join(dir, name)) }).toEqual({ module: m, file: name, exists: true })
        }
        const tests = existsSync(join(dir, 'tests')) ? readdirSync(join(dir, 'tests')).filter(n => n.endsWith('.tftest.hcl')) : []
        expect(tests.length).toBeGreaterThanOrEqual(1)
      })

      it('declares the inputs and outputs of OPS-02 step 2, plus env, tags and oci (D2)', () => {
        const inputs = names(file('variables.tf'), 'variable')
        const outputs = names(file('outputs.tf'), 'output')
        for (const input of [...CONTRACTS[m].inputs, 'env', 'tags', 'oci']) expect({ module: m, input, declared: inputs.includes(input) }).toEqual({ module: m, input, declared: true })
        for (const output of [...CONTRACTS[m].outputs, 'tags']) expect({ module: m, output, declared: outputs.includes(output) }).toEqual({ module: m, output, declared: true })
      })

      it('documents every input and output, and types every input', () => {
        for (const b of blocks(file('variables.tf')).filter(b => b.kind === 'variable')) {
          expect({ module: m, variable: b.name, description: /\bdescription\s*=/.test(b.body), type: /\btype\s*=/.test(b.body) }).toEqual({ module: m, variable: b.name, description: true, type: true })
        }
        for (const b of blocks(file('outputs.tf')).filter(b => b.kind === 'output')) {
          expect({ module: m, output: b.name, description: /\bdescription\s*=/.test(b.body) }).toEqual({ module: m, output: b.name, description: true })
        }
      })

      it('keeps its contract files provider-neutral: no resource, data, provider or module block', () => {
        const kinds = CONTRACT_FILES.flatMap(name => blocks(file(name)).map(b => `${name}: ${b.kind}`))
        expect(kinds.filter(k => /: (resource|data|provider|module)$/.test(k))).toEqual([])
        const bad = blocks(file('outputs.tf')).filter(b => /\b(resource|data|module)\.|\baws_|\bgoogle_|\bazurerm_/.test(b.body)).map(b => b.name)
        expect(bad).toEqual([])
      })

      it('sets the nexgile:env and nexgile:service tags and requires owner and cost-center', () => {
        expect(file('contract.tf')).toContain(CONFORMANCE_MODULES.includes(m) ? '"nexgile:env"     = local.conformance ? "conformance" : var.env' : '"nexgile:env"     = var.env')
        expect(file('contract.tf')).toContain('"nexgile:service" =')
        expect(file('variables.tf')).toContain('contains(keys(var.tags), "nexgile:owner") && contains(keys(var.tags), "nexgile:cost-center")')
      })

      it.skipIf(!CONFORMANCE_MODULES.includes(m))('takes an OPS-17 conformance run: env conf<run>, never longer than production', () => {
        expect(file('contract.tf')).toContain('conformance = can(regex("^conf[a-z0-9]{1,6}$", var.env))')
        expect(file('variables.tf')).toContain('|| can(regex("^conf[a-z0-9]{1,6}$", var.env))')
        expect(read(join(dir, 'tests', 'contract.tftest.hcl'))).toContain('run "a_conformance_run_says_conformance"')
      })

      it('every provider implementation keeps the contract files byte for byte and has no stub', () => {
        const providers = readdirSync(dir).filter(n => n !== 'tests' && n !== '.terraform' && statSync(join(dir, n)).isDirectory())
        for (const provider of providers) {
          for (const name of CONTRACT_FILES) {
            expect({ module: m, provider, file: name, same: read(join(dir, provider, name)) === file(name) }).toEqual({ module: m, provider, file: name, same: true })
          }
          expect({ module: m, provider, stub: existsSync(join(dir, provider, 'stub.tf')) }).toEqual({ module: m, provider, stub: false })
          expect(requiredVersion(read(join(dir, provider, 'versions.tf')))).toBe(requiredVersion(file('versions.tf')))
        }
      })

      it.skipIf(!FED_MODULES.includes(m))('every provider implementation plans with ids that exist only after apply (tests/unknown-ids)', () => {
        const providers = readdirSync(dir).filter(n => n !== 'tests' && n !== '.terraform' && statSync(join(dir, n)).isDirectory())
        for (const provider of providers) {
          const tests = join(dir, provider, 'tests')
          const helper = existsSync(join(tests, 'unknown-ids', 'main.tf'))
          const run = readdirSync(tests).filter(n => n.endsWith('.tftest.hcl')).some(n => read(join(tests, n)).includes('source = "./tests/unknown-ids"'))
          expect({ module: m, provider, helper, run }).toEqual({ module: m, provider, helper: true, run: true })
        }
      })
    })
  }
})

// ── OpenTofu itself ─────────────────────────────────────────────────────────

const PINNED = requiredVersion(read(join(TOFU_DIR, 'versions.tf')))
const tofuVersion = (() => {
  const run = spawnSync('tofu', ['version', '-json'], { encoding: 'utf-8' })
  if (run.status !== 0) return null
  try {
    return (JSON.parse(run.stdout) as { terraform_version?: string }).terraform_version ?? null
  } catch {
    return null
  }
})()
describe('infra/tofu provider implementations and environments (static)', () => {
  it('names every provider folder after a cloud of D2, with its own tofu test', () => {
    for (const [m, p] of providerFolders) {
      expect({ module: m, folder: p, cloud: CLOUDS.includes(p) }).toEqual({ module: m, folder: p, cloud: true })
      const tests = isDir(join(MODULES_DIR, m, p, 'tests')) ? readdirSync(join(MODULES_DIR, m, p, 'tests')).filter(f => f.endsWith('.tftest.hcl')) : []
      expect({ module: m, folder: p, tests: tests.length > 0 }).toEqual({ module: m, folder: p, tests: true })
    }
  })

  // EC2 refuses any other character in a security group's or a rule's description, and says so only when it creates
  // the group: an apostrophe stopped staging's database apply with a CreateSecurityGroup 400 (OPS-02, 2026-12-16).
  it('writes every AWS security group and rule description in the characters EC2 accepts', () => {
    const accepted = /^[a-zA-Z0-9. _:/()#,@[\]+=&;{}!$*-]*$/
    const refused: string[] = []
    for (const file of walk(TOFU_DIR).filter(f => f.endsWith('.tf'))) {
      for (const b of blocks(read(file))) {
        if (b.kind !== 'resource' || !/^aws_(security_group|security_group_rule|vpc_security_group_(ingress|egress)_rule)$/.test(b.name)) continue
        for (const m of b.body.matchAll(/^[ \t]+description\s*=\s*"(.*)"[ \t]*$/gm)) {
          if (!accepted.test(m[1].replace(/\$\{[^}]*\}/g, 'x'))) refused.push(`${file.slice(TOFU_DIR.length + 1)}: ${m[1]}`)
        }
      }
    }
    expect(refused).toEqual([])
  })

  it('pins every provider of a provider folder or an environment to an exact version', () => {
    const roots = [...providerFolders.map(([m, p]) => join(MODULES_DIR, m, p)), ...envNames.map(e => join(ENVS_DIR, e))]
    for (const dir of roots) {
      const versions = read(join(dir, 'versions.tf'))
      const pins = [...versions.matchAll(/source\s*=\s*"([^"]+)"\s*\n\s*version\s*=\s*"([^"]+)"/g)].map(m => ({ source: m[1], version: m[2] }))
      expect({ dir: dir.slice(ROOT.length + 1), pinned: pins.length > 0 }).toEqual({ dir: dir.slice(ROOT.length + 1), pinned: true })
      for (const pin of pins) expect({ dir: dir.slice(ROOT.length + 1), ...pin, exact: /^\d+\.\d+\.\d+$/.test(pin.version) }).toMatchObject({ exact: true })
      expect(requiredVersion(versions)).toBe(requiredVersion(read(join(TOFU_DIR, 'versions.tf'))))
    }
  })

  it("every environment picks each module's folder by var.cloud and locks its state", () => {
    for (const env of envNames.filter(e => !e.startsWith('customer-'))) {
      const dir = join(ENVS_DIR, env)
      const calls = readdirSync(dir).filter(f => f.endsWith('.tf')).flatMap(f => blocks(read(join(dir, f))).filter(b => b.kind === 'module'))
      for (const call of calls) {
        const source = call.body.match(/source\s*=\s*"([^"]+)"/)?.[1]
        expect({ env, module: call.name, source }).toEqual({ env, module: call.name, source: expect.stringMatching(/^\.\.\/\.\.\/modules\/[a-z-]+\/\$\{var\.cloud\}$/) })
      }
      expect({ env, cloud: /^cloud\s*=\s*"(aws|gcp|azure|oci)"/m.test(read(join(dir, 'terraform.tfvars'))) }).toEqual({ env, cloud: true })
      const backend = read(join(dir, 'backend.tf'))
      expect({ env, locked: /use_lockfile\s*=\s*true/.test(backend) || !/backend "s3"/.test(backend), encrypted: /encrypt\s*=\s*true/.test(backend) || !/backend "s3"/.test(backend) }).toEqual({ env, locked: true, encrypted: true })
    }
  })

  // CTL-10: one customer's installation is the hosted product's modules, in one folder that both clouds share.
  describe('an installation for one customer', () => {
    const DIR = join(TOFU_DIR, 'single-customer')
    const code = (path: string) => read(path).replace(/^\s*#.*$/gm, '').replace(/\s+#[^"\n]*$/gm, '')
    const calls = (path: string) => blocks(code(path)).filter(b => b.kind === 'module')
    const names = (path: string) => calls(path).map(b => b.body.match(/source\s*=\s*"\.\.\/(?:\.\.\/)?modules\/([\w-]+)\/\$\{var\.cloud\}"/)?.[1] ?? b.body)

    it('has every module of production but those of our own people and our own deploy, sends its email, watches itself and shows previews of apps', () => {
      const ours = ['access', 'ci-access', 'otel-collector', 'scheduled-job']
      const expected = [...new Set(names(join(ENVS_DIR, 'production', 'main.tf')))].filter(n => !ours.includes(n)).concat('mail', 'watch', 'previews').sort()
      expect([...new Set(names(join(DIR, 'main.tf')))].sort()).toEqual(expected)
      for (const m of expected) for (const cloud of ['aws', 'azure']) expect({ m, cloud, there: isDir(join(MODULES_DIR, m, cloud)) }).toEqual({ m, cloud, there: true })
    })

    // `tofu apply -target` takes along whatever a zone speaks of: with a look at the front door in it, the installer's first step would make the front door, before any name leads there
    it('a zone is made alone: it speaks of its name and nothing of the front door', () => {
      for (const [cloud, type] of [['aws', 'aws_route53_zone'], ['azure', 'azurerm_dns_zone']] as const) {
        const zone = blocks(code(join(MODULES_DIR, 'dns-tls', cloud, 'main.tf'))).find(b => b.body.startsWith(`resource "${type}" "this"`))!.body
        expect({ cloud, speaks: [...new Set(zone.match(/\b(?:var|local|module|data)\.\w+/g))].sort() }).toEqual({ cloud, speaks: cloud === 'aws' ? ['local.tags', 'var.env', 'var.zone_name'] : ['local.rg', 'local.tags', 'var.zone_name'] })
      }
    })

    // no output of a zone names its records, so the tests of the plan cannot look at this one
    it('the record of the previews is for the names that their certificate and their front door are for', () => {
      const previews = Object.fromEntries(calls(join(DIR, 'main.tf')).filter(b => b.name.endsWith('previews')).map(b => [b.name, b.body.replace(/\s+/g, ' ')]))
      expect(read(join(DIR, 'main.tf'))).toMatch(/previews_hosts\s*=\s*local\.c\.previews_domain == null \? \[\] : \["\*\.\$\{local\.c\.previews_domain\}"\]/)
      for (const part of ['zone_name = local.c.previews_domain', 'certificate_names = local.previews_hosts', 'records = [for r in module.previews[0].dns_records : { name = "*", type = r.type, values = r.values }]']) expect(previews.dns_previews).toContain(part)
      for (const part of ['domain = local.c.previews_domain', 'certificate_id = module.dns_previews[0].certificate_ids[local.previews_hosts[0]]']) expect(previews.previews).toContain(part)
    })

    it('every module that an installation is made of takes its name, cust and the customer', () => {
      for (const m of names(join(DIR, 'main.tf'))) expect({ m, takes: read(join(MODULES_DIR, m, 'variables.tf')).includes('|| can(regex("^cust[a-z0-9]{1,6}$", var.env))') }).toEqual({ m, takes: true })
    })

    for (const cloud of ['aws', 'azure']) {
      const root = join(ENVS_DIR, `customer-${cloud}`)
      it(`${cloud}: the folder calls the shared one, keeps each customer's state apart, and names no customer`, () => {
        expect(calls(join(root, 'main.tf')).map(b => b.body.match(/source\s*=\s*"([^"]+)"[\s\S]*?cloud\s*=\s*"(\w+)"/)?.slice(1))).toEqual([['../../single-customer', cloud]])
        expect(code(join(root, 'backend.tf'))).not.toMatch(/\b(bucket|region|storage_account_name|resource_group_name|subscription_id)\s*=/)
        expect(spawnSync('git', ['check-ignore', '-q', join(root, 'customers', 'shop.tfvars')], { cwd: ROOT }).status).toBe(0)
        expect(spawnSync('git', ['ls-files', join(root, 'customers')], { cwd: ROOT, encoding: 'utf-8' }).stdout.trim().split('\n').map(f => f.split('/').at(-1)).filter(Boolean).sort()).toEqual(['.gitignore', 'example.backend.hcl', 'example.tfvars'])
      })

      it(`${cloud}: the example that an installer copies is the one that the tests plan`, () => {
        const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim()
        const example = squeeze(code(join(root, 'customers', 'example.tfvars')))
        expect(example).toStartWith('customer = {')
        expect(squeeze(code(join(root, 'tests', `${cloud}.tftest.hcl`)))).toContain(example)
      })
    }

    it('both clouds have the same values, outputs and notes for the installer', () => {
      for (const f of ['variables.tf', 'outputs.tf']) expect(read(join(ENVS_DIR, 'customer-azure', f))).toBe(read(join(ENVS_DIR, 'customer-aws', f)))
    })
  })

  // `tofu init` with a cache of providers writes the sum for the machine it runs on and no other: on a Mac, or at GitHub, that lock would not fit
  it('every lock holds the sums of its providers for every kind of machine', () => {
    const locks = spawnSync('git', ['ls-files', 'infra/tofu'], { cwd: ROOT, encoding: 'utf-8' }).stdout.split('\n').filter(f => f.endsWith('.terraform.lock.hcl'))
    expect(locks.length).toBeGreaterThan(50)
    const short = locks.flatMap(file => read(join(ROOT, file)).split('\nprovider ').slice(1).filter(one => !one.includes('"zh:')).map(one => `${file}: ${one.split('"')[1]}`))
    expect(short).toEqual([])
  })

  // OPS-02 step 3 and its acceptance criterion: production is made from the same modules as staging, and only
  // terraform.tfvars (sizes, names, budgets) and the state's key differ.
  it('envs/production is envs/staging with its own values: the same composition byte for byte, the same variables set', () => {
    expect(envNames).toEqual(expect.arrayContaining(['staging', 'production']))
    const shared = ['main.tf', 'variables.tf', 'outputs.tf', 'providers.tf', 'versions.tf', '.terraform.lock.hcl']
    for (const file of shared) {
      expect({ file, same: read(join(ENVS_DIR, 'production', file)) === read(join(ENVS_DIR, 'staging', file)) }).toEqual({ file, same: true })
    }
    const own = (env: string) => readdirSync(join(ENVS_DIR, env)).filter(f => f.endsWith('.tf') || f.endsWith('.tfvars') || f === '.terraform.lock.hcl').sort()
    expect(own('production')).toEqual(own('staging'))
    const keys = (env: string) => [...read(join(ENVS_DIR, env, 'terraform.tfvars')).matchAll(/^(\w+)\s*=/gm)].map(m => m[1]).sort()
    expect(keys('production')).toEqual(keys('staging'))
    for (const env of ['staging', 'production']) {
      const tfvars = read(join(ENVS_DIR, env, 'terraform.tfvars'))
      expect({ env, named: new RegExp(`^env\\s*=\\s*"${env}"$`, 'm').test(tfvars), cloud: /^cloud\s*=\s*"aws"$/m.test(tfvars) }).toEqual({ env, named: true, cloud: true })
      expect(read(join(ENVS_DIR, env, 'backend.tf'))).toContain(`key          = "${env}/terraform.tfstate"`)
    }
  })
})

/**
 * The exceptions table of docs/security/vulnerability-management.md: row number to its cells. A waiver of
 * trivy's `iac` scan is an exception, so each inline waiver under infra/ names its row.
 */
function exceptionRows(): Map<number, { finding: string; severity: string; owner: string; approvedBy: string; expires: string }> {
  const doc = read(join(ROOT, 'docs', 'security', 'vulnerability-management.md'))
  const section = doc.slice(doc.indexOf('## Exceptions'), doc.indexOf('## Monthly review'))
  const rows = new Map<number, { finding: string; severity: string; owner: string; approvedBy: string; expires: string }>()
  for (const line of section.split('\n')) {
    const cells = line.split('|').slice(1, -1).map(c => c.trim())
    if (cells.length !== 7 || !/^\d+$/.test(cells[0]!)) continue
    rows.set(Number(cells[0]), { finding: cells[1]!, severity: cells[2]!, owner: cells[3]!, approvedBy: cells[5]!, expires: cells[6]! })
  }
  return rows
}

/** Every `trivy:ignore` comment under infra/ (the waiver file's own example aside), with the comment lines above it. */
function inlineWaivers(): { file: string; line: number; text: string; reason: string }[] {
  const infra = join(ROOT, 'infra')
  return walk(infra)
    .filter(path => !path.replaceAll('\\', '/').endsWith('/infra/tofu/.trivyignore.yaml'))
    .flatMap(path => {
      const lines = read(path).split('\n')
      return lines.flatMap((text, i) => {
        if (!/trivy:ignore|tfsec:ignore/.test(text)) return []
        const above: string[] = []
        for (let j = i - 1; j >= 0 && /^\s*#/.test(lines[j]!) && !/trivy:ignore/.test(lines[j]!); j--) above.unshift(lines[j]!.replace(/^\s*#\s?/, ''))
        return [{ file: path.slice(ROOT.length + 1), line: i + 1, text: text.trim(), reason: above.join(' ') }]
      })
    })
}

/** The waivers of infra/tofu/.trivyignore.yaml (the iac job's --ignorefile): check, files, reason and expiry. */
function trivyignoreWaivers(): { id: string; paths: string[]; statement: string; expires: string }[] {
  const config = Bun.YAML.parse(read(join(ROOT, 'infra', 'tofu', '.trivyignore.yaml'))) as { misconfigurations?: Array<Record<string, unknown>> }
  return (config.misconfigurations ?? []).map(e => ({
    id: String(e.id),
    paths: (e.paths as string[]) ?? [],
    statement: String(e.statement ?? ''),
    expires: e.expired_at instanceof Date ? e.expired_at.toISOString().slice(0, 10) : String(e.expired_at),
  }))
}

describe('trivy waivers under infra/ (OPS-05 step 2 scan, exceptions in docs/security/vulnerability-management.md)', () => {
  const rows = exceptionRows()
  const waivers = inlineWaivers()
  const fileWaivers = trivyignoreWaivers()

  it('writes each inline waiver as #trivy:ignore:<check>[<attribute>=<value>]:exp:<date> (the attribute optional), under a reason line naming its owner and exceptions row', () => {
    for (const w of waivers) {
      expect({ at: `${w.file}:${w.line}`, text: w.text }).toEqual({ at: `${w.file}:${w.line}`, text: expect.stringMatching(/^#trivy:ignore:[A-Z]+-\d{4}(\[[a-z_]+=[^\]]+\])?:exp:\d{4}-\d{2}-\d{2}$/) })
      expect({ at: `${w.file}:${w.line}`, reason: w.reason }).toEqual({ at: `${w.file}:${w.line}`, reason: expect.stringMatching(/Reason: .+\. Owner: \S+\. Exception row: \d+\./) })
    }
  })

  it('names, in that row, the check and the expiry of each inline waiver, with an owner and an approval', () => {
    for (const w of waivers) {
      const [, check, , expires] = w.text.match(/^#trivy:ignore:([A-Z]+-\d{4})(\[[a-z_]+=[^\]]+\])?:exp:(\d{4}-\d{2}-\d{2})$/) ?? []
      const number = Number(w.reason.match(/Exception row: (\d+)\./)?.[1])
      const row = rows.get(number)
      expect({ at: `${w.file}:${w.line}`, row: number, exists: row !== undefined }).toEqual({ at: `${w.file}:${w.line}`, row: number, exists: true })
      if (!row) continue
      expect({ at: `${w.file}:${w.line}`, check: row.finding.includes(check!), expires: row.expires }).toEqual({ at: `${w.file}:${w.line}`, check: true, expires: expires! })
      expect({ row: number, owner: row.owner.length > 0, approved: /Aryan/.test(row.approvedBy) || !/^(Critical|High)$/i.test(row.severity) }).toEqual({ row: number, owner: true, approved: true })
    }
  })

  it('names, in its row, the check, the expiry and the folder of each waiver in infra/tofu/.trivyignore.yaml, whose files exist', () => {
    for (const w of fileWaivers) {
      const number = Number(w.statement.match(/Exception row: (\d+)\./)?.[1])
      const row = rows.get(number)
      expect({ id: w.id, row: number, exists: row !== undefined }).toEqual({ id: w.id, row: number, exists: true })
      if (!row) continue
      expect({ id: w.id, check: row.finding.includes(w.id), expires: row.expires }).toEqual({ id: w.id, check: true, expires: w.expires })
      expect({ row: number, owner: row.owner.length > 0, approved: /Aryan/.test(row.approvedBy) || !/^(Critical|High)$/i.test(row.severity) }).toEqual({ row: number, owner: true, approved: true })
      for (const path of w.paths) {
        // A folder's files (<folder>/**), each folder named in its row and holding at least one file.
        const folder = path.replace(/\/\*\*$/, '')
        expect({ id: w.id, path, folderOnly: path.endsWith('/**') && !folder.includes('*'), named: row.finding.includes(folder.replace(/^tofu\/modules\//, '')) }).toEqual({ id: w.id, path, folderOnly: true, named: true })
        expect({ id: w.id, path, files: existsSync(join(ROOT, 'infra', folder)) && walk(join(ROOT, 'infra', folder)).length > 0 }).toEqual({ id: w.id, path, files: true })
      }
    }
  })

  it('reads the exceptions table, so a waiver with no row cannot pass by an empty table', () => {
    if (waivers.length > 0 || fileWaivers.length > 0) expect(rows.size).toBeGreaterThan(0)
    for (const [number, row] of rows) expect({ row: number, expires: row.expires }).toEqual({ row: number, expires: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
  })
})

const REQUIRED = process.env.NEXGILE_TOFU_TESTS === '1'
const RUN_TOFU = tofuVersion === PINNED
const skipReason = tofuVersion === null ? 'tofu is not installed' : `tofu ${tofuVersion} is installed, infra/tofu pins ${PINNED}`
if (!RUN_TOFU) console.log(`[tofu-modules] skipping the OpenTofu runs: ${skipReason} (install OpenTofu ${PINNED}, https://opentofu.org/docs/intro/install/)`)

describe('infra/tofu with OpenTofu', () => {
  it('runs when NEXGILE_TOFU_TESTS=1 is set', () => {
    if (REQUIRED) expect({ tofu: tofuVersion, pinned: PINNED }).toEqual({ tofu: PINNED!, pinned: PINNED })
  })

  const dataRoot = mkdtempSync(join(tmpdir(), 'nexgile-tofu-'))
  afterAll(() => rmSync(dataRoot, { recursive: true, force: true }))

  const pluginCache = process.env.TF_PLUGIN_CACHE_DIR || join(dataRoot, 'plugins')
  mkdirSync(pluginCache, { recursive: true })
  const tofu = (args: string[], cwd: string, dataDir: string) =>
    spawnSync('tofu', [...args, '-no-color'], { cwd, encoding: 'utf-8', env: { ...process.env, TF_DATA_DIR: dataDir, TF_PLUGIN_CACHE_DIR: pluginCache, TF_IN_AUTOMATION: '1', TF_INPUT: '0' } })

  /** init (no backend), validate and test in dir: every run passes, at least `minRuns` of them. */
  const initValidateTest = (dir: string, dataDir: string, minRuns: number) => {
    const init = tofu(['init', '-backend=false', '-input=false'], dir, dataDir)
    expect({ step: 'init', status: init.status, stderr: init.stderr }).toEqual({ step: 'init', status: 0, stderr: '' })
    const validate = tofu(['validate'], dir, dataDir)
    expect({ step: 'validate', status: validate.status, out: validate.stdout.trim() }).toEqual({ step: 'validate', status: 0, out: 'Success! The configuration is valid.' })
    const test = tofu(['test'], dir, dataDir)
    const summary = test.stdout.trim().split('\n').at(-1) ?? ''
    expect({ step: 'test', status: test.status, summary }).toMatchObject({ step: 'test', status: 0 })
    expect(summary).toMatch(/^Success! \d+ passed, 0 failed\.$/)
    expect(Number(summary.match(/(\d+) passed/)?.[1])).toBeGreaterThanOrEqual(minRuns)
    expect(existsSync(join(dir, '.terraform'))).toBe(false)
  }

  it.skipIf(!RUN_TOFU)('tofu fmt -check finds nothing to change', () => {
    const run = spawnSync('tofu', ['fmt', '-check', '-recursive', '-no-color', TOFU_DIR], { encoding: 'utf-8' })
    expect({ status: run.status, files: run.stdout.trim() }).toEqual({ status: 0, files: '' })
  })

  for (const m of moduleNames) {
    it.skipIf(!RUN_TOFU)(`${m}: tofu validate and tofu test pass`, () => {
      const dir = join(MODULES_DIR, m)
      const dataDir = join(dataRoot, m)
      const init = tofu(['init', '-backend=false', '-input=false'], dir, dataDir)
      expect({ step: 'init', status: init.status, stderr: init.stderr }).toEqual({ step: 'init', status: 0, stderr: '' })
      const validate = tofu(['validate'], dir, dataDir)
      expect({ step: 'validate', status: validate.status, out: validate.stdout.trim() }).toEqual({ step: 'validate', status: 0, out: 'Success! The configuration is valid.' })
      const test = tofu(['test'], dir, dataDir)
      const summary = test.stdout.trim().split('\n').at(-1) ?? ''
      expect({ step: 'test', status: test.status, summary }).toMatchObject({ step: 'test', status: 0 })
      expect(summary).toMatch(/^Success! \d+ passed, 0 failed\.$/)
      expect(Number(summary.match(/(\d+) passed/)?.[1])).toBeGreaterThanOrEqual(5)
      expect(existsSync(join(dir, '.terraform'))).toBe(false)
    }, 180_000)
  }

  for (const [m, p] of providerFolders) {
    it.skipIf(!RUN_TOFU)(`${m}/${p}: tofu validate and tofu test pass on a mocked provider`, () => {
      initValidateTest(join(MODULES_DIR, m, p), join(dataRoot, `${m}-${p}`), 3)
    }, 600_000)
  }

  for (const env of envNames) {
    it.skipIf(!RUN_TOFU)(`envs/${env}: tofu validate and tofu test pass with its terraform.tfvars on a mocked provider`, () => {
      initValidateTest(join(ENVS_DIR, env), join(dataRoot, `env-${env}`), 3)
    }, 600_000)
  }

  it.skipIf(!RUN_TOFU)("single-customer: what a customer's file may not say is refused with a sentence", () => {
    process.env.TF_VAR_cloud = 'aws' // the folder of each module hangs on it, before a test is read
    try {
      initValidateTest(join(TOFU_DIR, 'single-customer'), join(dataRoot, 'single-customer'), 15)
    } finally {
      delete process.env.TF_VAR_cloud
    }
  }, 600_000)

  it.skipIf(!RUN_TOFU)('budgets refuses to plan without monthly_budget_usd', () => {
    const dir = join(MODULES_DIR, 'budgets')
    const dataDir = join(dataRoot, 'budgets-plan')
    expect(tofu(['init', '-backend=false', '-input=false'], dir, dataDir).status).toBe(0)
    const plan = tofu(['plan', '-input=false', '-lock=false', '-state', join(dataDir, 'none.tfstate'), '-var', 'env=staging', '-var', 'alert_recipients=["ops@example.invalid"]', '-var', 'tags={"nexgile:owner"="platform","nexgile:cost-center"="cloud"}'], dir, dataDir)
    expect(plan.status).not.toBe(0)
    expect(plan.stderr).toContain('No value for required variable')
    expect(plan.stderr).toContain('monthly_budget_usd')
  }, 120_000)
})

// ── The contracts composed into staging and production ──────────────────────

const COMPOSE_DIR = join(TOFU_DIR, 'tests', 'compose')
const tfvarsKeys = (env: string) => [...read(join(COMPOSE_DIR, `${env}.tfvars`)).matchAll(/^(\w+)\s*=/gm)].map(m => m[1]).sort()

describe('infra/tofu/tests/compose (the shape of envs/<env>)', () => {
  it('feeds the modules that take other modules\' ids, so their folders are planned with ids known only after apply', () => {
    for (const m of ['postgres', 'secrets', 'cluster', 'cdn-static-site', 'dns-tls', 'runner-hosts', 'api-service', 'mail', 'watch', 'previews']) expect(FED_MODULES).toContain(m)
    expect(FED_MODULES).not.toContain('network')
  })

  it('calls every module and nothing but the modules', () => {
    const main = read(join(COMPOSE_DIR, 'main.tf'))
    const sources = [...main.matchAll(/source\s*=\s*"\.\.\/\.\.\/modules\/([\w-]+)"/g)].map(m => m[1])
    // mail, watch and previews are parts of an installation for one customer only (CTL-10, CTL-16)
    expect([...new Set(sources)].sort()).toEqual(moduleNames.filter(m => !['mail', 'watch', 'previews'].includes(m)))
    expect(blocks(main).filter(b => ['resource', 'data', 'provider'].includes(b.kind))).toEqual([])
  })

  it('staging and production set the same variables, so they differ only in values', () => {
    expect(tfvarsKeys('staging')).toEqual(tfvarsKeys('production'))
    expect(read(join(COMPOSE_DIR, 'staging.tfvars'))).toMatch(/^env\s*=\s*"staging"$/m)
    expect(read(join(COMPOSE_DIR, 'production.tfvars'))).toMatch(/^env\s*=\s*"production"$/m)
  })

  const dataRoot = mkdtempSync(join(tmpdir(), 'nexgile-tofu-compose-'))
  afterAll(() => rmSync(dataRoot, { recursive: true, force: true }))
  const tofuIn = (args: string[]) =>
    spawnSync('tofu', [...args, '-no-color'], { cwd: COMPOSE_DIR, encoding: 'utf-8', env: { ...process.env, TF_DATA_DIR: dataRoot, TF_IN_AUTOMATION: '1', TF_INPUT: '0' } })
  let initialised = false
  const init = () => {
    if (!initialised) expect(tofuIn(['init', '-backend=false', '-input=false']).status).toBe(0)
    initialised = true
  }

  for (const env of ['staging', 'production']) {
    it.skipIf(!RUN_TOFU)(`${env}: the contracts fit together (tofu test)`, () => {
      init()
      const test = tofuIn(['test', `-var-file=${env}.tfvars`])
      expect({ status: test.status, summary: test.stdout.trim().split('\n').at(-1) }).toEqual({ status: 0, summary: 'Success! 1 passed, 0 failed.' })
    }, 180_000)

    it.skipIf(!RUN_TOFU)(`${env}: the plan holds no secret value`, () => {
      init()
      const planFile = join(dataRoot, `${env}.tfplan`)
      const plan = tofuIn(['plan', '-input=false', '-lock=false', '-state', join(dataRoot, `${env}.tfstate`), `-var-file=${env}.tfvars`, '-out', planFile])
      expect({ status: plan.status, stderr: plan.stderr }).toEqual({ status: 0, stderr: '' })
      const show = tofuIn(['show', '-json', planFile])
      expect(show.status).toBe(0)
      expect(SECRET_PATTERNS.filter(re => re.test(show.stdout)).map(String)).toEqual([])
      expect(show.stdout).not.toMatch(/sk-[A-Za-z0-9]{8}|PRIVATE KEY|password=/i)
      expect(show.stdout).toContain('DATABASE_URL_FILE')
    }, 180_000)
  }

  it.skipIf(!RUN_TOFU)("a frames domain under the app's domain is refused (WEB-13: a registrable domain of its own)", () => {
    init()
    for (const frames of ['frames.example.com', 'example.com']) {
      const plan = tofuIn(['plan', '-input=false', '-lock=false', '-state', join(dataRoot, 'frames.tfstate'), '-var-file=production.tfvars', '-var', `frames_domain=${frames}`])
      expect({ frames, status: plan.status === 0 }).toEqual({ frames, status: false })
      expect(plan.stderr).toContain('frames_domain must be on its own registrable domain')
    }
  }, 180_000)

  it.skipIf(!RUN_TOFU)('a production plan without a database standby is refused', () => {
    init()
    const plan = tofuIn(['plan', '-input=false', '-lock=false', '-state', join(dataRoot, 'refused.tfstate'), '-var-file=production.tfvars', '-var', 'postgres={instance_size="4-vcpu-16-gb",storage_gb=100,ha=false}'])
    expect(plan.status).not.toBe(0)
    expect(plan.stderr).toContain('Production needs ha = true')
  }, 180_000)
})
