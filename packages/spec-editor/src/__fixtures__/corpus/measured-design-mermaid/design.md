# Design Document: Share notes

## Overview

A share link is a signed token.

## Architecture

```mermaid
sequenceDiagram
  participant U as User
  participant S as Server
  U->>S: POST /share
  S-->>U: link
```

## Data Models

- `ShareLink`: id, noteId, createdAt, revokedAt
