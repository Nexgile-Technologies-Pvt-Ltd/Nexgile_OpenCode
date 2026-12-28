# The web

An agent can look something up on websites that the area allows: opening hours, a tariff, the text of a law. This page says how an administrator connects it, what a package writes, what the agent hears, and what is on purpose not there. The code is in `packages/agent-runtime/src/connectors/web`.

Four rules hold everywhere on this page, whatever a model says:

1. **Only the sites on the list.** The area names them, and a package can only name fewer. Another site is neither searched nor opened, also when a page leads there, loads something from there or shows it in a frame.
2. **Nobody signs in.** Pages are read as everybody sees them. No password, no cookie and no account of the company is ever sent, and a page that asks for a sign-in is not read.
3. **What leaves the area is looked at first.** The words of a search, the address of a page and what a browser types go through the [content checks](content-checks.md). What must not leave is not hidden and sent: nothing is sent at all, and the agent asks again in general words.
4. **What stands on a page comes from outside.** Anybody can have written it. It can explain something with its address as the source, and it is never an approved source for a decision.

It is off at first. `features: [web]` in the area switches it on ([new parts](runtime.md#new-parts-of-an-area)).

## Connect it

**1. Choose who searches.** Four services are known. The first two only search. The other two are the search of a provider of models, where a small model of this provider does it.

| `search` | Service | The secret | Good to know |
| --- | --- | --- | --- |
| `brave` | [Brave Search](https://api-dashboard.search.brave.com/documentation) | A subscription token | The sites stand in the question, so with many sites one search becomes up to five |
| `tavily` | [Tavily](https://docs.tavily.com/documentation/api-reference/endpoint/search) | An API key | Takes the list of sites as it is |
| `anthropic` | [Web search of Claude](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool) | An API key of Anthropic | Needs `model`. Its answer is a list of pages, and what the model writes itself is left out |
| `openai` | [Web search of OpenAI](https://developers.openai.com/api/docs/guides/tools-web-search) | An API key of OpenAI | Needs `model`, and takes at most 100 sites |

Without `search`, nothing is searched, and pages can still be opened by their address. Then the connection has no secret.

**2. Write the connection** into the settings of an area ([runtime.md](runtime.md#settings)), under the name that packages use, or add it on the page **Connections**:

```yaml
areas:
  service:
    features: [web]
    connections:
      the-web:
        kind: web
        settings:
          search: brave
          sites: [customs.example.com, post.example.com, "*.post.example.com"]
          never: [community.post.example.com]
          country: DE
          language: de
        secret: { env: SEARCH_KEY }         # the key of the search; or a file or a key service: secrets.md
```

| Setting | What it says |
| --- | --- |
| `sites` | 1 to 100 sites. `example.com` is this one name, `*.example.com` is everything below it and not the name itself. `["*"]` is every site of the internet: only with a search, and never with a browser |
| `never` | Sites out of this list that are left alone |
| `search`, `model` | Who searches, and the model when a provider of models does it |
| `url`, `tls` | Only when the search is somewhere else than usual, such as behind a gateway of the company |
| `inside` | Those of `sites` that lie in the network of the company. Without it, a site that leads there is refused, also when its name leads there only later. On a page of the Console, only a host that the settings file names in `connectionHosts` can stand here |
| `country`, `language` | For whom the search looks: `DE` and `de`. A search service prefers such pages, and does not leave out others |
| `browser` | `true`: pages may be opened in a browser. See [below](#a-page-in-a-browser) |
| `forms` | Only on these sites a browser may send what somebody filled in |
| `hide` | What never goes out, whatever the rules of the area say: `card`, `iban`, `us_ssn`, `email`, `secret`, `phone` and the other [shapes](content-checks.md). Without this field, the first five. An empty list leaves it to the rules of the area alone |
| `at_once`, `per_second` | How many searches run at the same time and begin within a second |

**3. Try it.** `try-read --connection web.yaml` asks the search once with your key, and `--read` shows what a read of a package gives.

The Runtime has to reach the service that searches and every site on the list, over `https:`. The proxy and the certificates of the setting [`network`](runtime.md#settings) hold for all of them. When the sites of the internet have a proxy of their own, name it there: `otherProxies: [{ hosts: [.example.com], proxy: "http://filter.example.com:3128" }]`.

## What a package writes

```yaml
# connections.yaml
connections:
  the-web: { kind: web, title: Customs and post, access: itself, sites: [customs.example.com] }
```

`sites` is optional. Without it, every site that the area allows can be reached. A site has to stand in both lists.

**Search.** The answer is a list of pages with title, address, date and a short text. The date is there when the search knows one.

```yaml
# ontology/reads/search-the-web.yaml, shortened
connection: the-web
call: { search: "${input.words}", limit: 5 }
```

**Read one page.** The answer has the text of the page in parts, each with the heading below which it stands and the address as its source. With `about`, the parts that fit come first. PDF, Word and text files at an address are read too.

```yaml
# ontology/reads/read-page.yaml, shortened
connection: the-web
call: { page: "${input.address}", about: "${input.question}", limit: 5 }
```

The whole files, with their input and output, are in the example [`opening-hours`](../../packages/agent-spec/fixtures/v1/opening-hours). In a package written in TypeScript or Python, `call.search`, `call.page` and `call.browse` write the same.

**The policies of the package** decide who may read, as for every other tool ([policies.md](policies.md)). A read of the web is only `use: explain`: the [checks](checks.md) refuse one for a decision.

## A page in a browser

Some pages write their text with a program, or show something only after a click. `call: { browse: "${input.address}", steps: "${input.steps}" }` says what a browser does there: `open`, `click`, `fill`, `choose` and `enter`. The setting `browser: true` allows it. The browser itself is still being built: until it is there, such a read answers `no_browser`, and reading a page by its address works.

## What the agent hears

| It hears | When |
| --- | --- |
| `content` | Something in the words may not leave the area, such as a name that the rules hide or the number of an account. Nothing was asked. The message says what kind it is, such as `iban`, and never the value |
| `site_not_allowed` | The address, or where it leads, is not on both lists, is not encrypted, or lies inside the network |
| `not_found`, `redirected`, `not_given`, `sign_in_not_possible` | The page is not there, sends in circles, was refused, or asks for a sign-in |
| `other_kind`, `too_large` | At the address is a picture, a film or a file that nobody can read here |
| `too_many_calls` | The search or the site has asked for a pause. The next calls wait for it |
| `day_used_up` | The plan of the search is used up |
| `system_away` | The site or the search does not answer |

A search that finds nothing is no mistake: the list is empty, and a note says that this proves nothing about the matter. Results on other sites are left out, and a note says how many.

## In a test

The pages stand in the test itself, below `start` with the name of the connection, as [documents](tests.md#documents) do. Nothing else is reached, and the settings need nothing for it:

```yaml
start:
  the-web:
    - address: https://customs.example.com/offices/hamburg
      title: Customs office Hamburg
      changed_at: 2027-01-11T08:00:00Z
      text: |
        # Opening hours
        Monday to Friday from 7:30 to 16:00. [All offices](https://customs.example.com/offices)
    - address: https://customs.example.com/hamburg
      title: Moved
      text: This page has moved.
      leads_to: https://customs.example.com/offices/hamburg
```

The search finds these pages by their words, a line with `#` is a heading, and a browser can click a link that is written as in Markdown. A page of a test has no field and no button. Faults are `slow`, `error_500`, `limit_429` and `wrong_shape`, without `tool`.

Beside the packages, the local stack has a [made-up web](local-stack.md#the-made-up-web): `bun run agents:dev --features=web` starts four searches and three sites on your machine, and shows what was asked of them.

## What is not there

- **No sign-in and no payment.** Work in a portal of a customer goes over a [connection](connections.md) with an account of its own, which somebody has approved.
- **No copy of a page is kept** beside what the [record](record.md) of the run holds, as for every read.
- **No crawling.** One call reads one page. An agent that needs ten pages asks ten times, within the limits of its step.
