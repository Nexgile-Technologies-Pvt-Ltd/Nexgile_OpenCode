/**
 * In this a real account was not as our made-up copy, on 31 December 2026: `bun run connection:prove hacker-news`. Each test is red until the copy or the description
 * says the same, or `known.ts` says why it may stay so (docs/agents/check-a-connection.md).
 */
import { settledByNow } from '../settled-by-now.ts'

settledByNow('hacker-news', [
  // "hits.*.children" is not in the answer
  {"name":"new-stories","what":"missing","at":"hits.*.children","ours":"list","theirs":"","line":"GET @search /search_by_date"},
])
