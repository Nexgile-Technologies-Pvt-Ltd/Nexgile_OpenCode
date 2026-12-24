# Export who calls an API from a gateway or a log system

This page is for the person who can query the logs of your API gateway or of your log system. A colleague wants to import into
Nexgile Specs who calls an API, so that a change that breaks callers is seen before it is released. You make one table and send
it to them, or import it yourself. You do not need an account at Nexgile to make the table.

**The table never needs a person.** It names applications, not users. Nexgile refuses a file that has a column with names or
accounts of people, email addresses, whole network addresses, or keys, and keeps nothing of it.

## The table

One row for each route and caller, as CSV or as an Excel file (`.xlsx`):

| Column | What is in it | Needed |
| --- | --- | --- |
| `route` | The route as a template, `/orders/{id}`, or the path that was called, `/orders/4711`. What stands behind a `?` is not read. | Always |
| `method` | `GET`, `POST` and so on. It can also stand in front of the route: `GET /orders/{id}`. | When a path has several methods: it is not found without it |
| `caller` | The name of the application, of its API key, or of its subscription at the gateway | Always |
| `calls` | How many calls there were | No; the callers are then listed without a number |
| `last_seen` | The day of the last call, such as `2026-12-23` | Always |

```
method,route,caller,calls,last_seen
GET,/orders/{id},Partner shop,18204,2026-12-22
POST,/orders,Partner shop,911,2026-12-22
GET,/orders/{id},Warehouse handhelds,120044,2026-12-23
```

- The columns may have other names and another order. Nexgile proposes which is which, and your colleague can change it.
- A file has at most 50,000 rows and 10 MB. So let the query add up the calls. A log with one row for each call works too, as
  long as it is not longer than that.
- Replace the numbers and ids in the paths in the query, as the examples below do: otherwise each order has a row of its own.
  The examples replace numbers. When your ids are UUIDs, replace those as well: put
  `[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}` beside the `[0-9]+` or `\d+` of the example, as in `/([0-9]+|…)`.
  When a number is part of the API's own address, `/api/2/orders`, the examples replace it too. Nexgile still finds the route.

## Which days to take

Take the longest period that your system keeps, and note its first and its last day. Your colleague enters them with the file.
The first day is the start of your query, also when nobody called on it.

The period decides what the table can say. "Nobody called this route" is only worth something with the days it was looked at, and
some callers come once a year. Many systems keep 30 or 90 days. Then export every month and import each file under the same name:
Nexgile puts the months together, and says how long the whole period is.

## What to leave out

| Leave out | Take instead |
| --- | --- |
| The user who was signed in: `user`, `userId`, `remote_user`, `userArn`, the `sub` of a token | The application the user worked with |
| The email address of a developer | The name of the application |
| The whole network address, such as `203.0.113.7` | Only when nothing else names the caller: the range, such as `203.0.113.0/24` |
| The API key or the token itself | The name or the id of the key |

Some gateways know a caller by a name that somebody typed, and it can be a person's: "Test key of John". Look through the
callers once, and rename such a one to the application or the team.

## Queries

The names of indexes, tables and fields are examples: use those of your system. Each query gives the columns of the table above.

### Kong Gateway

The logging plugins, such as [HTTP Log](https://developer.konghq.com/plugins/http-log/) and
[File Log](https://developer.konghq.com/plugins/file-log/), write a JSON object for each call. It has a `consumer` when the route asks
for authentication. With the file and `jq`:

```
jq -rn '
  reduce (inputs | select(.consumer)) as $call ({};
    ($call.request.uri | split("?")[0] | gsub("/[0-9]+(?=/|$)"; "/{id}")) as $route
    | ([$call.request.method, $route, $call.consumer.username] | tojson) as $key
    | .[$key].calls += 1
    | .[$key].last = ([.[$key].last, $call.started_at] | max))
  | ["method", "route", "caller", "calls", "last_seen"],
    (to_entries[] | (.key | fromjson) + [.value.calls, (.value.last / 1000 | floor | todate)])
  | @csv' kong.log > callers.csv
```

A consumer can stand for an application or for a person. Take this only when your consumers are applications. The heading must be
`caller`, not `username`: Nexgile refuses a column of user names by its heading.

When a log system takes the calls from Kong, use its query below, with the fields `request.method`, `request.uri` and
`consumer.username`.

### Amazon API Gateway

The [access log](https://docs.aws.amazon.com/apigateway/latest/developerguide/api-gateway-variables-for-access-logging.html) of a stage holds
what its format names. This format has all that is needed, and nobody's data:

```
{"httpMethod":"$context.httpMethod","resourcePath":"$context.resourcePath","apiKeyId":"$context.identity.apiKeyId"}
```

`$context.identity.apiKey` is the key itself, `$context.identity.sourceIp` a whole address, and `$context.identity.userArn` an account:
leave them out. In CloudWatch Logs Insights, choose the log group and the period, then run this and export the result as CSV:

```
stats count(*) as calls, max(@timestamp) as last_seen by resourcePath, httpMethod, apiKeyId
| sort calls desc
| limit 10000
```

The resource path is the template already. The caller is the id of the key: replace it with the key's name from **API keys** before you
send the table, since nobody else knows the id.

### Azure API Management

With the table [ApiManagementGatewayLogs](https://learn.microsoft.com/en-us/azure/azure-monitor/reference/tables/apimanagementgatewaylogs)
in Log Analytics:

```
ApiManagementGatewayLogs
| where TimeGenerated >= datetime(2026-01-01)
| where ApiId == "orders"
| extend route = replace_regex(tostring(parse_url(Url).Path), @"/\d+\b", "/{id}")
| summarize calls = count(), last_seen = max(TimeGenerated) by route, method = Method, caller = ApimSubscriptionId
```

The caller is the id of the subscription. Replace it with the name of the subscription or of its application. Leave out `UserId` and
`CallerIpAddress`.

### Splunk

```
index=gateway earliest=-13mon@mon
| rex field=uri_path mode=sed "s/\/\d+\b/\/{id}/g"
| stats count AS calls max(_time) AS last_seen BY uri_path method client_name
| eval last_seen=strftime(last_seen, "%Y-%m-%d")
| rename uri_path AS route, client_name AS caller
```

Then **Export** and **CSV**.

### Elasticsearch and Kibana

With [ES|QL](https://www.elastic.co/docs/reference/query-languages/esql/commands/stats-by) in Discover, then export the result as CSV:

```
FROM logs-gateway-*
| WHERE @timestamp >= "2026-01-01T00:00:00Z"
| EVAL route = REPLACE(url.path, "/[0-9]+\\b", "/{id}"), method = http.request.method, caller = labels.client_name
| STATS calls = COUNT(*), last_seen = MAX(@timestamp) BY route, method, caller
| LIMIT 10000
```

### NGINX

NGINX knows a caller when its configuration names the keys. Then the access log can have the name, and not the key:

```
log_format callers escape=json
  '{"method":"$request_method","path":"$uri","caller":"$api_client_name","time":"$time_iso8601"}';
```

Here `$api_client_name` comes from a `map` of your configuration that gives each key the name of its application. With `jq`:

```
jq -rn '
  reduce (inputs | select(.caller != "")) as $call ({};
    ([$call.method, ($call.path | gsub("/[0-9]+(?=/|$)"; "/{id}")), $call.caller] | tojson) as $key
    | .[$key].calls += 1
    | .[$key].last = ([.[$key].last, $call.time] | max))
  | ["method", "route", "caller", "calls", "last_seen"],
    (to_entries[] | (.key | fromjson) + [.value.calls, .value.last])
  | @csv' callers.log > callers.csv
```

### A database with one row for each call

For PostgreSQL. Other databases have the same functions under other names.

```
SELECT method,
       regexp_replace(split_part(path, '?', 1), '/\d+(?=/|$)', '/{id}', 'g') AS route,
       client_name AS caller,
       count(*) AS calls,
       max(called_at)::date AS last_seen
FROM gateway_calls
WHERE called_at >= '2026-01-01'
GROUP BY 1, 2, 3
```

### Systems that do not say the day of the last call

Some reports count calls and have no column for the last one. Make one report for each month, add the column `last_seen` yourself with
the last day of the month, and import each month under the same name. The table then says the month of the last call, not its day.

- **Apigee**: a custom report with the metric **Traffic** (`sum`) and the
  [dimensions](https://docs.apigee.com/api-platform/analytics/analytics-reference) **Request Verb**, **Proxy Path Suffix** and
  **Developer App**, exported as CSV. Leave out **Developer Email**.
- **Datadog**: a table in the Log Explorer that counts logs, grouped by the attributes of the method, the path and the
  application, [downloaded as CSV](https://docs.datadoghq.com/logs/explorer/export/).
- **Grafana Loki**: a query of the type **Instant** in Explore, then the CSV of the table from the query inspector:

```
sum by (method, route, caller) (count_over_time(
  {app="gateway"} | json | label_format route=`{{ regexReplaceAll "/[0-9]+" .path "/{id}" }}` [30d]))
```

## Before you send the file

1. Open it and look at the headings and at the callers: is each one an application, a key by its name, or a network range?
2. Look at a few routes: do they start as in the API's description? When your gateway puts something in front of them, such as
   `/shop/v2`, tell your colleague. They can enter it.
3. Tell them the first and the last day of the period, and the name of the gateway.

Nexgile does not keep the file. It keeps, for each route of the API and each caller, the number of calls and the day of the last one.
