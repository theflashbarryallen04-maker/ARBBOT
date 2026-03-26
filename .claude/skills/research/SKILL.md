---
description: "Deep research agent for investigating exchange APIs, funding rate data, market conditions, and arbitrage opportunities. Use when the user wants to research, investigate, or analyze markets/exchanges/rates."
user_invocable: true
---

# /research — Deep Market & Exchange Research

Launch the researcher agent for structured investigation of exchanges, funding rates, APIs, and market conditions.

## How to orchestrate

### Step 0: CLASSIFY THE RESEARCH TOPIC

Determine what kind of research is needed:

| Signal                                                    | Research type          |
| --------------------------------------------------------- | ---------------------- |
| "What APIs does X have?"                                  | Exchange API research  |
| "What are the funding rates for..."                       | Funding rate research  |
| "How does X exchange work?"                               | Exchange research      |
| "What's the best approach for..."                         | Strategy research      |
| "Compare X and Y"                                         | Comparative research   |
| "What are the risks of..."                                | Risk research          |
| "How do others solve..."                                  | Competitor research    |

### Step 1: PRE-FETCH CONTEXT

Read existing research and relevant rules in parallel:

1. `rules/EXCHANGE_API.md` (if it exists)
2. `rules/FUNDING_RATE_ARB.md` (if it exists)
3. Any existing research reports in `research/` on the same topic (check with Glob)

### Step 2: LAUNCH RESEARCHER

```
Agent(
  subagent_type: "researcher",
  prompt: "
<research_request>
{user's full request text}
</research_request>

<existing_context>
{any pre-fetched rules or prior research on this topic}
</existing_context>

<research_type>
{classified type from Step 0}
</research_type>

Conduct thorough research on this topic. Use WebSearch and WebFetch extensively.
Cross-reference multiple sources. Quantify everything possible.
Write your report to research/{date}-{topic}.md.
"
)
```

### Step 3: VERIFY WITH /critic

When the researcher returns, **always** offer verification:

> "Ресёрч готов. Запускаю `/critic` для проверки достоверности?"

If user agrees (or doesn't object) — invoke `/critic` on the research report.
If user explicitly declines — skip to Step 4.

### Step 4: PRESENT FINDINGS

When verification is complete (or skipped):

1. Show the **Executive Summary** to the user
2. If `/critic` was run — show verification summary (verified/unverified/issues count)
3. Note the full report location
4. Ask if they want to:
   - Dive deeper into any finding
   - Use findings to `/architect` a feature
   - Research a related topic

### Step 5: FOLLOW-UP (if requested)

If user wants deeper research on a sub-topic, launch a new researcher agent:

```
Agent(
  subagent_type: "researcher",
  prompt: "
Follow-up research. Previous report: research/{previous-report}.md

<follow_up_question>
{user's question}
</follow_up_question>

Read the previous report first, then investigate the follow-up question.
Append findings to the existing report OR create a new one if the topic diverged.
"
)
```

## IMPORTANT

- **Always launch the researcher agent** — don't try to do research yourself in the main conversation
- **Pre-fetch existing research** — the researcher should build on prior findings, not repeat them
- **Present the executive summary** — don't dump the full report into the conversation
- **Offer next steps** — research should lead to action (architect a feature, update rules, etc.)
- **The researcher has web access** — it can search the web and fetch URLs for real-time data

## Input

{{input}}
