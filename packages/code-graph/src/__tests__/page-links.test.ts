/** The addresses that pages ask for (`../host/page-links.cjs`), and the routes that are not called unused for them (`../host/unused.cjs`). */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { UnusedCode } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'

interface PageLink { parts: string[]; isWhole: boolean; isExact?: boolean; method: string | null; line: number }
const { linksIn, linksInCode, probesIn, routeFinder } = createRequire(import.meta.url)('../../host/page-links.cjs') as {
  linksIn: (text: string) => Iterable<PageLink>
  linksInCode: (line: string) => Iterable<PageLink>
  probesIn: (text: string) => Iterable<PageLink>
  routeFinder: <T extends { name: string }>(routes: T[]) => (link: PageLink) => T[]
}

const addresses = (text: string) => [...linksIn(text)].map(link => `${link.line} ${link.method ?? 'ANY'} ${link.isWhole ? '/' : ''}${link.parts.join('/')}`)
const found = (routes: string[], text: string) => [...linksIn(text)].map(link => routeFinder(routes.map(name => ({ name })))(link).map(route => route.name))

describe('the addresses in a page', () => {
  it('are those of links, forms and htmx, each with its line', () => {
    expect(addresses(`<nav>
  <a class="x" href="orders.html?from=nav#top">Orders</a>
  <a
href='./Seats/Plan.html'>Seats</a>
</nav>
<form method="post" action="/shop/cancel;jsessionid=1"><button formaction="/shop/pay" hx-delete="/shop/cart/7">x</button></form>`)).toEqual(['2 GET orders.html', '4 GET seats/plan.html', '6 ANY /shop/cancel', '6 ANY /shop/pay', '6 DELETE /shop/cart/7'])
  })

  it('leave open what a template puts in while it runs', () => {
    expect(addresses(['<a href="${ctx}/orders/${order.id}/edit">', '<form action="<%= request.getContextPath() %>/orders/cancel">', '<a href="<c:url value=\'/orders/list\'/>">', '<a th:href="@{/orders/{id}(id=${o.id})}">', '<a href="@Url.Content("~/orders/print")">', '<a href="{{ url }}">', '<a href="<?= $base ?>/orders/new">', '<c:url value="/orders/all" var="all"/>'].join('\n')))
      .toEqual(['1 GET /orders/*/edit', '2 ANY /orders/cancel', '3 GET /orders/list', '4 GET /orders/*', '7 GET /orders/new', '8 GET /orders/all'])
  })

  it('are none of a comment, of another server, of a place in the page or of a script', () => {
    expect(addresses(`<!-- <a href="old.html">
--><%-- <a href="older.jsp"> --%><a href="#top">a</a><a href="https://example.test/orders.html">b</a><a href="//cdn.example.test/x.html">c</a>
<a href="mailto:a@example.test">d</a><a href="javascript:go()">e</a><a href="">f</a><p data-href-x="no.html">g</p>`)).toEqual([])
  })

  it('are of the route that is the same from its end, and of the nearest one', () => {
    const routes = ['ANY /orders.html', 'GET /orders/:id', 'GET /orders/new', 'POST /orders', 'GET /orders', 'ANY /orders/**', 'GET /:page', 'GET /admin/list', 'GET /list']
    expect(found(routes, '<a href="orders.html"><a href="/orders/new"><a href="/orders/17"><a href="/shop/orders"><a href="/admin/list"><a href="/a/b/orders"><a href="/admin"><form action="/orders">'))
      .toEqual([['ANY /orders.html'], ['GET /orders/new'], ['GET /orders/:id'], ['GET /orders'], ['GET /admin/list'], [], [], ['POST /orders', 'GET /orders']])
  })
})

describe('the addresses in code', () => {
  const inCode = (line: string) => [...linksInCode(line)].map(link => `${link.isExact ? '' : '/'}${link.parts.join('/')}`)

  it('are those that a string holds, with what is only known while it runs left open', () => {
    expect(inCode('app.UseExceptionHandler("/Error", createScopeForErrors: true);')).toEqual(['/error'])
    expect(inCode('=> $"product-images/{productId}?api-version=2.0";')).toEqual(['product-images/*'])
    expect(inCode("const menu = [{ to: '/orders/open' }, { to: `/orders/${id}` }]; redirect('/login?next=/a b')")).toEqual(['/orders/open', '/orders/*', '/login'])
    expect(inCode('url = String.format("/orders/%s/lines/%d", order, line);')).toEqual(['/orders/*/lines/*'])
    expect(inCode('app.MapGet("/", () => Results.Redirect($"/docs/{version}"));')).toEqual(['/docs/*'])
  })

  it('are none of what makes, mounts or guards a route, of a single word, a text or another server', () => {
    for (const line of ['app.MapGet("/orders", List);', 'app.MapGroup("api/orders")', "app.use('/orders', router)", "path('shop/orders', views.list)", '@GetMapping(value = "/orders")', '@RequestMapping({"/orders", "/bills"})', '.requestMatchers(HttpMethod.GET, "/orders", "/bills").hasRole("x")', 'mux.HandleFunc("/orders", list)', 'APIRouter(prefix="/orders")', 'x = "orders"', 'x = "/"', 'say("Read /orders first")', 'x = "https://example.test/orders"', 'x = "text/html" ? 1 : a / b']) {
      expect([line, inCode(line).filter(address => address !== 'text/html')]).toEqual([line, []])
    }
  })

  it('of a probe are found in the settings of Kubernetes, an image and a script', () => {
    const probes = (text: string) => [...probesIn(text)].map(link => `/${link.parts.join('/')}`)
    expect(probes('livenessProbe:\n  httpGet:\n    port: 8080\n    path: /healthz\nreadinessProbe:\n  httpGet: { path: "/ready", port: 8080 }\n')).toEqual(['/healthz', '/ready'])
    expect(probes('HEALTHCHECK CMD curl -f http://localhost:8080/up || exit 1\n')).toEqual(['/up'])
    expect(probes('{ "healthCheckPath": "/health" }')).toEqual(['/health'])
    expect(probes('paths:\n  /orders:\n    get: {}\n  path: /bills\nhealth: good\n')).toEqual([])
  })
})

const SHOP: Record<string, string> = {
  'web/index.html': '<html><body>\n<a href="orders.html">Orders</a>\n<!-- <a href="gone.html">Gone</a> -->\n</body></html>\n',
  // the graph has no JSP
  'web/list.jsp': '<%@ page contentType="text/html" %>\n<form action="${ctx}/shop/cancel" method="post"></form>\n',
  'src/shop/Shop.java': `package shop;
import org.springframework.web.bind.annotation.*;
@Controller
@RequestMapping("/shop")
public class Shop {
  @PostMapping("/cancel")
  public String cancel() { return "cancel"; }
  @GetMapping("/never")
  public String never() { return "never"; }
}
`,
  'office/package.json': '{ "name": "office", "main": "app.js", "dependencies": { "express": "^4.17.0" } }\n',
  'office/app.js': "var express = require('express');\nvar router = require('./bin/router');\nvar app = express();\napp.use('/office', router);\n",
  'office/bin/router.js': "var express = require('express');\nvar router = express.Router();\nrouter.get('/regions', function(req, res, next) {\n  res.send('north');\n});\nmodule.exports = router;\n",
  // what the server goes on with, what it hands out, and what a probe asks (#1309)
  'cs/Program.cs': `var app = WebApplication.CreateBuilder(args).Build();
app.UseExceptionHandler("/failed", createScopeForErrors: true);
app.MapGet("/failed", () => "sorry");
app.MapGet("/pictures/{id}", (int id) => id);
app.MapGet("/healthz", () => "ok");
app.MapGet("/forgotten", () => "nobody");
app.MapGet("/start", () => Results.Redirect("/welcome"));
app.MapGet("/welcome", () => "hello");
app.Run();
`,
  'cs/Pictures.cs': 'public class Pictures\n{\n    public string Of(int id) => $"pictures/{id}?size=2";\n    // "/forgotten"\n}\n',
  'tests/ForgottenTests.cs': 'public class ForgottenTests\n{\n    public string Address() => "/forgotten";\n}\n',
  'k8s/web.yaml': 'kind: Deployment\nspec:\n  livenessProbe:\n    httpGet:\n      port: 8080\n      path: /healthz\n',
  'k8s/gateway.yaml': `apiVersion: networking.istio.io/v1alpha3
kind: VirtualService
metadata:
  name: shop
spec:
  hosts:
  - "*"
  gateways:
  - gateway
  http:
  - match:
    - uri:
        exact: /orders.html
    - uri:
        exact: /gone.html
    - uri:
        prefix: /shop
    route:
    - destination:
        host: shop
`,
}

describe.if(hasNode)('a route that a page asks for', () => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'code-graph-pages-')))
  const root = join(temp, 'shop')
  const store = join(temp, 'store')
  afterAll(() => rmSync(temp, { recursive: true, force: true }))
  beforeAll(() => {
    for (const [file, text] of Object.entries(SHOP)) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), text)
    }
    expect(build({ root, store }).last.type).toBe('done')
  }, 90_000)

  it('is no route that nothing asks for, also where only a JSP does; a comment asks for nothing', async () => {
    const answer = JSON.parse((await ask(store, root, [['unused', {}]]))[0]!) as UnusedCode
    const used = Object.fromEntries(answer.startable.filter(one => one.sort === 'route').map(one => [one.name, one.used]))
    expect(used).toMatchObject({ 'ANY /orders.html': true, 'ANY /gone.html': false, 'ANY /shop**': false, 'POST /shop/cancel': true, 'GET /shop/never': false })
    // the router's own place is nobody's address: its routes are listed
    expect(Object.keys(used).filter(name => name.includes('/office'))).toEqual(['GET /office/regions'])
  }, 60_000)

  it('is none either where code names its address or a probe asks for it; a test and the line that makes it do not count (#1309)', async () => {
    const answer = JSON.parse((await ask(store, root, [['unused', {}]]))[0]!) as UnusedCode
    expect(Object.fromEntries(answer.startable.filter(one => one.file === 'cs/Program.cs').map(one => [one.name, one.used])))
      .toEqual({ 'GET /failed': true, 'GET /pictures/{id}': true, 'GET /healthz': true, 'GET /forgotten': false, 'GET /start': false, 'GET /welcome': true })
  }, 60_000)
})
