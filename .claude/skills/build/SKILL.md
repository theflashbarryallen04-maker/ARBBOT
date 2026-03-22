---
description: "Self-correcting implementation loop. Takes a task spec → implements → enforces rules → tests → self-audits → fixes. Max 3 correction rounds."
user_invocable: true
---

# /build — Self-Correcting Implementation

Orchestrate a builder → reviewer loop until the reviewer reports zero violations.

## How to orchestrate

### Step 0: FIND TASK SPEC

Find the task spec: use the path provided by the user, or find the most recent `READY_FOR_IMPLEMENTATION` file in `tasks/`.

Read the task spec completely.

### Step 1: PRE-FETCH CONTEXT (parallel)

**Before launching the builder agent**, read these in parallel (single message, multiple tool calls):

1. `rules/LESSONS.md`
2. `rules/DECISION_LOG.md`
3. Every file listed in "Files to Modify" in the task spec
4. Run `bash .claude/hooks/resolve-context.sh <filepath> --content` for each file in the spec

### Step 2: LAUNCH BUILDER (Round 1)

Launch the builder agent with all pre-fetched context:

```
Agent(
  subagent_type: "builder",
  prompt: "
<task_spec>
{full task spec content}
</task_spec>

<prefetched_context>
<lessons>
{content of LESSONS.md}
</lessons>
<decision_log>
{content of DECISION_LOG.md}
</decision_log>
</prefetched_context>

<files_to_modify>
<file path="{filepath1}">
{current file content}
</file>
...
</files_to_modify>

<scoped_rules>
<rules for="{filepath1}">
{resolve-context.sh output}
</rules>
...
</scoped_rules>

Context docs and file contents are pre-loaded above — do NOT re-read them.
Go straight to Phase 1 (context analysis).
"
)
```

### Step 3: LAUNCH REVIEWER

After the builder completes, launch the reviewer agent to audit the changes:

```
Agent(
  subagent_type: "reviewer",
  prompt: "
Audit all files in the task directory tree. Run `git diff --name-only` to find changed files.

For each file:
1. Read it. Check against every rule via resolve-context.sh.
2. Run the safety audit (financial, execution, API, state, secret).
3. Check for dead code and unused imports.

Task context:
<task_spec>
{full task spec content}
</task_spec>
"
)
```

### Step 4: EVALUATE REVIEWER RESULT

Parse the reviewer's output:

- **Zero violations:** Done. Report success to user. Suggest `/review` for user-facing review.
- **Violations found:** Resume the builder to fix them (Step 5).

### Step 5: RESUME BUILDER WITH VIOLATIONS (Round 2+)

Resume the SAME builder agent with the reviewer's findings:

```
SendMessage(
  to: "{builder_agent_id}",
  prompt: "
The reviewer found these violations. Fix them all.

{reviewer's full output — VERBATIM, not summarized}
"
)
```

Then go back to Step 3 (launch reviewer again).

### Loop limit: max 3 rounds

If after 3 builder→reviewer rounds violations still remain, STOP and present to the user:

> 3 correction rounds complete. These violations remain:
>
> - [list from reviewer's latest output]
>
> Options:
> (a) Continue trying
> (b) Skip these violations
> (c) Change approach

### Final: REPORT

When the loop terminates, show a summary:

- Files created/modified
- Rounds completed
- Violations caught and fixed (across all rounds)
- Test status
- Task file status (should be `AWAITING_REVIEW`)

## IMPORTANT

- **NEVER implement code yourself.** Always dispatch the builder agent.
- **NEVER skip the reviewer.** Every builder round is followed by a reviewer round.
- **Pre-fetch ALL context before launching** — saves the builder from sequential reads.
- **Use SendMessage for builder rounds 2+** — preserves full context from prior implementation.
- **Launch a fresh reviewer each round** — reviewer is stateless, reads current file state.
- **Pass reviewer output VERBATIM to the builder.** Do not summarize or filter.

## Input

{{input}}
