---
description: "Post-work audit + feedback routing. Runs after /build or any edit. Scales to task size — fast for small changes, thorough for big ones. Only /review can mark a task DONE."
user_invocable: true
---

# /review — Audit & Route Feedback

The final gate in the pipeline. Runs after any work — whether `/build` on a big feature or a quick single-file fix. Scales automatically to the size of the change.

**Only `/review` can mark a task `DONE`.** `/build` sets `AWAITING_REVIEW`. Quick fixes without task files still get audited.

## How to orchestrate

### Step 0: DETECT SCOPE

Check what changed:

```bash
git diff --name-only
```

Count the changed files and classify the scope:

| Changed files | Scope     | What happens                                                               |
| ------------- | --------- | -------------------------------------------------------------------------- |
| 1-2 files     | **Light** | Skip reviewer agent. Run enforce-rules.sh directly. Ask user "looks good?" |
| 3+ files      | **Full**  | Launch reviewer agent for thorough audit                                   |

### Step 1: AUDIT

#### Light scope (1-2 files)

Run enforce-rules.sh on each changed file directly:

```bash
for f in $(git diff --name-only); do
  CLAUDE_FILE_PATH="$f" bash .claude/hooks/enforce-rules.sh
done
```

Read each changed file. Quick-check:

- Rule compliance (the hook output tells you)
- Does the change make sense in context? (read consumers, check dependencies)

Report in 3-4 lines:

> **Light review:** 2 files changed. enforce-rules passed. Changes look correct in context.
> Anything you want to flag?

#### Full scope (3+ files)

Launch the reviewer agent + read the task file, in parallel:

```
Agent(subagent_type: "reviewer", prompt: "Audit all files from: git diff --name-only. Check rules + safety.")
Read the active task file from tasks/
```

Present the reviewer's report:

- Rule violations (if any)
- Safety issues (if any)
- Test status

### Step 2: COLLECT USER FEEDBACK

User can say:

- "Looks good" / "approve" / "ship it" → go to Step 4 (mark done)
- Describes issues → classify each one (Step 3)

### Step 3: CLASSIFY & ROUTE (if issues found)

For each issue the user or reviewer found:

| Classification         | Signal                                            | Action                                        |
| ---------------------- | ------------------------------------------------- | --------------------------------------------- |
| **Quick fix**          | Wrong value, typo, missing check, 1 file          | Fix right now in conversation                 |
| **Builder correction** | Implementation wrong, behavior is off, multi-file | Resume `/build` with corrections              |
| **Re-architect**       | Spec was wrong, missed edge case, scope change    | Resume `/architect` → updated spec → `/build` |
| **New feature**        | Entirely new requirement                          | Fresh `/architect`                            |

After fixes → **run `/review` again** (the pipeline loops until clean).

### Step 4: MARK DONE

Only reach here when:

- Audit passed (automated + user)
- User said "looks good" or "approve"

Then:

1. If task file exists → set status to `DONE`
2. Log any violations that slipped through to `rules/LESSONS.md`
3. Report:

> Task marked DONE. {N} files shipped, {M} violations caught and fixed during review.

## Input

{{input}}
