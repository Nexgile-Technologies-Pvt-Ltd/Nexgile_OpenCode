# Requirements Document: Sign-in

## Introduction

A member signs in with the email address and password they joined with. This document covers the sign-in screen and what it shows; resetting a forgotten password is the second requirement and has a screen of its own.

## Requirements

### Requirement 1: Sign in with email and password

**User Story:** As a member, I want to sign in with my email address and password, so that I can see the books my neighbours lend.

#### Acceptance Criteria

1. WHEN a member opens the sign-in page THEN the site SHALL show an empty form with an Email field, a Password field and a Sign in button, with the Sign in button turned off until both fields hold text.
2. WHEN a member presses Sign in with an email address and password that do not match a member THEN the site SHALL keep the email address in its field, empty the Password field and show "The email or password is wrong." above the form.
3. WHEN a member presses Sign in with the email address and password of a member THEN the site SHALL show the home page with "Welcome back, <first name>" at its top.

### Requirement 2: Reset a forgotten password

**User Story:** As a member who forgot their password, I want a link by email, so that I can set a new one.

#### Acceptance Criteria

1. WHEN a member presses "Forgot your password?" on the sign-in page and enters their email address THEN the site SHALL send them a link to set a new password, valid for one hour.
