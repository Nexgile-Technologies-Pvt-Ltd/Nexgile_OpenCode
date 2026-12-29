// The help desk looks into the guides and at tickets.
@id("desk-reads")
permit (principal == Agent::"help-desk", action in [Action::"search-guides", Action::"get-ticket"], resource);

// It opens tickets and orders devices. The approval of each action says who has to say yes.
@id("desk-acts")
permit (principal == Agent::"help-desk", action in [Action::"open-ticket", Action::"order-device"], resource);

// In a conversation it works for the person who talks with it, so that person needs the same rights.
@id("employees-talk")
permit (
  principal in Role::"employee",
  action in [Action::"search-guides", Action::"get-ticket", Action::"open-ticket", Action::"order-device"],
  resource
);
