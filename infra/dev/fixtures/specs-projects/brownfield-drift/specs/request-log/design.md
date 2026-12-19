# Design Document

## Overview

The request log lets the team see how the API is used.

## Retention

Log lines are kept for 30 days, then deleted by the nightly clean-up ([log.ts](/src/log.ts)).

## Format

Each line is one JSON object with `time`, `path` and `status` ([log.ts](/src/log.ts)).
