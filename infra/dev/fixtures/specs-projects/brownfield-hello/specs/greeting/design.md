# Design Document

## Overview

One pure function in `src/greet.ts`. It trims the name; an empty result greets the world.

## Components and Interfaces

- `greet(name: string): string`

## Testing Strategy

- `src/greet.test.ts` covers a name, an empty name and a blank name.
