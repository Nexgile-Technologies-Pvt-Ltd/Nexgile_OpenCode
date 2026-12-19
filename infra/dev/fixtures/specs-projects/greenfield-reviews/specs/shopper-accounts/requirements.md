# Requirements Document: Shopper accounts

## Introduction

Shoppers keep their addresses and past orders in an account. This spec says how they sign up and when they must sign
in.

## Requirements

### Requirement 1: Sign up

**User Story:** As a shopper, I want an account, so that I do not type my address each time.

#### Acceptance Criteria

1. WHEN a shopper enters an email address and a password of at least 12 characters and presses Sign up THEN the shop SHALL create their account and sign them in.

### Requirement 2: Sign in before ordering

**User Story:** As the shop, I want every order to belong to an account, so that a shopper can find all their past orders.

#### Acceptance Criteria

1. WHEN a shopper who is not signed in tries to place an order THEN the shop SHALL ask them to sign in or sign up first.
