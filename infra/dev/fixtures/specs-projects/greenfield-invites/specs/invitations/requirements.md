# Requirements Document: Invite teammates

## Introduction

Owners want to bring their teammates into the workspace without sharing a password. An invitation is an email with a
link: the teammate opens it, signs in or signs up, and joins the workspace with the role the invitation names. The
product document, Shared workspace, says who the workspace is for.

Open question: how long does an invitation link stay valid? Until it is decided, links do not expire.

## Requirements

### Requirement 1: Send an invitation

**User Story:** As an Owner, I want to invite a teammate by email, so that they can join the workspace without my password.

#### Acceptance Criteria

1. WHEN an Owner enters an email address and a role and presses Invite THEN the workspace SHALL send an invitation email with a link to that address.
2. WHEN the address already belongs to a member of the workspace THEN the workspace SHALL refuse the invitation and say that the person is already a member.

### Requirement 2: Accept an invitation

**User Story:** As an invited teammate, I want to join with the link in my email, so that I can start working with the team.

#### Acceptance Criteria

1. WHEN a teammate opens the link of a valid invitation and signs in with the invited address THEN the workspace SHALL add them as a member with the invitation's role.
2. WHEN a teammate opens the link of an invitation that is no longer valid THEN the workspace SHALL say that the invitation has expired and offer to ask the inviter for a new one.
3. WHEN a teammate opens the link and signs in with an address other than the invited one THEN the workspace SHALL (to decide: let them in, or refuse).

### Requirement 3: Remind invited teammates

**User Story:** As an Owner, I want teammates who have not answered to be reminded, so that invitations are not forgotten.

#### Acceptance Criteria

1. WHEN an invitation has not been accepted 3 days after it was sent THEN the workspace SHALL send one reminder email to the invited address.
