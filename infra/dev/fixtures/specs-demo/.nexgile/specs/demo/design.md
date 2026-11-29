# Design Document

## Overview

One module, `src/todo.ts`, holds the items in memory in a `TodoList` class. No storage, no
network.

## Components and Interfaces

- `TodoList.add(title: string): Todo`: trims the title, refuses an empty one, returns the new item.
- `TodoList.done(id: number): Todo`: marks an item done, refuses an unknown id.
- `TodoList.open(): Todo[]`: the items not done, in the order they were added.

## Data Models

`Todo { id: number; title: string; done: boolean }`. Ids start at 1 and are never reused.

## Error Handling

Refusals throw an `Error` with the exact messages of the requirements.

## Testing Strategy

`src/todo.test.ts` covers each acceptance criterion with `bun test`.
