---
description: "Research and plan a feature. Challenges assumptions, maps impact, produces a task spec. Use for any multi-file feature, architectural change, or 'how should we build X' question."
user_invocable: true
---

# /architect — Progressive Research & Plan

Orchestrate an interactive architect loop using a **progressive subagent** pattern:

1. Pre-fetch context docs in parallel (orchestrator does this)
2. Launch architect agent → deep research → returns summary + questions
3. Present questions to user
4. User answers → resume architect agent with answers (full context preserved)
5. Repeat until architect says "no more questions" → agent writes task spec

## How to orchestrate

### Step 0: PRE-FETCH (orchestrator — parallel)

**Before launching the architect agent**, read these files in parallel using the Read tool:

1. `rules/LESSONS.md`
2. `rules/DECISION_LOG.md`

Inject their contents into the architect agent's prompt so it doesn't waste time reading them sequentially.

### Round 1: Launch

Launch the architect agent with pre-fetched context + user's request:

```
Agent(
  subagent_type: "architect",
  prompt: "
<user_request>
{user's full request text}
</user_request>

<prefetched_context>
<lessons>
{content of LESSONS.md}
</lessons>
<decision_log>
{content of DECISION_LOG.md}
</decision_log>
</prefetched_context>

Context docs are pre-loaded above — do NOT re-read them. Go straight to codebase exploration.
Use parallel Explore agents where possible to speed up research.
"
)
```

When the agent returns, extract:

- **Summary** — what the agent found (show to user)
- **Questions** — what the agent needs answered (show to user)

Present both to the user and **wait for answers.**

### Round 2+: Resume with answers

Resume the SAME agent (using SendMessage with the agent ID) and feed the user's answers:

```
SendMessage(
  to: "{agent_id_from_round_1}",
  prompt: "User's answers to your questions:\n\n{user's answers}"
)
```

The agent continues with full prior context and either:

- Returns **more questions** → present to user, repeat
- Returns **task spec** → agent writes to `tasks/`, done

### Termination

When the agent returns a task spec:

- Confirm the spec path with the user
- Report: "Task spec written to `tasks/...`. Ready to `/build` when you want to proceed."

## IMPORTANT

- **NEVER run the architect as a one-shot batch job.** It MUST ask questions and wait for answers.
- **ALWAYS use SendMessage for rounds 2+** — this preserves the agent's deep context.
- **NEVER produce the task spec in round 1** — the first round is always research + questions.
- **Pre-fetch the context docs BEFORE launching the agent** — saves sequential reads.
- Present the agent's questions clearly to the user. Don't paraphrase or skip questions.

## User's request

{{input}}
