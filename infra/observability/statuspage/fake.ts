/**
 * A stand-in for Statuspage's API (developer.statuspage.io) while the page waits on #580 D: one page in memory, the
 * calls apply.ts and the updater make, behind `Authorization: OAuth <key>`, answering in the real API's shapes (ids of
 * 12 lowercase letters and digits, a component's `group` and `group_id`, 422 for a status it does not know). The
 * tests and updater-check.ts run against it; nothing here is used in a deploy.
 */

/** Every status Statuspage gives a component. */
export const COMPONENT_STATUSES = ['operational', 'under_maintenance', 'degraded_performance', 'partial_outage', 'major_outage'] as const

export interface FakeComponent {
  id: string
  page_id: string
  group_id: string | null
  group: boolean
  name: string
  description: string | null
  status: string
  position: number
  showcase: boolean
  only_show_if_degraded: boolean
  created_at: string
  updated_at: string
}

export interface FakeTemplate {
  id: string
  name: string
  title: string
  body: string
  update_status: string
  should_tweet: boolean
  should_send_notifications: boolean
  group_id: string | null
  components: Array<{ id: string }>
}

export interface FakeIncident {
  id: string
  name: string
  status: string
  components: Array<{ id: string; name: string; status: string }>
}

export interface FakeRequest {
  method: string
  path: string
  auth: string | null
  type: string | null
  body: string
}

export class FakeStatuspage {
  readonly pageId: string
  readonly token: string
  settings = { allow_page_subscribers: false, allow_email_subscribers: false, allow_sms_subscribers: false, allow_webhook_subscribers: false }
  components: FakeComponent[] = []
  templates: FakeTemplate[] = []
  unresolved: FakeIncident[] = []
  maintenance: FakeIncident[] = []
  requests: FakeRequest[] = []
  /** Answers to give before the real ones: the first whose method and path match, `times` times. */
  failures: Array<{ method?: string; path: RegExp; status: number; body?: string; times: number }> = []
  private server: ReturnType<typeof Bun.serve> | null = null
  private serial = 0

  constructor(options: { pageId?: string; token?: string } = {}) {
    this.pageId = options.pageId ?? 'kctbh9vrtdwd'
    this.token = options.token ?? 'statuspage-fake-api-key-0006'
  }

  /** The API's base, as NEXGILE_STATUSPAGE_URL takes it. */
  get url(): string {
    if (!this.server) throw new Error('the fake Statuspage is not started')
    return `http://127.0.0.1:${this.server.port}/v1`
  }

  start(port = 0): this {
    this.server = Bun.serve({ hostname: '127.0.0.1', port, fetch: (req) => this.handle(req) })
    return this
  }

  stop(): void {
    this.server?.stop(true)
    this.server = null
  }

  reset(): void {
    this.settings = { allow_page_subscribers: false, allow_email_subscribers: false, allow_sms_subscribers: false, allow_webhook_subscribers: false }
    this.components = []
    this.templates = []
    this.unresolved = []
    this.maintenance = []
    this.requests = []
    this.failures = []
  }

  /** A component as a person would add it on the page. */
  addComponent(name: string, fields: Partial<Omit<FakeComponent, 'id' | 'page_id' | 'name'>> = {}): FakeComponent {
    const now = new Date().toISOString()
    const c: FakeComponent = {
      id: this.id(),
      page_id: this.pageId,
      group_id: null,
      group: false,
      name,
      description: null,
      status: 'operational',
      position: this.components.length + 1,
      showcase: true,
      only_show_if_degraded: false,
      created_at: now,
      updated_at: now,
      ...fields,
    }
    this.components.push(c)
    return c
  }

  named(name: string): FakeComponent {
    const c = this.components.find((x) => x.name === name && !x.group)
    if (!c) throw new Error(`the fake page has no component ${name}`)
    return c
  }

  /** An open incident naming components, as a person would open it. */
  openIncident(name: string, components: string[], list: 'unresolved' | 'maintenance' = 'unresolved'): FakeIncident {
    const incident: FakeIncident = {
      id: this.id(),
      name,
      status: list === 'unresolved' ? 'investigating' : 'in_progress',
      components: components.map((n) => {
        const c = this.named(n)
        return { id: c.id, name: c.name, status: c.status }
      }),
    }
    this[list].push(incident)
    return incident
  }

  writes(): FakeRequest[] {
    return this.requests.filter((r) => r.method !== 'GET')
  }

  /** Each component's status, by name. */
  statuses(): Record<string, string> {
    return Object.fromEntries(this.components.filter((c) => !c.group).map((c) => [c.name, c.status]))
  }

  private id(): string {
    this.serial++
    return `fk${this.serial.toString(36).padStart(10, '0')}`
  }

  private async handle(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname
    const body = await req.text()
    this.requests.push({ method: req.method, path: path + url.search, auth: req.headers.get('authorization'), type: req.headers.get('content-type'), body })
    const failure = this.failures.find((f) => f.times > 0 && f.path.test(path) && (!f.method || f.method === req.method))
    if (failure) {
      failure.times--
      return new Response(failure.body ?? JSON.stringify({ error: `fake failure ${failure.status}` }), { status: failure.status, headers: { 'content-type': 'application/json' } })
    }
    if (req.headers.get('authorization') !== `OAuth ${this.token}`) return Response.json({ error: 'Could not authenticate' }, { status: 401 })
    const page = `/v1/pages/${this.pageId}`
    if (!path.startsWith(page)) return Response.json({ error: 'Not found' }, { status: 404 })
    const rest = path.slice(page.length)
    const json = (): Record<string, Record<string, unknown>> | null => {
      if (!/^application\/json\b/.test(req.headers.get('content-type') ?? '')) return null
      try {
        return JSON.parse(body) as Record<string, Record<string, unknown>>
      } catch {
        return null
      }
    }

    if (rest === '' && req.method === 'GET') return Response.json({ id: this.pageId, name: 'Nexgile', subdomain: 'nexgile', domain: 'status.cloud.nexgile.com', ...this.settings })
    if (rest === '' && req.method === 'PATCH') {
      const fields = json()?.page
      if (!fields) return Response.json({ error: 'page is missing' }, { status: 400 })
      for (const [k, v] of Object.entries(fields)) {
        if (!(k in this.settings) || typeof v !== 'boolean') return Response.json({ error: `page.${k} is not a setting` }, { status: 422 })
        ;(this.settings as Record<string, boolean>)[k] = v
      }
      return Response.json({ id: this.pageId, ...this.settings })
    }
    if (rest === '/components' && req.method === 'GET') return Response.json(this.components)
    if (rest === '/components' && req.method === 'POST') {
      const fields = json()?.component
      if (!fields || typeof fields.name !== 'string' || !fields.name) return Response.json({ error: "name can't be blank" }, { status: 422 })
      if (fields.status !== undefined && !COMPONENT_STATUSES.includes(fields.status as never)) return Response.json({ error: 'status is not included in the list' }, { status: 422 })
      const { name, ...others } = fields as { name: string } & Partial<FakeComponent>
      return Response.json(this.addComponent(name, others), { status: 201 })
    }
    const component = /^\/components\/([a-z0-9]+)$/.exec(rest)
    if (component && (req.method === 'PATCH' || req.method === 'PUT')) {
      const c = this.components.find((x) => x.id === component[1])
      if (!c) return Response.json({ error: 'Not found' }, { status: 404 })
      const fields = json()?.component
      if (!fields) return Response.json({ error: 'component is missing' }, { status: 400 })
      if (fields.status !== undefined && !COMPONENT_STATUSES.includes(fields.status as never)) return Response.json({ error: 'status is not included in the list' }, { status: 422 })
      Object.assign(c, fields, { updated_at: new Date().toISOString() })
      return Response.json(c)
    }
    if (rest === '/incident_templates' && req.method === 'GET') return Response.json(this.templates)
    if (rest === '/incident_templates' && req.method === 'POST') {
      const fields = json()?.template as (Partial<FakeTemplate> & { component_ids?: string[] }) | undefined
      if (!fields?.name || !fields.title || !fields.body) return Response.json({ error: "name, title and body can't be blank" }, { status: 422 })
      const t: FakeTemplate = {
        id: this.id(),
        name: fields.name,
        title: fields.title,
        body: fields.body,
        update_status: fields.update_status ?? 'investigating',
        should_tweet: fields.should_tweet ?? false,
        should_send_notifications: fields.should_send_notifications ?? false,
        group_id: fields.group_id ?? null,
        components: (fields.component_ids ?? []).map((id) => ({ id })),
      }
      this.templates.push(t)
      return Response.json(t, { status: 201 })
    }
    if (rest === '/incidents/unresolved' && req.method === 'GET') return Response.json(this.unresolved)
    if (rest === '/incidents/active_maintenance' && req.method === 'GET') return Response.json(this.maintenance)
    return Response.json({ error: 'Not found' }, { status: 404 })
  }
}
