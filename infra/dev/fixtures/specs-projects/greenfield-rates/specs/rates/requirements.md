# Requirements: Exchange rates

## Introduction

An API with which the systems of other companies read exchange rates. It has no screens.

## Requirements

### Requirement 1: Read a rate

**User Story:** As a developer of a customer, I want the rate of a day, so that my system converts an amount.

#### Acceptance Criteria

1. WHEN a request names two currencies and a day THEN THE service SHALL answer the rate with six decimal places, rounded half to even.
2. WHEN a request names a currency that does not exist or a day in the future THEN THE service SHALL refuse it with status 422 and name the field.
3. WHEN a list has more than 100 rates THEN THE service SHALL answer 100 of them and a cursor for the next page.
4. THE service SHALL take a day as a day in UTC, and SHALL answer the time of a rate in UTC.

### Requirement 2: Access

**User Story:** As the operator, I want each customer to have a key, so that one customer cannot use up the service.

#### Acceptance Criteria

1. WHEN a request has no key or a revoked key THEN THE service SHALL refuse it with status 401.
2. WHEN a customer sends more than 600 requests in a minute THEN THE service SHALL refuse the next one with status 429 and say when to try again.
3. THE service SHALL answer 99 of 100 requests within 200 ms, with 500 requests per second.
4. IF the source of the rates does not answer THEN THE service SHALL answer the last rate it has and say how old it is.
