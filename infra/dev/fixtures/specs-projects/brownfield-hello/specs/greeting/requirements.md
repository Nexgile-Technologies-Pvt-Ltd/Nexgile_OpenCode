# Requirements Document

## Introduction

`greet(name)` returns a greeting for a person. Other tools print it as it is.

## Requirements

### Requirement 1: Greet a person by name

**User Story:** As a developer of a command-line tool, I want a greeting for a name, so that my tool can welcome its
user.

#### Acceptance Criteria

1. WHEN `greet` is called with a name THEN the library SHALL return `Hello, <name>!`.
2. WHEN `greet` is called with an empty or blank name THEN the library SHALL return `Hello, world!`.
