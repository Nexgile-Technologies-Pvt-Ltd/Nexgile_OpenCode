// The agent has no tools. The workflow reads in the four systems.
@id("workflow-reads")
permit (
  principal == Workflow::"round",
  action in [Action::"mentions", Action::"comments-under-videos", Action::"comments-under-pictures", Action::"messages-that-wait", Action::"campaigns",
    Action::"our-answers-on-x", Action::"answers-under-videos", Action::"answers-under-pictures"],
  resource
);

// It answers, and the approval of each action says who has to say yes.
@id("workflow-answers")
permit (principal == Workflow::"round", action in [Action::"answer-on-x", Action::"answer-on-youtube", Action::"answer-on-instagram"], resource);
