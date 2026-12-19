# Design Document

## Overview

`GET /greet?name=<name>` answers with the greeting of [greet](/src/greet.ts) as plain text.

## Rate limit

Each client, by its IP address, may make 60 requests a minute; the count starts again each minute
([rate-limit.ts](/src/rate-limit.ts)). Past it, the answer is `429 Too Many Requests` with `Retry-After: 60`.

## Logging

Each answer is logged as one JSON line with the time, the path and the status ([log.ts](/src/log.ts)). Log lines are
kept for 7 days.
