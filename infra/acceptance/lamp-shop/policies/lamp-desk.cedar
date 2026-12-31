// The agent on the website looks things up.
@id("help-reads")
permit (principal == Agent::"help", action in [Action::"search-help", Action::"get-order"], resource);

// In a talk it works for the visitor, so everybody without an account needs the same rights. Whose order it is, the window asks first.
@id("visitors-ask")
permit (principal in Role::"visitor", action in [Action::"search-help", Action::"get-order"], resource);

// The agent of the desk looks things up, and writes into the minutes once the person has said yes.
@id("desk-works")
permit (
  principal == Agent::"desk",
  action in [Action::"search-answers", Action::"get-order-at-desk", Action::"returns-list", Action::"find-in-minutes", Action::"add-to-minutes"],
  resource
);

// In a conversation it works for the person who talks with it, so that person needs the same rights.
@id("service-talks")
permit (
  principal in Role::"service",
  action in [Action::"search-answers", Action::"get-order-at-desk", Action::"returns-list", Action::"find-in-minutes", Action::"add-to-minutes"],
  resource
);
