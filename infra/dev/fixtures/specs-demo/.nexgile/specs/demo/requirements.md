# Requirements Document

## Introduction

A small to-do list library: people add items, mark them done and see what is left.

## Requirements

### Requirement 1: Add items

**User Story:** As a person with things to do, I want to add an item with a title, so that I do not forget it.

#### Acceptance Criteria

1. WHEN a person adds an item with a non-empty title THEN the library SHALL store it as not done with the next free id.
2. IF the title is empty or blank THEN the library SHALL refuse the item with the message "A to-do needs a title."

### Requirement 2: Mark items done

**User Story:** As a person, I want to mark an item done, so that I can see my progress.

#### Acceptance Criteria

1. WHEN a person marks an existing item done THEN the library SHALL set it to done.
2. IF the item does not exist THEN the library SHALL report "No to-do with id <id>."

### Requirement 3: See what is left

**User Story:** As a person, I want to list the items that are not done, so that I know what to do next.

#### Acceptance Criteria

1. WHEN a person lists the open items THEN the library SHALL return the items that are not done, in the order they were added.
