import { describe, expect, test } from 'bun:test'
import { findApiCalls, type ApiCalls, type ApiDescription } from '../index.ts'

/** The API of a made-up shop. */
const ORDERS: ApiDescription = {
  names: ['Orders API', 'orders.openapi'],
  servers: ['https://api.shop.test/v2'],
  routes: [
    { method: 'get', path: '/orders', operationId: 'listOrders' },
    { method: 'post', path: '/orders', operationId: 'createOrder' },
    { method: 'get', path: '/orders/{orderId}', operationId: 'getOrder' },
    { method: 'delete', path: '/orders/{orderId}', operationId: 'cancelOrder' },
    { method: 'get', path: '/orders/{orderId}/lines', operationId: 'listOrderLines' },
    { method: 'put', path: '/orders/{orderId}/lines/{line}', operationId: null },
    { method: 'get', path: '/orders/search', operationId: 'searchOrders' },
  ],
}

const inFiles = (files: Record<string, string>, api = ORDERS, fields: readonly string[] = []): Promise<ApiCalls> =>
  findApiCalls({ files: Object.keys(files), read: async path => files[path] ?? null }, api, fields)

const label = (api: ApiDescription, route: number) => `${api.routes[route]!.method.toUpperCase()} ${api.routes[route]!.path}`
const said = (got: ApiCalls, api = ORDERS) => got.calls.map(c => `${label(api, c.route)} ${c.how}${c.isSure ? '' : '?'} ${c.file}:${c.line}`)
/** The calls in one file, without its name. */
const callsIn = async (path: string, text: string, others: Record<string, string> = {}, api = ORDERS): Promise<string[]> =>
  (await inFiles({ ...others, [path]: text }, api)).calls.filter(c => c.file === path).map(c => `${label(api, c.route)} ${c.how}${c.isSure ? '' : '?'} :${c.line}`)

describe('an address in the code', () => {
  test.each([
    ['a.ts', "const r = await fetch('https://api.shop.test/v2/orders/42')", 'GET /orders/{orderId} address :1'],
    ['a.ts', 'await fetch(`https://api.shop.test/v2/orders/${id}/lines?all=1`)', 'GET /orders/{orderId}/lines address :1'],
    ['a.ts', "await fetch('https://api.shop.test/v2/orders', { method: 'POST', body })", 'POST /orders address :1'],
    ['a.js', "axios.delete('https://api.shop.test/v2/orders/' + id)", 'DELETE /orders/{orderId} address :1'],
    ['a.js', "axios({\n  method: 'delete',\n  url: `https://api.shop.test/v2/orders/${id}`,\n})", 'DELETE /orders/{orderId} address :3'],
    ['a.js', "$.ajax({ url: 'https://api.shop.test/v2/orders', type: 'POST', data })", 'POST /orders address :1'],
    ['a.js', "$.getJSON('/v2/orders/search?q=' + q)", 'GET /orders/search address :1'],
    ['a.vue', "<script>\nexport default { load() { this.$http.get('/v2/orders/' + this.id) } }\n</script>", 'GET /orders/{orderId} address :2'],
    ['a.py', 'r = requests.get(f"https://api.shop.test/v2/orders/{order_id}/lines", timeout=5)', 'GET /orders/{orderId}/lines address :1'],
    ['a.py', 'requests.post("https://api.shop.test/v2/orders", json=order)', 'POST /orders address :1'],
    ['a.py', 'requests.get("https://api.shop.test/v2/orders/%s" % order_id)', 'GET /orders/{orderId} address :1'],
    ['a.py', 'requests.get("https://api.shop.test/v2/orders/{}/lines".format(order_id))', 'GET /orders/{orderId}/lines address :1'],
    ['A.java', 'class A {\n  Order get(String id) {\n    return rest.getForObject("https://api.shop.test/v2/orders/{id}", Order.class, id);\n  }\n}', 'GET /orders/{orderId} address :3'],
    ['A.java', 'rest.exchange("https://api.shop.test/v2/orders/" + id, HttpMethod.DELETE, null, Void.class);', 'DELETE /orders/{orderId} address :1'],
    ['A.java', 'HttpRequest r = HttpRequest.newBuilder().uri(URI.create("https://api.shop.test/v2/orders/" + id)).GET().build();', 'GET /orders/{orderId} address :1'],
    ['A.java', 'String u = String.format("https://api.shop.test/v2/orders/%s/lines", id);\nHttpGet g = new HttpGet(u);', 'GET /orders/{orderId}/lines address :2'],
    ['A.java', 'webClient.post()\n  .uri("https://api.shop.test/v2/orders")\n  .bodyValue(order).retrieve();', 'POST /orders address :2'],
    ['A.kt', 'val order = client.get("https://api.shop.test/v2/orders/$id").body<Order>()', 'GET /orders/{orderId} address :1'],
    ['A.cs', 'var r = await _http.GetFromJsonAsync<Order>($"https://api.shop.test/v2/orders/{id}");', 'GET /orders/{orderId} address :1'],
    ['A.cs', 'await _http.PutAsJsonAsync($"/v2/orders/{order.Id}/lines/{line.No}", line);', 'PUT /orders/{orderId}/lines/{line} address :1'],
    ['A.cs', 'var m = new HttpRequestMessage(HttpMethod.Delete, "https://api.shop.test/v2/orders/" + id);', 'DELETE /orders/{orderId} address :1'],
    ['a.go', 'resp, err := http.Get(fmt.Sprintf("https://api.shop.test/v2/orders/%s", id))', 'GET /orders/{orderId} address :1'],
    ['a.go', 'req, _ := http.NewRequest("DELETE", "https://api.shop.test/v2/orders/"+id, nil)', 'DELETE /orders/{orderId} address :1'],
    ['a.go', 'req, _ := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.shop.test/v2/orders", body)', 'POST /orders address :1'],
    ['a.go', 'u := &url.URL{\n\tScheme: "http",\n\tPath: fmt.Sprintf("%s/v2/orders/%s/lines", c.address, id),\n}\nreturn c.query(u.String())', 'GET /orders/{orderId}/lines address :3'],
    ['a.rb', 'HTTParty.get("https://api.shop.test/v2/orders/#{id}")', 'GET /orders/{orderId} address :1'],
    ['a.php', "<?php\n$r = $this->client->request('DELETE', 'https://api.shop.test/v2/orders/' . $id);", 'DELETE /orders/{orderId} address :2'],
    ['a.php', '<?php\n$r = Http::get("https://api.shop.test/v2/orders/{$order->id}/lines");', 'GET /orders/{orderId}/lines address :2'],
    ['a.swift', 'let url = URL(string: "https://api.shop.test/v2/orders/\\(id)")!\nlet (d, _) = try await URLSession.shared.data(from: url)', 'GET /orders/{orderId} address :2'],
    ['a.rs', 'let r = reqwest::get(format!("https://api.shop.test/v2/orders/{}", id)).await?;', 'GET /orders/{orderId} address :1'],
    ['a.sh', 'curl -s "https://api.shop.test/v2/orders/$ID/lines"', 'GET /orders/{orderId}/lines address :1'],
    ['a.sh', 'curl https://api.shop.test/health\ncurl -X DELETE \\\n  "https://api.shop.test/v2/orders/$1"\ncurl -X POST https://api.shop.test/x', 'DELETE /orders/{orderId} address :3'],
    // a command line needs no quotes, nor for a part of the address
    ['a.sh', 'curl -s https://api.shop.test/v2/orders/42 | jq .', 'GET /orders/{orderId} address :1'],
    ['a.sh', 'curl -d "state=open&by="$WHO \\\n  https://api.shop.test/v2/orders', 'POST /orders address :2'],
    ['a.sh', 'echo "$BODY" | curl -XPUT -d@- https://api.shop.test/v2/orders/"$ID"/lines/$(cat line)', 'PUT /orders/{orderId}/lines/{line} address :1'],
    ['Dockerfile', 'HEALTHCHECK CMD curl -f https://api.shop.test/v2/orders/search || exit 1', 'GET /orders/search address :1'],
    ['Makefile', 'smoke:\n\tcurl -X DELETE https://api.shop.test/v2/orders/$(ID)', 'DELETE /orders/{orderId} address :2'],
    ['a.bat', 'curl https://api.shop.test/v2/orders/%ID%/lines', 'GET /orders/{orderId}/lines address :1'],
    ['a.ps1', 'Invoke-RestMethod https://api.shop.test/v2/orders/$id', 'GET /orders/{orderId} address :1'],
    ['a.html', '<form method="POST" action="https://api.shop.test/v2/orders">', 'POST /orders address :1'],
    ['a.ps1', 'Invoke-RestMethod -Method Delete -Uri "https://api.shop.test/v2/orders/$id"', 'DELETE /orders/{orderId} address :1'],
    ['A.vb', 'Dim r = client.GetAsync("https://api.shop.test/v2/orders/" & id).Result', 'GET /orders/{orderId} address :1'],
    ['a.pls', "req := utl_http.begin_request('https://api.shop.test/v2/orders/' || p_id, 'DELETE');", 'DELETE /orders/{orderId} address :1'],
  ])('%s: %s', async (path, text, expected) => {
    expect(await callsIn(path, text)).toEqual([expected])
  })
})

describe('an address that is put together', () => {
  const SETTINGS = { '.env': 'ORDERS_URL=http://orders:8080\n', 'config/application.yml': 'services:\n  orders:\n    url: http://orders:8080\n    path: /orders/{id}\n  billing:\n    url: http://billing:8080\n' }
  test.each([
    ['a.ts', 'const res = await fetch(`${process.env.ORDERS_URL}/orders/${id}`)', 'GET /orders/{orderId} configured :1'],
    ['a.ts', "const base = process.env.ORDERS_URL ?? 'http://localhost:8080'\nexport const load = (id: string) => fetch(base + '/orders/' + id)", 'GET /orders/{orderId} configured :2'],
    ['a.ts', "class C {\n  constructor(private config: ConfigService) { this.url = config.get<string>('ORDERS_URL') }\n  del(id: string) { return this.http.delete(`${this.url}/orders/${id}`) }\n}", 'DELETE /orders/{orderId} configured :3'],
    ['a.ts', "const http = axios.create({ baseURL: process.env.ORDERS_URL, timeout: 1000 })\nexport const lines = (id) => http.get(`/orders/${id}/lines`)", 'GET /orders/{orderId}/lines configured :2'],
    ['a.ts', "const url = new URL('/orders', process.env.ORDERS_URL)\nawait fetch(url, { method: 'POST' })", 'POST /orders configured :2'],
    ['A.java', 'class A {\n  @Value("${services.orders.url}")\n  private String ordersUrl;\n  Order load(String id) {\n    return rest.getForObject(ordersUrl + "/orders/{id}", Order.class, id);\n  }\n}', 'GET /orders/{orderId} configured :5'],
    ['A.java', 'class A {\n  A(@Value("${services.orders.url}") String base) { this.base = base; }\n  void del(String id) { rest.delete(base + "/orders/" + id); }\n}', 'DELETE /orders/{orderId} configured :3'],
    ['A.java', 'class A {\n  private final String target = env.getProperty("services.orders.path");\n  Order load(String id) { return rest.getForObject(target, Order.class, id); }\n}', 'GET /orders/{orderId} configured :3'],
    ['a.py', 'import os\nBASE = os.environ["ORDERS_URL"]\ndef load(i):\n    return requests.get(f"{BASE}/orders/{i}")', 'GET /orders/{orderId} configured :4'],
    ['a.py', 'def load(i):\n    return requests.get(settings.ORDERS_URL + "/orders/" + str(i))', 'GET /orders/{orderId} configured :2'],
    ['a.go', 'base := os.Getenv("ORDERS_URL")\nresp, err := http.Get(base + "/orders/" + id)', 'GET /orders/{orderId} configured :2'],
    ['A.cs', 'var client = new HttpClient { BaseAddress = new Uri(configuration["Services:Orders:Url"]) };\nvar o = await client.GetAsync($"orders/{id}");', 'GET /orders/{orderId} configured :2'],
    ['a.rb', "url = ENV.fetch('ORDERS_URL')\nRestClient.delete \"#{url}/orders/#{id}\"", 'DELETE /orders/{orderId} configured :2'],
    ['a.php', "<?php\n$base = getenv('ORDERS_URL');\n$r = Http::get($base . '/orders/' . $id);", 'GET /orders/{orderId} configured :3'],
    ['a.kt', 'val base: String = System.getenv("ORDERS_URL")\nval r = client.post("$base/orders") { setBody(o) }', 'POST /orders configured :2'],
  ])('%s: %s', async (path, text, expected) => {
    expect(await callsIn(path, text, SETTINGS)).toEqual([expected])
  })

  test('the setting is named by its key and its line, never by its value', async () => {
    const got = await inFiles({ ...SETTINGS, 'a.ts': 'fetch(`${process.env.ORDERS_URL}/orders/${id}`)' })
    expect(got.calls[0]!.through).toEqual({ key: 'ORDERS_URL', file: '.env', line: 1 })
    expect(JSON.stringify(got)).not.toContain('8080')
  })

  test('a setting that no file of the repository holds is named by its key alone', async () => {
    const got = await inFiles({ 'a.ts': 'fetch(`${process.env.ORDERS_URL}/orders/${id}`)' })
    expect(said(got)).toEqual(['GET /orders/{orderId} configured a.ts:1'])
    expect(got.calls[0]!.through).toEqual({ key: 'ORDERS_URL', file: null, line: null })
  })

  test('of the services in one repository each has its own setting: the nearest one completes the address', async () => {
    const service = (name: string, url: string) => ({
      [`services/${name}/src/main/resources/application.properties`]: `billing.endpoint=${url}\n`,
      [`services/${name}/src/main/java/Config.java`]: '@Configuration\npublic class Config {\n  @Value("${billing.endpoint}")\n  private String billingEndpoint;\n}',
      [`services/${name}/src/main/java/Billing.java`]: 'class Billing {\n  @Value("${billing.endpoint}")\n  private String url;\n  Order load(String id) { return rest.getForObject(url + "/" + id, Order.class); }\n}',
    })
    const got = await inFiles({ ...service('births', '/parcels'), ...service('fire', '/orders'), ...service('tax', '/parcels') })
    expect(got.calls.map(c => `${c.file}:${c.line} ${c.through?.file}`)).toEqual(['services/fire/src/main/java/Billing.java:4 services/fire/src/main/resources/application.properties'])
  })

  test('each service has a file of its addresses under the same name: its own counts', async () => {
    const service = (name: string, address: string) => ({
      [`${name}/addresses.js`]: `export const addresses = {\n  BILLS: process.env.BILLS_PATH || '${address}',\n}`,
      [`${name}/load.js`]: "import { addresses } from './addresses'\nexport const load = id => fetch(addresses.BILLS + '/' + id)",
    })
    expect(said(await inFiles({ ...service('fire', '/v2/orders'), ...service('water', '/v2/parcels') }))).toEqual(['GET /orders/{orderId} configured fire/load.js:2'])
  })

  test('the names of a large repository do not push out those of its last folder', async () => {
    const pages = Object.fromEntries(Array.from({ length: 220 }, (_, n) => [`pages/p${n}.js`, Array.from({ length: 100 }, (_, i) => `const name${i} = '/img/${n}/${i}.png'`).join('\n')]))
    const late = { 'zones/addresses.js': "export const BILLS_PATH = '/v2/orders/'", 'zones/load.js': "import { BILLS_PATH } from './addresses'\nexport const load = id => fetch(BILLS_PATH + id)" }
    expect(said(await inFiles({ ...pages, ...late }))).toEqual(['GET /orders/{orderId} address zones/load.js:2'])
  })

  test('what the code itself takes for a setting that is not set counts before one that is only spelled alike', async () => {
    const program = (address: string) => ({
      'bot/config.js': `const env = {\n  billsPath: process.env.BILL_SERVICE_PATH || '${address}',\n}\nmodule.exports = env`,
      'bot/bills.js': "const config = require('./config')\nexport const load = id => fetch(config.host + '/' + config.billsPath + '/' + id)",
    })
    // no file sets it: the call is where the address is used, and not certain
    expect(said(await inFiles(program('orders')))).toEqual([])
    expect(said(await inFiles(program('v2/orders')))).toEqual(['GET /orders/{orderId} configured bot/bills.js:2'])
    // another service has `bill.service.path`
    const other = { 'water/application.properties': 'bill.service.path=/orders/{id}\n' }
    expect(said(await inFiles({ ...program('/parcels/latest'), ...other }))).toEqual(['GET /orders/{orderId} configured? water/application.properties:1', 'DELETE /orders/{orderId} configured? water/application.properties:1'])
    // the file of the environment has the very key
    expect(said(await inFiles({ ...program('/parcels/latest'), '.env': 'BILL_SERVICE_PATH=/v2/orders\n' }))).toEqual(['GET /orders/{orderId} configured bot/bills.js:2'])
  })

  test.each([
    ['a.py', 'def load(i):\n    return requests.get(os.environ.get("HOST_URL") + os.environ.get("ORDERS_PATH", "/v2/orders") + "/" + str(i))'],
    ['A.java', 'class A {\n  @Value("${shop.orders.path:/v2/orders}")\n  private String path;\n  Order load(String id) { return rest.getForObject(host + path + "/" + id, Order.class); }\n}'],
  ])('the default beside the key: %s', async (path, text) => {
    expect((await callsIn(path, text)).map(c => c.replace(/ :\d+$/, ''))).toEqual(['GET /orders/{orderId} configured'])
  })

  test('a setting of the tests completes the address of a test, and no call of the program', async () => {
    const files = {
      'src/main/java/shop/Doc.java': 'class Doc {\n  String start() { return read(Fields.BASE); }\n}',
      'src/test/java/shop/DocTest.java': 'class DocTest {\n  void t() { rest.getForObject(env.getProperty("orders.url") + "/42", Order.class); }\n}',
      'src/test/resources/example.json': '{\n  "base": "https://api.shop.test/v2/orders/42"\n}',
      'src/test/resources/application.properties': 'orders.url=https://api.shop.test/v2/orders\n',
    }
    const got = await inFiles(files)
    expect(got.calls.map(c => [label(ORDERS, c.route), c.file, c.isTest])).toEqual([['GET /orders/{orderId}', 'src/test/java/shop/DocTest.java', true]])
  })

  test('looks for the tests of some routes, and does not take a call of another route for one of them (#1332)', async () => {
    const files: Record<string, string> = {
      'src/paths.ts': "export const ORDER_PATH = '/orders/'",
      'src/client.ts': "import { ORDER_PATH } from './paths'\nexport const read = (id: string) => fetch(ORDER_PATH + id)\nexport const search = () => fetch('/orders/search')",
      'src/orders.test.ts': "import { ORDER_PATH } from './paths'\ntest('reads', async () => {\n  await request(app).get(ORDER_PATH + id)\n})\ntest('searches', async () => {\n  await request(app).get('/orders/search?q=bag')\n})",
    }
    const route = (path: string) => ORDERS.routes.find(r => r.path === path && r.method === 'get')!
    const testsOf = async (path: string, others: string[] = []) =>
      (await findApiCalls({ files: Object.keys(files), read: async file => files[file] ?? null, testsOf: 1 }, { names: [], servers: [], routes: [path, ...others].map(route) }, [])).calls.map(c => `${c.file}:${c.line}`)
    expect(await testsOf('/orders/search', ['/orders/{orderId}', '/orders'])).toEqual(['src/orders.test.ts:6'])
    expect(await testsOf('/orders/{orderId}', ['/orders/search', '/orders'])).toEqual(['src/orders.test.ts:3'])
    expect(await testsOf('/orders', ['/orders/search', '/orders/{orderId}'])).toEqual([])
  })

  test('a setting named after another service does not make a call sure', async () => {
    expect(await callsIn('a.ts', 'fetch(`${process.env.BILLING_URL}/orders/${id}`)', SETTINGS)).toEqual(['GET /orders/{orderId} configured? :1'])
  })

  test('constants, functions and the client of another file are followed', async () => {
    const got = await inFiles({
      '.env': 'ORDERS_URL=http://orders:8080\n',
      'src/http.ts': "import axios from 'axios'\nexport const http = axios.create({ baseURL: process.env.ORDERS_URL })\n",
      'src/paths.ts': 'export const order = (id: string) => `/orders/${id}`\n',
      'src/orders.ts': "import { http } from './http'\nimport { order } from './paths'\nexport const cancel = (id: string) => http.delete('/orders/' + id)\nexport const load = (id: string) => http.get(order(id))\n",
      'src/config.ts': 'export const config = { ordersUrl: process.env.ORDERS_URL }\n',
      'src/lines.ts': "import { config } from './config'\nexport const lines = (id: string) => fetch(`${config.ordersUrl}/orders/${id}/lines`)\n",
      'src/main/java/Paths.java': 'final class Paths {\n  static final String BY_ID = "/orders/{id}";\n}\n',
      'src/main/java/Loader.java': 'class Loader {\n  Order load(String id) { return rest.getForObject(base + Paths.BY_ID, Order.class, id); }\n  String url(String id) { return base + "/orders/" + id; }\n  void stop(String id) { rest.delete(url(id)); }\n}\n',
    })
    expect(said(got)).toEqual([
      'GET /orders/{orderId} configured src/orders.ts:4',
      'GET /orders/{orderId} address? src/main/java/Loader.java:2',
      'DELETE /orders/{orderId} configured src/orders.ts:3',
      'DELETE /orders/{orderId} address? src/main/java/Loader.java:4',
      'GET /orders/{orderId}/lines configured src/lines.ts:2',
    ])
  })

  test('an address that only a setting holds is named where the setting is', async () => {
    expect(said(await inFiles({ 'deploy/values.yaml': 'env:\n  - name: ORDER_LOOKUP\n    value: http://orders:8080/orders/{id}\n' }))).toEqual(['GET /orders/{orderId} configured? deploy/values.yaml:3', 'DELETE /orders/{orderId} configured? deploy/values.yaml:3'])
  })

  test.each([
    ['service/app.properties', `# who is told\norders.byKind.url= {"PT":"http://orders:8080/orders/{id}","WS":"http://water/parcels","TL":""}\n`, 2],
    ['service/app.yaml', `orders:\n  urls: "{PT:'http://orders:8080/orders/{id}', WS:'http://water/parcels'}"\n`, 2],
    ['service/app.toml', `[orders]\nurls = { pt = "http://orders:8080/orders/{id}", ws = "http://water/parcels" }\n`, 2],
  ])('one setting that holds the addresses of several services: %s', async (path, text, line) => {
    expect(said(await inFiles({ [path]: text }))).toEqual([`GET /orders/{orderId} configured? ${path}:${line}`, `DELETE /orders/{orderId} configured? ${path}:${line}`])
  })
})

/** `if (isFast) url = …; else url = …`, and one request after it: each address is called there, with the method of the request. */
describe('an address that branches choose', () => {
  const request = 'rest.exchange(\n  url,\n  HttpMethod.DELETE, null, Void.class);'
  test.each([
    ['A.java', `class A {\n void a(String id) {\n  String url = "";\n  if (isFast) {\n   url = shop + "/v2/orders/" + id;\n  } else {\n   url = other + "/v2/parcels/" + id;\n  }\n  ${request}\n }\n}`, ['DELETE /orders/{orderId} address :10']],
    ['A.java', `class A {\n void a(String id) {\n  String url;\n  if (isFast)\n   url = shop + "/v2/orders/" + id;\n  else\n   url = other + "/v2/parcels/" + id;\n  ${request}\n }\n}`, ['DELETE /orders/{orderId} address :9']],
    ['a.js', "function send(isAll) {\n let url;\n if (isAll) { url = '/v2/orders'; } else { url = '/v2/parcels'; }\n return fetch(url, { method: 'POST' });\n}", ['POST /orders address :4']],
    ['a.py', 'def send(kind, id):\n    if kind == 1:\n        url = shop + "/v2/orders/" + id\n    else:\n        url = other + "/v2/parcels/" + id\n    return requests.delete(url)', ['DELETE /orders/{orderId} address :6']],
  ])('%s: %s', async (path, text, expected) => {
    expect(await callsIn(path, text)).toEqual(expected)
  })

  test('a value that another one took the place of is not called', async () => {
    expect(await callsIn('A.java', `class A {\n void a(String id) {\n  String url = shop + "/v2/orders/" + id;\n  url = other + "/v2/parcels/" + id;\n  ${request}\n }\n}`)).toEqual(['GET /orders/{orderId} address? :3', 'DELETE /orders/{orderId} address? :3'])
  })

  test('the value of another routine is not taken', async () => {
    const text = `class A {\n void a(String id) {\n  if (x) { url = shop + "/v2/orders/" + id; }\n  rest.getForObject(url, Order.class);\n }\n void b(String id) {\n  if (x) { url = other + "/v2/parcels/" + id; }\n  ${request}\n }\n}`
    expect(await callsIn('A.java', text)).toEqual(['GET /orders/{orderId} address :4'])
  })
})

describe('a client that is written or generated for the API', () => {
  test.each([
    ['OrdersClient.java', '@FeignClient(name = "orders", url = "${services.orders.url}")\npublic interface OrdersClient {\n  @GetMapping("/orders/{id}")\n  Order get(@PathVariable("id") String id);\n  @RequestMapping(method = RequestMethod.DELETE, value = "/orders/{id}")\n  void cancel(@PathVariable String id);\n}', ['GET /orders/{orderId} configured :3', 'DELETE /orders/{orderId} configured :5']],
    ['OrdersClient.java', '@FeignClient(name = "orders", path = "/v2/orders")\npublic interface OrdersClient {\n  @GetMapping("/{id}/lines")\n  List<Line> lines(@PathVariable String id);\n}', ['GET /orders/{orderId}/lines address :3']],
    ['OrdersClient.java', '@HttpExchange("/orders")\ninterface OrdersClient {\n  @GetExchange("/{id}")\n  Order get(@PathVariable String id);\n  @PostExchange\n  Order create(@RequestBody Order o);\n}', ['GET /orders/{orderId} address :3', 'POST /orders address :5']],
    ['OrdersClient.java', '@Path("/orders")\n@RegisterRestClient(configKey = "orders-api")\npublic interface OrdersClient {\n  @GET\n  @Path("/{id}")\n  Order get(@PathParam("id") String id);\n  @DELETE @Path("/{id}") void cancel(@PathParam("id") String id);\n}', ['GET /orders/{orderId} address :5', 'DELETE /orders/{orderId} address :7']],
    ['OrdersApi.kt', 'import retrofit2.http.GET\ninterface OrdersApi {\n  @GET("orders/{id}")\n  suspend fun order(@Path("id") id: String): Order\n  @DELETE("orders/{id}") suspend fun cancel(@Path("id") id: String)\n}', ['GET /orders/{orderId} address :3', 'DELETE /orders/{orderId} address :5']],
    ['IOrdersApi.cs', 'using Refit;\npublic interface IOrdersApi {\n  [Get("/orders/{id}")]\n  Task<Order> GetOrder(string id);\n  [Post("/orders")]\n  Task<Order> Create([Body] Order order);\n}', ['GET /orders/{orderId} address :3', 'POST /orders address :5']],
    ['OrdersClient.java', 'interface OrdersClient {\n  @RequestLine("GET /orders/{id}")\n  Order get(@Param("id") String id);\n}', ['GET /orders/{orderId} address :2']],
    ['orders.ts', "import createClient from 'openapi-fetch'\nconst client = createClient<paths>({ baseUrl: 'https://api.shop.test/v2' })\nconst { data } = await client.GET('/orders/{orderId}', { params: { path: { orderId } } })", ['GET /orders/{orderId} address :3']],
  ])('%s: %s', async (path, text, expected) => {
    expect((await callsIn(path, text)).sort()).toEqual([...expected].sort())
  })

  const GENERATED = `/**
 * Orders API
 * NOTE: This class is auto generated by OpenAPI Generator (https://openapi-generator.tech).
 * Do not edit the class manually.
 */
export class OrdersApi extends BaseAPI {
  public getOrder(orderId: string) {
    const localVarPath = '/orders/{orderId}'.replace('{orderId}', encodeURIComponent(orderId))
    return this.request({ path: localVarPath, method: 'GET' })
  }
}`

  test('who calls a generated client is the caller, not the client', async () => {
    const got = await inFiles({
      'src/generated/api/OrdersApi.ts': GENERATED,
      'src/invoice.ts': "import { OrdersApi } from './generated/api/OrdersApi'\nconst orders = new OrdersApi()\nexport async function invoice(id: string) {\n  const o = await orders.getOrder(id)\n  return o.total\n}\n",
      'src/store.ts': 'class Store { getOrder(id: string) { return this.cache.getOrder(id) } }\n',
    })
    expect(said(got)).toEqual(['GET /orders/{orderId} generated src/invoice.ts:4'])
    expect(got.calls[0]!.routine).toBe('invoice')
  })

  describe('a generated client with several classes that have a method of the same name (#1303)', () => {
    /** The routes of a registry of records, with the operation ids its own description has. */
    const REGISTRY: ApiDescription = {
      names: ['Registry of the data portal', 'registry.openapi'],
      servers: ['/v0/registry'],
      routes: [
        { method: 'get', path: '/records', operationId: 'getAll' },
        { method: 'get', path: '/records/{id}', operationId: 'getById' },
        { method: 'get', path: '/records/{id}/history', operationId: 'history' },
      ],
    }
    const method = (name: string, parameters: string, path: string) =>
      `    /**\n     * ${name}\n     * @param ifMatch Only when the object has this version. A class is not named here.\n     */\n    public ${name}(\n        ${parameters}\n    ): Promise<{ response: Response; body: any }> {\n        const localVarPath =\n            this.basePath +\n            "${path}"${path.includes('{') ? '.replace("{" + "id" + "}", String(id))' : ''};\n        let queryParameters: any = {};\n        if (xMagdaTenantId === null) {\n            throw new Error("Required parameter xMagdaTenantId was null or undefined when calling ${name}.");\n        }\n        return this.send(localVarPath, queryParameters);\n    }\n`
    const CLIENT = [
      '/**\n * Registry\n * NOTE: This class is auto generated by the swagger code generator program.\n * Do not edit the class manually.\n */',
      'export class Record {\n    id: string;\n}',
      `export class AspectDefinitionsApi {\n${method('getAll', 'xMagdaTenantId: number', '/aspects')}${method('getById', 'xMagdaTenantId: number, id: string', '/aspects/{id}')}}`,
      `export class RecordAspectsApi {\n${method('getById', 'xMagdaTenantId: number, recordId: string, aspectId: string', '/records/{recordId}/aspects/{aspectId}')}}`,
      `export class RecordHistoryApi {\n${method('history', 'xMagdaTenantId: number, recordId: string', '/records/{recordId}/history')}}`,
      `export class RecordsApi {\n${method('getAll', 'xMagdaTenantId: number', '/records')}${method('getById', 'xMagdaTenantId: number, id: string', '/records/{id}')}}`,
      `export class WebHooksApi {\n${method('getAll', 'xMagdaSession: string', '/hooks')}${method('getById', 'id: string', '/hooks/{id}')}}`,
    ].join('\n\n')
    const files = {
      'common/src/generated/registry/api.ts': CLIENT,
      'common/src/registry/RegistryClient.ts': [
        "import { AspectDefinitionsApi, RecordsApi, RecordAspectsApi, RecordHistoryApi, WebHooksApi } from '../generated/registry/api'",
        'export class RegistryClient {',
        '  records() { return this.recordsApi.getAll(this.tenantId) }',
        '  record(id: string) { return this.recordsApi.getById(this.tenantId, id) }',
        '  events(id: string) { return this.recordHistoryApi.history(this.tenantId, id) }',
        '  aspects() { return this.aspectDefinitionsApi.getAll(this.tenantId) }',
        '  aspect(id: string, aspect: string) { return this.recordAspectsApi.getById(this.tenantId, id, aspect) }',
        '  hooks() { return this.webHooksApi.getAll(this.jwt) }',
        '  hook(id: string) {',
        '    return this.webHooksApi',
        '      .getById(encodeURIComponent(id), this.jwt)',
        '  }',
        '}',
      ].join('\n'),
      'web/src/WorkspacePage.tsx': "import { config } from '../api-clients/config'\nexport function chips() {\n  const ids = new URLSearchParams(window.location.search).getAll('id')\n  return ids\n}\n",
      'registry/src/main/scala/registry/AspectsServiceRO.scala':
        'package registry\nimport au.csiro.data61.magda.client.AuthDecisionReqConfig\nimport io.swagger.annotations.Api\nclass AspectsServiceRO {\n  def all = DB readOnly { session =>\n    AspectPersistence.getAll(tenantId, authDecision)(session)\n  }\n  def records = recordPersistence.getAll(tenantId, authDecision)\n  def one = HookPersistence.getById(id, authDecision)\n}\n',
    }

    test('only a call on the class for the route is a call of it, and it is certain', async () => {
      const got = await inFiles(files, REGISTRY)
      expect(said(got, REGISTRY)).toEqual([
        'GET /records generated common/src/registry/RegistryClient.ts:3',
        'GET /records/{id} generated common/src/registry/RegistryClient.ts:4',
        'GET /records/{id}/history generated common/src/registry/RegistryClient.ts:5',
      ])
    })

    test('a client under a name that says no class is only perhaps a call, and what is no client is none', async () => {
      const got = await inFiles(
        {
          'common/src/generated/registry/api.ts': CLIENT,
          'web/src/load.ts': "import { registryClient, api, rows } from './api-clients'\nexport const load = () => registryClient.getAll(tenant)\nexport const other = () => api.getAll(tenant)\nexport const none = () => rows.getAll(tenant)\n",
        },
        REGISTRY,
      )
      expect(said(got, REGISTRY)).toEqual(['GET /records generated? web/src/load.ts:2', 'GET /records generated? web/src/load.ts:3'])
    })

    test('where only one class has the method, a receiver that is no client is at most perhaps a call', async () => {
      const one = [CLIENT.split('\n\n')[0], `export class RecordsApi {\n${method('getAll', 'xMagdaTenantId: number', '/records')}}`].join('\n\n')
      const got = await inFiles(
        {
          'common/src/generated/registry/api.ts': one,
          'web/src/page.ts': "import { api } from './api-clients'\nexport const chips = () => new URLSearchParams(window.location.search).getAll('id')\nexport const records = () => api.getAll(tenant)\n",
        },
        REGISTRY,
      )
      expect(said(got, REGISTRY)).toEqual(['GET /records generated web/src/page.ts:3', 'GET /records generated? web/src/page.ts:2'])
    })
  })

  test('an address with one word of a route, a word where it has a value and a value where it has a word is not that route (#1303)', async () => {
    const api: ApiDescription = {
      names: ['Registry of the data portal'],
      servers: ['/v0/registry'],
      routes: [
        { method: 'get', path: '/records/{id}', operationId: null },
        { method: 'get', path: '/records/{id}/history', operationId: null },
        { method: 'get', path: '/records/{id}/end-date', operationId: null },
      ],
    }
    const of = (text: string) => callsIn('a.ts', text, {}, api)
    // another route of the same server, which this description does not have
    expect(await of('const r = await fetch(`/v0/registry/records/inFull/${id}`)')).toEqual([])
    expect(await of('const r = await fetch(`/v0/registry/records/aspects/${aspectId}`)')).toEqual([])
    // the value first, then a word that the code does not say: perhaps one of them
    expect((await of('const r = await fetch(`/v0/registry/records/${id}/${what}`)')).sort()).toEqual(['GET /records/{id}/end-date address? :1', 'GET /records/{id}/history address? :1'])
    expect(await of('const r = await fetch(`/v0/registry/records/${id}/history`)')).toEqual(['GET /records/{id}/history address :1'])
    expect(await of("const r = await fetch('/v0/registry/records/42')")).toEqual(['GET /records/{id} address :1'])
  })

  test('a remote procedure of the same name is none, though a tool wrote its client and the caller calls that a client', async () => {
    const api: ApiDescription = { names: ['Metrics API'], servers: ['/v2'], routes: [{ method: 'post', path: '/push', operationId: 'push' }, { method: 'get', path: '/labels', operationId: 'labelNames' }] }
    const got = await inFiles(
      {
        'pkg/ingester.pb.go': '// Code generated by protoc-gen-gogo. DO NOT EDIT.\n// source: ingester.proto\ntype R struct { Labels []string `json:"labels"` }\nfunc (c *ingesterClient) Push(ctx context.Context, in *R) (*R, error) { return c.cc.Invoke(ctx, "/shop.Ingester/push", in) }\nfunc (c *ingesterClient) LabelNames(ctx context.Context, in *R) (*R, error) {}\n',
        'pkg/distributor.go': 'import "shop.test/pkg/client"\nfunc (d *D) send() {\n\td.ingesterClient.Push(ctx, req)\n\td.ingesterClient.LabelNames(ctx, req)\n\tpprof.Do(ctx, pprof.LabelNames("user", id))\n}\n',
        'pkg/remote.go': 'import "shop.test/metricsclient"\nfunc read() {\n\tmetricsClient.LabelNames(ctx)\n}\n',
      },
      api,
    )
    expect(said(got, api)).toEqual(['GET /labels generated pkg/remote.go:3'])
  })

  test('a generated file that has the name of an operation and not its address is no client of the API', async () => {
    const got = await inFiles({
      'src/generated/cache.ts': "/* eslint-disable */\n// This file is auto generated by a tool. Do not edit this file.\nexport const keys = ['orders']\nexport function getOrder(id) { return read('orders', id) }\n",
      'src/page.ts': "import { getOrder } from './api-cache'\nconst o = store.getOrder(id)\n",
    })
    expect(said(got)).toEqual([])
  })

  test('a method whose parameters stand on several lines is the caller, not the one before it, and a call over several lines is none', async () => {
    const got = await inFiles({
      'src/gateway.ts': `export const gateway = () => ({
  async list(user: string) {
    return request({ url: '/orders', method: 'GET', user })
  },
  async create({
    user,
    ...order
  }: Order & { user: string }) {
    track(
      user,
    )
    return request({ url: '/orders', method: 'POST', body: order })
  },

  lines(
    orderId: string,
    at: Date,
  ): Promise<Line[]> {
    return request({ url: \`/orders/\${orderId}/lines\`, method: 'GET' })
  },
})
`,
    })
    expect(got.calls.map(c => `${c.line} ${c.routine}`)).toEqual(['3 list', '12 create', '19 lines'])
  })

  test.each([
    ['A.java', 'import com.shop.orders.client.OrdersApi;\nclass A {\n  Order load(String id) { return ordersApi.getOrderWithHttpInfo(id).getData(); }\n}', ['GET /orders/{orderId} generated :3']],
    ['a.py', 'from orders_client import OrdersApi\ndef load(i):\n    return orders_api.get_order(i)', ['GET /orders/{orderId} generated :3']],
    ['A.cs', 'using Shop.Orders.Client;\nvar o = await _ordersClient.GetOrderAsync(id);', ['GET /orders/{orderId} generated :2']],
    ['a.php', '<?php\nuse Shop\\OrdersClient\\OrdersApi;\n$o = $ordersApi->getOrder($id);', ['GET /orders/{orderId} generated :3']],
    // the method is handed on, and something else calls it
    ['A.tsx', "import { api } from './client'\nconst { isLoading } = useApi(\n  api.orders.getOrder,\n  { orderId },\n)", ['GET /orders/{orderId} generated :3']],
    ['a.ts', "import { OrdersApi } from '@shop/orders-client'\nconst load = ordersApi.getOrder\nexport const all = (ids: string[]) => ids.map(load)", ['GET /orders/{orderId} generated :2']],
    ['A.java', 'import com.shop.orders.client.OrdersApi;\nclass A {\n  List<Order> all(List<String> ids) { return ids.stream().map(ordersApi::getOrder).toList(); }\n}', ['GET /orders/{orderId} generated :3']],
    ['a.ts', "import { shop } from './api'\nconst { getOrder } = props\nrow(order.getOrder, props.getOrder, getOrder)", []],
    // no operationId: openapi-generator makes a name from the path
    ['a.ts', "import { OrdersApi } from '@shop/orders-client'\nawait ordersApi.ordersOrderIdLinesLinePut(id, line, body)", ['PUT /orders/{orderId}/lines/{line} generated :2']],
    // a method of the same name that belongs to something else
    ['a.ts', 'const o = repository.getOrder(id)\nconst p = this.orderService.getOrder(id)', []],
    ['A.java', 'class OrderController {\n  Order get(String id) { return orderRepository.getOrder(id); }\n}', []],
  ])('%s: %s', async (path, text, expected) => {
    expect(await callsIn(path, text)).toEqual(expected)
  })
})

describe('what is no call', () => {
  test('who may call the server\'s own routes', async () => {
    const rules = (use: string) => `class SecurityConfig {\n  String orders = "/v2/orders";\n  void configure(HttpSecurity http) {\n    http.authorizeRequests()\n      ${use};\n  }\n}`
    expect(await callsIn('SecurityConfig.java', rules('.antMatchers(HttpMethod.POST, orders).hasAnyRole("ADMIN")'))).toEqual([])
    expect(await callsIn('SecurityConfig.java', rules('.requestMatchers(orders).permitAll()'))).toEqual([])
    // a request in the same file is one all the same
    expect(await callsIn('SecurityConfig.java', rules('.requestMatchers(orders).permitAll();\n    rest.postForObject(shop + orders, order, Order.class)'))).toEqual(['POST /orders address :6'])
  })

  test('requests that a program wrote down in JSON', async () => {
    const trace = (n: number) => `{ "key": "http.url", "value": "http://orders:8080/v2/orders/${n}", "endpoint": { "port": 8080 } }`
    expect(await callsIn('traces/one.json', `[\n${[1, 2].map(trace).join(',\n')}\n]`)).toEqual([])
    expect(await callsIn('traces/many.json', `{ "spans": [\n${Array.from({ length: 60 }, (_, n) => trace(n)).join(',\n')}\n] }`)).toEqual([])
    // the settings of a gateway have a list too, each with a key of its own
    const routes = '{\n  "routes": [\n    { "port": 1, "name": "a" },\n    { "orders": "http://orders:8080/v2/orders/search" }\n  ]\n}'
    expect((await inFiles({ 'gateway.json': routes })).calls.map(c => c.through?.key)).toEqual(['routes.orders'])
  })

  test.each([
    ['server.js', "app.get('/orders/:id', (req, res) => res.json(find(req.params.id)))\nrouter.delete('/orders/:id', cancel)"],
    ['server.js', "app.get('/orders', list)\napp.route('/orders/search').get(search)"],
    ['server.ts', "fastify.route({ method: 'GET', url: '/orders/:id', handler: load })"],
    ['orders.controller.ts', "@Controller('orders')\nexport class OrdersController {\n  @Get('/orders/search') search() {}\n  @Delete('/orders/:id') cancel() {}\n}"],
    ['OrderController.java', '@RestController\nclass OrderController {\n  @GetMapping("/orders/{id}") Order get(@PathVariable String id) { return s.find(id); }\n  @DeleteMapping("/orders/{id}") void del(@PathVariable String id) {}\n}'],
    ['OrderResource.java', '@Path("/orders")\npublic class OrderResource {\n  @GET @Path("/orders/{id}") public Order get(@PathParam("id") String id) { return null; }\n}'],
    ['OrdersController.cs', '[ApiController]\npublic class OrdersController : ControllerBase {\n  [HttpGet("/orders/{id}")]\n  public Order Get(string id) => _s.Find(id);\n}'],
    ['Program.cs', 'app.MapGet("/orders/{id}", (string id) => store.Find(id));\napp.MapDelete("/orders/{id}", Cancel);'],
    ['main.go', 'mux.HandleFunc("GET /orders/{id}", h.get)\nr.DELETE("/orders/:id", h.cancel)\nhttp.HandleFunc("/orders/search", func(w http.ResponseWriter, r *http.Request) {})'],
    ['main.go', 'router.Path(path.Join(prefix, "/orders/search")).Methods("GET", "POST").Handler(search)\nrouter.PathPrefix("/v2/orders").Handler(orders)'],
    ['api.go', 'a.RegisterRoute(path.Join(a.cfg.Prefix, "/orders/search"), hf, true, "GET")\na.RegisterRoute("/v2/orders", create(a.cfg.wrap(d), total), true, "POST")'],
    ['architecture.html', '<script>const parts = [{ name: "Orders", endpoints: ["GET /v2/orders/search", "gRPC Orders.Load"] }]</script>'],
    ['app.py', '@app.route("/orders/<id>", methods=["GET"])\ndef get(id): ...\n@router.delete("/orders/{id}")\ndef cancel(id): ...'],
    ['urls.py', 'urlpatterns = [path("orders/<int:id>/lines", views.lines), re_path(r"^orders/search$", views.search)]'],
    ['routes.rb', "get '/orders/search', to: 'orders#search'\ndelete '/orders/:id' => 'orders#destroy'"],
    ['web.php', "<?php\nRoute::get('/orders/{id}', [OrderController::class, 'show']);"],
    ['main.rs', '#[get("/orders/{id}")]\nasync fn get(id: Path<String>) -> impl Responder {}'],
    ['App.tsx', "<Route path=\"/orders/:id\" element={<Order />} />\nconst go = () => navigate(`/orders/${id}`)\nrouter.push('/orders/search')\n<Link to={`/orders/${id}`}>Open</Link>"],
    ['routes.ts', "export const routes = [{ path: '/orders/search', component: Search }]"],
    ['a.html', '<form action="/orders/search"><input name="q"></form><form method="post"></form>'],
    ['a.sh', 'cp -r $OUT/orders/42 /tmp\necho https://api.shop.test/v2/orders/42\nmkdir -p "$DIR"/orders'],
    ['a.ts', "log.info('/orders/search is slow')\nlogger.warn(`https://api.shop.test/v2/orders/${id} failed`)\nif (url.startsWith('/orders')) skip()"],
    ['a.ts', "// fetch('https://api.shop.test/v2/orders/42')\n/* axios.get('/v2/orders/search') */"],
    ['a.py', '# requests.get("https://api.shop.test/v2/orders/42")\nx = 1'],
    ['Security.java', 'http.authorizeRequests().antMatchers("/orders/**").hasRole("X").requestMatchers("/orders/search").permitAll();'],
    ['a.ts', "await fetch('https://api.other.test/v2/customers/1')\nawait fetch('https://api.stripe.com/v1/orders/' + id)"],
    ['a.ts', "await fetch(`/customers/${c}/orders/${id}`)"],
    ['README.md', "`fetch('https://api.shop.test/v2/orders/42')`"],
    // a route in the note of a procedure and in a list of them, the address of a database, a folder of a build
    ['router.ts', "const cancel = procedure.meta({ openapi: { summary: 'Cancel', method: 'DELETE', path: '/orders/{id}', tags: ['orders'] } }).mutation(run)"],
    ['routes.ts', "export const search = { ...defaults, meta: { method: 'GET', path: '/orders/search', auth: true } }"],
    ['environment.ts', "export const env = { ordersUrl: 'postgres://shop:none@localhost:5432/orders/search' }"],
    ['build.ts', "export default { outputPath: '/orders/search' }"],
  ])('%s: %s', async (path, text) => {
    expect(await callsIn(path, text)).toEqual([])
  })

  test('the start of an address that only the command line or the load generator has makes a call a guess', async () => {
    expect(await callsIn('a.sh', 'curl $BASE/orders/42')).toEqual(['GET /orders/{orderId} address? :1'])
    expect(await callsIn('a.sh', 'curl --data=@o.json "$BASE"/orders')).toEqual(['POST /orders address? :1'])
    expect(await callsIn('a.lua', 'request = function()\n  local path = url .. "/orders/" .. id\n  return wrk.format("DELETE", path, headers)\nend')).toEqual(['DELETE /orders/{orderId} address? :3'])
  })

  test('a form that is posted is a call, whatever the order of its members', async () => {
    expect(await callsIn('a.html', '<form action="/v2/orders" id="new" method="post">')).toEqual(['POST /orders address :1'])
    expect(await callsIn('a.html', '<form method="POST"\n  action="orders">')).toEqual([])
    expect(await callsIn('a.html', '<form><button formmethod="post" formaction="/v2/orders">Send</button></form>')).toEqual(['POST /orders address :1'])
  })

  test('the program that a container starts is no address, though it has the name of a route', async () => {
    const orders = { 'charts/orders/values.yaml': 'container:\n  command: ./orders\n  image: shop/orders\n', 'compose.yml': 'services:\n  orders:\n    command: ../bin/orders\n' }
    expect(said(await inFiles(orders))).toEqual([])
  })

  test('a word without a slash is an address only where a request takes it, not where a page or a store is asked for something', async () => {
    const lines = [
      "const link = httpLink({ url: '/v2/orders' })",
      "await expect(canvas.getByTestId('orders')).toHaveValue('')",
      "read(getKey(store, 'orders'))",
      "client.get('orders')",
    ]
    const found = await callsIn('a.ts', lines.join('\n'))
    expect([...new Set(found.map(one => one.split(':').at(-1)))]).toEqual(['4', '1'])
  })

  test('the path of a file is no address, and what a dictionary holds is not asked of an API, though a route has the name', async () => {
    const python = [
      'user = context.get("orders", cfg.CONF.system_user.user)',
      'orders = request.args.get("orders")',
      'target = os.path.join(pack_base_path, "orders")',
      'wf_file_path = os.path.join(pack_base_path, "orders", entry_point)',
      'meta = loader.load_meta_file(wf_file_path)',
      'wf_meta_file_path = "%s/orders/%s" % (root, name)',
      'meta = loader.load_meta_file(wf_meta_file_path)',
      'with open(os.path.join(root, "orders/search"), "r") as f:',
      'order_file_path = "%s/orders/search" % root',
      'LOG.info("Listening to %s", urlparse.urljoin(self._base_url, "/orders/search"))',
      'op = "POST /orders/"',
      'raise PermissionDenied(op)',
    ]
    expect(await callsIn('a.py', python.join('\n'))).toEqual([])
    expect(await callsIn('a.ts', "load(path.join(__dirname, 'orders'))\nconst srcDirPath = root + '/orders/search'\nredisCache.get('orders')\nseen.delete('orders')")).toEqual([])
    // a client is asked for the word, and some join addresses as if they were files
    expect(await callsIn('a.py', 'self.client.get("orders")\nrequests.get(os.path.join(BASE_URL, "orders", "search"))')).toEqual(['GET /orders address? :1', 'GET /orders/search address? :2'])
  })

  test('a name after `else:` is that name, and no value of the kind `else`', async () => {
    const lines = ['def load(i):', '    if i is None:', '        url = "/v2/orders/search"', '    else:', '        url = "/v2/orders/" + i', '    return self.client.get(url)']
    expect((await callsIn('a.py', lines.join('\n'))).sort()).toEqual(['GET /orders/search address :6', 'GET /orders/{orderId} address :6'])
  })

  test('a request that Node.js sends has a method and a path as well, and is one', async () => {
    expect(await callsIn('a.js', "https.request({ hostname: 'api.shop.test', method: 'DELETE', path: '/v2/orders/' + id }, done).end()")).toEqual(['DELETE /orders/{orderId} address :1'])
  })

  test('the description of the API itself is none', async () => {
    expect(said(await inFiles({ 'api/orders.openapi.yaml': 'openapi: 3.1.0\npaths:\n  /orders/{orderId}:\n    get: {}\n', 'api.yml': 'openapi: 3.0.0\nservers:\n  - url: /orders/search\n' }))).toEqual([])
  })

  test('a test is told apart', async () => {
    const got = await inFiles({ 'src/orders.test.ts': "await fetch('https://api.shop.test/v2/orders/42')", 'src/orders.ts': "await fetch('https://api.shop.test/v2/orders/42')" })
    expect(got.calls.map(c => [c.file, c.isTest])).toEqual([['src/orders.ts', false], ['src/orders.test.ts', true]])
  })
})

describe('a contract that names no server, as a build writes it (#1317)', () => {
  const BUILT: ApiDescription = { names: ['Shop - Orders HTTP API', 'Orders.API.json'], servers: [], routes: ORDERS.routes.map(r => ({ ...r, path: `/api${r.path}`, operationId: null })) }
  const service = (address: string) => `class C(HttpClient http) {\n  ${address.includes('{root}') ? 'readonly string root = "api/orders/"' : ''};\n  Task<Order> One(int id) {\n    var uri = $"${address}";\n    return http.GetFromJsonAsync<Order>(uri);\n  }\n}`
  test.each([
    // the caller is named after the API, and its address is the whole route
    ['src/Services/OrderService.cs', '{root}{id}', 'GET /api/orders/{orderId} address :5'],
    ['src/Services/OrderService.cs', '{gateway}/{root}{id}', 'GET /api/orders/{orderId} address :5'],
    // any other caller can mean another API with a route of the same name
    ['src/Services/PageService.cs', '{root}{id}', 'GET /api/orders/{orderId} address? :5'],
    // so can one that names a host of its own, and one in other capitals
    ['src/Services/OrderService.cs', 'https://partner.example.test/{root}{id}', 'GET /api/orders/{orderId} address? :5'],
    ['src/Services/OrderService.cs', 'api/Orders/{id}', 'GET /api/orders/{orderId} address? :5'],
  ])('%s: %s', async (path, address, call) => {
    expect(await callsIn(path, service(address), {}, BUILT)).toEqual([call])
  })

  test('an address that is put together in a constant is listed once, where the request is sent', async () => {
    expect(await callsIn('OrderService.cs', 'class C {\n  const string Root = "api/orders";\n  Task<Order> One(int id) {\n    var uri = Uris.CombineUri(_settings.Gateway, $"{Root}/{id}?{Version}");\n    return _http.GetAsync<Order>(uri);\n  }\n}', {}, BUILT)).toEqual(['GET /api/orders/{orderId} address :5'])
  })
})

describe('a constant, a small function and a gateway (#1313)', () => {
  test('a constant that is named in a text alone', async () => {
    expect(await callsIn('a.ts', "const ROOT = 'https://api.shop.test/v2/orders'\nexport const one = (id: string) => fetch(`${ROOT}/${id}`)\nexport const lines = (id: string) => fetch(`${ROOT}//${id}/lines?all=1`)")).toEqual(['GET /orders/{orderId} address :2', 'GET /orders/{orderId}/lines address :3'])
    expect(await callsIn('Orders.cs', 'class OrdersClient {\n  private const string Root = "v2/orders";\n  Task<Order> Get(int id) {\n    var uri = Uris.CombineUri(_settings.Gateway,\n      $"{Root}/{id}?{Version}");\n    return _http.GetAsync<Order>(uri);\n  }\n}')).toEqual(['GET /orders/{orderId} address :6'])
  })

  test.each([
    ['A.cs', 'class A {\n  readonly string root = "v2/";\n  static string Uri(string start, int page, int[]? kinds) {\n    var filter = "";\n    if (kinds != null) { filter = string.Join(",", kinds); }\n    return $"{start}orders?kinds={filter}&page={page}";\n  }\n  Task<Orders> List(int page) {\n    var uri = Uri(root, page, null);\n    return http.GetFromJsonAsync<Orders>(uri);\n  }\n}', 'GET /orders address :10'],
    ['A.java', 'class A {\n  String uri(final String start, String id) {\n    log.info("one order");\n    return start + "/orders/" + id;\n  }\n  Order get(String id) {\n    return rest.getForObject(uri("https://api.shop.test/v2", id), Order.class);\n  }\n}', 'GET /orders/{orderId} address :7'],
    ['a.ts', "function uri(start: string, id = 'x'): string {\n  if (!start) throw new Error('no start')\n  return `${start}/orders/${id}`\n}\nfetch(uri('https://api.shop.test/v2', id))", 'GET /orders/{orderId} address :5'],
    ['b.ts', "const uri = async (start: string, id: string) => {\n  await ready()\n  return `${start}/orders/${id}`\n}\nfetch(await uri('https://api.shop.test/v2', id))", 'GET /orders/{orderId} address :5'],
    ['c.ts', "const uri = (start: string, id: string) => `${start}/orders/${id}`\nfetch(uri('https://api.shop.test/v2', id))", 'GET /orders/{orderId} address :2'],
    ['a.py', 'def uri(start: str, order=None):\n    """One order."""\n    if order is None:\n        return start\n    order = str(order)\n    return f"{start}/orders/{order}"\n\n\nrequests.get(uri("https://api.shop.test/v2", 7))', 'GET /orders/{orderId} address :9'],
    ['b.py', 'class Orders:\n    def uri(self, start, order):\n        order = str(order)\n        return start + "/orders/" + order\n\n    def one(self, order):\n        return requests.get(self.uri("https://api.shop.test/v2", order))', 'GET /orders/{orderId} address :7'],
    ['a.go', 'func uri(start string, id string) string {\n\tid = url.PathEscape(id)\n\treturn start + "/orders/" + id\n}\n\nfunc one(id string) {\n\thttp.Get(uri("https://api.shop.test/v2", id))\n}', 'GET /orders/{orderId} address :7'],
    ['A.kt', 'class A {\n  private fun uri(start: String, id: String): String = "$start/orders/$id"\n  fun one(id: String) = client.get(uri("https://api.shop.test/v2", id))\n}', 'GET /orders/{orderId} address :3'],
    ['B.cs', 'class B {\n  private string Start => "https://api.shop.test/v2";\n  private static string Uri(string start, int id) => $"{start}/orders/{id}";\n  Task<Order> One(int id) => http.GetFromJsonAsync<Order>(Uri(Start, id));\n}', 'GET /orders/{orderId} address :4'],
  ])('a function gives the address from what it is called with, whatever stands before its return: %s', async (path, text, call) => {
    expect(await callsIn(path, text)).toEqual([call])
  })

  test('a return in a branch or in a function within says nothing of the function around it', async () => {
    expect(await callsIn('a.ts', "function uri(start: string) {\n  if (isOld) {\n    return start + '/v2/orders'\n  }\n  return start + '/v2/parcels'\n}\nfetch(uri(base))")).toEqual([])
    expect(await callsIn('a.ts', "function uri(start: string) {\n  const other = names.map(function (n) { return '/v2/orders' })\n  return start + '/v2/parcels'\n}\nfetch(uri(base))")).toEqual([])
    expect(await callsIn('a.py', 'def uri(start):\n    if old:\n        return start + "/v2/orders"\n    return start + "/v2/parcels"\n\nrequests.get(uri(base))')).toEqual([])
  })

  test('capitals that differ make a guess of a call; the route written the same way counts first', async () => {
    expect(await callsIn('A.cs', 'var a = await http.GetFromJsonAsync<Order[]>("https://api.shop.test/v2/Orders");')).toEqual(['GET /orders address? :1'])
    const api = { ...ORDERS, routes: [...ORDERS.routes, { method: 'get', path: '/Orders', operationId: null }] }
    expect(await callsIn('a.ts', "fetch('https://api.shop.test/v2/orders')\nfetch('https://api.shop.test/v2/Orders')", {}, api)).toEqual(['GET /orders address :1', 'GET /Orders address :2'])
  })

  test('an address with a host from elsewhere that a function gives back is one when it says enough', async () => {
    expect(await callsIn('Pictures.cs', 'class Pictures {\n  public string Lines(int id) => $"{Program.Host}api/v2/orders/{id}/lines?x=1";\n}')).toEqual(['GET /orders/{orderId}/lines address? :2'])
    // one word behind a value is a folder, a key or a topic as well
    expect(await callsIn('a.ts', "export const place = (root: string) => root + '/orders'")).toEqual([])
  })

  test('a gateway hands a route on; what follows a star is no route', async () => {
    expect(await callsIn('Program.cs', 'app.MapForwarder("/lines/{id}", "https+http://orders", "/v2/orders/{id}/lines");')).toEqual(['GET /orders/{orderId}/lines address :1'])
    expect(await callsIn('Program.cs', 'yarp.AddRoute("/v2/orders/{id}/lines", orders);\nyarp.AddRoute("/v2/{*any}", orders);\nyarp.AddRoute("/v2/{**rest}", orders);')).toEqual(['GET /orders/{orderId}/lines address :1'])
  })

  test('a word is no number: where the route takes one, the address is of another route', async () => {
    const numbers = { ...ORDERS, routes: ORDERS.routes.filter(r => !r.path.endsWith('/search')).map(r => ({ ...r, numbers: ['orderId'] })) }
    const text = "fetch('/v2/orders/newest')\nfetch('/v2/orders/42')\nfetch(`/v2/orders/${id}`)\nfetch('/v2/orders/{id}')"
    expect(await callsIn('a.ts', text, {}, numbers)).toEqual(['GET /orders/{orderId} address :2', 'GET /orders/{orderId} address :3', 'GET /orders/{orderId} address :4'])
    // a parameter of any text can be the word
    expect(await callsIn('a.ts', text, {}, { ...ORDERS, routes: numbers.routes.map(({ numbers: _, ...r }) => r) })).toContain('GET /orders/{orderId} address? :1')
  })

  test('a value that is filled in later is not left out of the address', async () => {
    expect(await callsIn('a.ts', "let id = ''\nconst order = () => `https://api.shop.test/v2/orders/${id}`\nload(async () => { id = await newest() })\nfetch(`${order()}/lines`)")).toEqual(['GET /orders/{orderId}/lines address :4'])
  })

  test('names that lead to names without end are not followed for ever', async () => {
    const sums = Array.from({ length: 7 }, (_, i) => `const a${i} = ${Array.from({ length: 40 }, () => `a${i + 1}`).join(' + ')}`).join('\n')
    const from = performance.now()
    await callsIn('a.ts', `${sums}\nconst a7 = '/v2/orders'\nfetch(a0 + '/orders/1')`)
    expect(performance.now() - from).toBeLessThan(5_000)
  }, 20_000)
})

describe('an address that calls on a client put together', () => {
  test.each([
    ['a.ts', "return REST('/orders')\n  .path(id, 'lines', line)\n  .query({ all })\n  .put(body)\n  .then(() => this.refresh())", ['PUT /orders/{orderId}/lines/{line} address? :1']],
    ['a.ts', "return REST('/orders').path(id).get().then(o => o.lines)", ['GET /orders/{orderId} address? :1']],
    ['a.ts', "confirm({\n  header: `Really cancel ${name}?`,\n  submitMethod: () =>\n    REST('/orders')\n      .path(order.id)\n      .delete()\n      .then(done),\n})", ['DELETE /orders/{orderId} address? :4']],
    // what the client is asked for as a whole, and nothing of its parts: there is a `PUT /orders/…` and no `PUT /orders`
    ['a.ts', "REST('/orders').path('search').get()", ['GET /orders/search address? :1']],
    ['A.java', 'Order o = client.target(base).path("orders").path(id).request().get(Order.class);', ['GET /orders/{orderId} address? :1']],
    ['A.java', 'HttpUrl url = HttpUrl.parse(base).newBuilder().addPathSegment("orders").addPathSegment(id).addPathSegment("lines").build();\nhttp.newCall(new Request.Builder().url(url).get().build());', ['GET /orders/{orderId}/lines address? :2']],
    ['A.cs', 'var o = await baseUrl.AppendPathSegments("orders", id, "lines").GetJsonAsync<Lines>();', ['GET /orders/{orderId}/lines address? :1']],
    ['A.java', 'Order o = target.path("orders").path(id).request().get(Order.class);', ['GET /orders/{orderId} address? :1']],
    ['urls.py', 'patterns = [path("orders/", views.orders), path("orders/<id>/", views.order)]', []],
    ['a.ts', "const labels = pathBuilder('/colours').path(id).get()", []],
  ])('%s: %s', async (path, text, want) => {
    expect(await callsIn(path, text)).toEqual(want)
  })

  const CLIENT = 'import retrofit2.http.*;\ninterface ShopService {\n  @GET("orders/{id}")\n  Call<Order> order(@Path("id") String id);\n\n  @Headers({"Accept: application/json"})\n  @GET("orders/{id}/lines")\n  Call<List<Line>> lines(\n      @Path("id") String id);\n\n  @GET("orders/{id}/{line}/lines")\n  Call<Line> line(@Path("id") String id, @Path("line") int line);\n}'

  test('an interface with its routes in notes: each call is the method under the note, and a longer address is another route', async () => {
    const { calls } = await inFiles({ 'src/ShopService.java': CLIENT })
    expect(calls.map(c => `${label(ORDERS, c.route)} ${c.routine}:${c.line}`)).toEqual(['GET /orders/{orderId} order:3', 'GET /orders/{orderId}/lines lines:7'])
  })

  test('a method of the same name on an interface that asks for another address is no call', async () => {
    const caller = (type: string) => `import shop.client.${type};\nclass Report {\n  Report(${type} client) { this.client = client; }\n  Order one(String id) { return client.getOrder(id).execute().body(); }\n}`
    const other = 'import retrofit2.http.*;\npublic interface GitService {\n  @GET("api/v4/projects/{project}/orders/{id}")\n  Call<Order> getOrder(@Path("id") String id);\n}'
    const own = 'import retrofit2.http.*;\npublic interface ShopClient {\n  @GET("orders/{id}")\n  Call<Order> getOrder(@Path("id") String id);\n}'
    const files = { 'src/GitService.java': other, 'src/ShopClient.java': own }
    expect(await callsIn('src/Report.java', caller('GitService'), files)).toEqual([])
    expect(await callsIn('src/Report.java', caller('ShopClient'), files)).toEqual(['GET /orders/{orderId} generated? :4'])
  })

  test('a link in an answer is no call, and a class\'s arrow function is the caller', async () => {
    expect(await callsIn('A.groovy', 'def start(id) {\n  return [ref: "/orders/" + id]\n}')).toEqual([])
    const { calls } = await inFiles({ 'a.ts': "export class Orders {\n  constructor() {}\n\n  public getOrder = async (id: string): Promise<Order> => {\n    return REST('/orders').path(id).get()\n  }\n}" })
    expect(calls.map(c => c.routine)).toEqual(['getOrder'])
  })
})

describe('which route an address names', () => {
  test('the route with the most words of the address; a value never hides one', async () => {
    const at = (url: string) => callsIn('a.ts', `await fetch('${url}')`)
    expect(await at('https://api.shop.test/v2/orders/search')).toEqual(['GET /orders/search address :1'])
    expect(await at('https://api.shop.test/v2/orders/recent')).toEqual(['GET /orders/{orderId} address? :1'])
    expect(await at('https://api.shop.test/v2/orders/4711')).toEqual(['GET /orders/{orderId} address :1'])
    expect(await at('https://api.shop.test/orders/4711')).toEqual(['GET /orders/{orderId} address :1'])
    expect(await at('https://staging.shop.test/v2/orders/4711')).toEqual(['GET /orders/{orderId} address :1'])
    expect(await at('/orders/4711')).toEqual(['GET /orders/{orderId} address? :1'])
    expect(await at('/api/orders/4711')).toEqual(['GET /orders/{orderId} address? :1'])
    expect(await at('/v2/orders/4711/')).toEqual(['GET /orders/{orderId} address :1'])
    expect(await at('/shop/orders/4711')).toEqual([])
  })

  test("the start that a client's own function adds can be left out; what is found that way is a guess", async () => {
    const api: ApiDescription = {
      names: ['Lamps API'],
      servers: ['/'],
      routes: [
        { method: 'get', path: '/api/2/lamps/{lampId}', operationId: null },
        { method: 'post', path: '/api/2/lamps/{lampId}/messages/{subject}', operationId: null },
        { method: 'get', path: '/api/2/lamps', operationId: null },
      ],
    }
    const at = (text: string) => callsIn('a.ts', text, {}, api)
    // function call(method, path) { return fetch(host + '/api/2' + path, { method }) }
    expect(await at("await call('GET', '/lamps/' + lamp.id)")).toEqual(['GET /api/2/lamps/{lampId} address? :1'])
    expect(await at("await call('POST', `/lamps/${id}/messages/${subject}?timeout=${t}`, body)")).toEqual(['POST /api/2/lamps/{lampId}/messages/{subject} address? :1'])
    expect(await at('await fetch(`${base}/lamps/${id}`)')).toEqual(['GET /api/2/lamps/{lampId} address? :1'])
    // a topic, another host, another start
    expect(await at("await client.publish('lamps/' + id)\nawait client.get('lamps')")).toEqual([])
    expect(await at("await fetch('https://api.other.test/lamps/42')")).toEqual([])
    expect(await at("await call('GET', '/shop/lamps/' + id)")).toEqual([])
  })

  test('both methods of a call that chooses one of two', async () => {
    expect(await callsIn('a.ts', "await call(order ? 'PUT' : 'DELETE', `/v2/orders/${id}/lines/${line}`, order)")).toEqual(['PUT /orders/{orderId}/lines/{line} address :1'])
    expect(await callsIn('a.ts', "await call(isGone ? 'DELETE' : 'GET', `/v2/orders/${id}`)")).toEqual(['GET /orders/{orderId} address? :1', 'DELETE /orders/{orderId} address? :1'])
  })

  test('a member of another object says nothing of the address', async () => {
    const send = "await http.get('https://api.shop.test/v2/orders/' + form.order.value + '/lines')"
    expect(await callsIn('a.ts', `${send}\nform.title.value = template.title`)).toEqual(['GET /orders/{orderId}/lines address :1'])
    expect(await callsIn('a.ts', `form.title.value = '/a b/' + x\n${send}`)).toEqual(['GET /orders/{orderId}/lines address :2'])
  })

  test('a method that nobody can tell leaves each route of the path possible', async () => {
    expect(await callsIn('a.ts', "await fetch('https://api.shop.test/v2/orders', init)")).toEqual(['GET /orders address? :1', 'POST /orders address? :1'])
  })

  test('a route of values only cannot be looked for', async () => {
    const api: ApiDescription = { names: ['Files'], servers: [], routes: [{ method: 'get', path: '/{bucket}/{key}', operationId: null }] }
    expect(await callsIn('a.ts', 'await fetch(`/${b}/${k}`)\nawait fetch("/a/b")', {}, api)).toEqual([])
  })
})

/** A service of a system of many: the host, the start and the end of an address are settings of their own, read in one class. */
describe('an address whose parts are settings of their own', () => {
  const TAX: ApiDescription = {
    names: ['tax-calculator'],
    servers: ['/'],
    routes: [
      { method: 'post', path: '/tax-calculator/v1/_snapshot', operationId: 'snapshot' },
      { method: 'post', path: '/tax-calculator/v1/_refresh', operationId: 'refresh' },
    ],
  }
  const config = (snapshot: string) => ({
    'src/main/java/city/config/TaxConfiguration.java':
      'package city.config;\nclass TaxConfiguration {\n  @Value("${tax.host}")\n  private String taxHost;\n  @Value("${tax.context.path}")\n  private String taxContextPath;\n' +
      '  @Value("${city.keep.endpoint}")\n  private String snapshotAddress;\n  @Value("${city.again.endpoint:/_refresh}")\n  private String refreshAddress;\n}\n',
    'src/main/resources/application.properties': `tax.host=http://localhost:8280\ntax.context.path=/tax-calculator/v1\ncity.keep.endpoint=${snapshot}\ncity.again.endpoint=/_refresh\n`,
  })
  const calls = (body: string, snapshot = '/_snapshot') =>
    callsIn('src/main/java/city/Taxes.java', `package city;\nimport city.config.TaxConfiguration;\nclass Taxes {\n  private TaxConfiguration configuration;\n  void load() {\n${body}\n  }\n}\n`, config(snapshot), TAX)

  test.each([
    ['joined with +', 'rest.postForObject(configuration.getTaxHost() + configuration.getTaxContextPath() + configuration.getSnapshotAddress(), body, String.class);', 'POST /tax-calculator/v1/_snapshot configured :6'],
    ['joined by a function', 'StringBuilder uri = new StringBuilder(joinUrl(joinUrl(configuration.getTaxHost(), configuration.getTaxContextPath()), configuration.getSnapshotAddress()));\nJsonNode r = fetchJson(uri, body);', 'POST /tax-calculator/v1/_snapshot configured :7'],
    ['put together piece by piece', 'StringBuilder uri = new StringBuilder(configuration.getTaxHost());\nuri.append(configuration.getTaxContextPath());\nuri.append(configuration.getSnapshotAddress());\nObject r = repository.fetchResult(uri, body);', 'POST /tax-calculator/v1/_snapshot configured :8'],
    ['in one chain', 'String uri = new StringBuilder(configuration.getTaxHost()).append(configuration.getTaxContextPath()).append(configuration.getSnapshotAddress()).toString();\nrest.postForObject(uri, body, String.class);', 'POST /tax-calculator/v1/_snapshot configured :7'],
    ['with a value that stands in for a setting', 'String end = configuration != null && !isBlank(configuration.getRefreshAddress()) ? configuration.getRefreshAddress() : "/_other";\nrest.postForObject(configuration.getTaxHost() + configuration.getTaxContextPath() + end, body, String.class);', 'POST /tax-calculator/v1/_refresh configured :7'],
    ['put together in one line', 'StringBuilder uri = new StringBuilder();\nuri.append(configuration.getTaxHost()).append(configuration.getTaxContextPath()).append(configuration.getSnapshotAddress());\nObject r = repository.fetchResult(uri, body);', 'POST /tax-calculator/v1/_snapshot configured :7'],
  ])('%s', async (_how, body, call) => {
    expect(await calls(body)).toEqual([call])
  })

  test('either of two addresses that a question decides between', async () => {
    const got = await calls('String end = isAgain ? configuration.getRefreshAddress() : configuration.getSnapshotAddress();\nrest.postForObject(configuration.getTaxHost() + configuration.getTaxContextPath() + end, body, String.class);')
    expect(got.map(c => c.split(' ')[1]).sort()).toEqual(['/tax-calculator/v1/_refresh', '/tax-calculator/v1/_snapshot'])
  })

  test('a text that starts anew has nothing of the one before it, and a parameter is no part of the path', async () => {
    const start = 'StringBuilder uri = new StringBuilder(configuration.getTaxHost()).append(configuration.getTaxContextPath());\n'
    expect(await calls(`${start}uri = new StringBuilder("http://water");\nuri.append(configuration.getSnapshotAddress());\nrepository.fetchResult(uri, body);`)).toEqual([])
    expect(await calls(`${start}uri.append("/_other?next=");\nuri.append(configuration.getSnapshotAddress());\nrepository.fetchResult(uri, body);`)).toEqual([])
  })

  test('the value of the setting decides, not its name', async () => {
    expect(await calls('rest.postForObject(configuration.getTaxHost() + configuration.getTaxContextPath() + configuration.getSnapshotAddress(), body, String.class);', '/_archive')).toEqual([])
  })

  test('the setting that is named is the one of the path, and not the one of the server', async () => {
    const body = 'rest.postForObject(configuration.getTaxHost() + configuration.getTaxContextPath() + configuration.getSnapshotAddress(), body, String.class);'
    const got = await inFiles({ ...config('/_snapshot'), 'src/main/java/city/Levy.java': `package city;\nimport city.config.TaxConfiguration;\nclass Levy {\n  private TaxConfiguration configuration;\n  void load() {\n${body}\n  }\n}\n` }, { ...TAX, names: ['levy'] })
    expect(got.calls.map(c => c.through)).toEqual([{ key: 'city.keep.endpoint', file: 'src/main/resources/application.properties', line: 3 }])
  })

  test('the end alone, on the address of another service, is no call', async () => {
    expect(await calls('rest.postForObject("http://water/water-calculator/v1" + configuration.getSnapshotAddress(), body, String.class);')).toEqual([])
  })
})
