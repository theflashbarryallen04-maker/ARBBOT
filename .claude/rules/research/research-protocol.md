---
description: "Research protocol for investigating exchanges, funding rates, and arbitrage opportunities"
globs: ["research/**"]
---

# Research Protocol Rules

## Report Structure

Every research report MUST follow this structure:

```markdown
# Research: {Topic}
**Date:** YYYY-MM-DD
**Type:** API | Funding Rate | Market | Strategy | Risk | Infrastructure
**Status:** DRAFT | VERIFIED | OUTDATED

## Executive Summary
- Key finding 1
- Key finding 2
- Key finding 3

## Methodology
{Sources checked, how data was gathered}

## Findings
{Organized by sub-topic, with data tables}

## Risks & Limitations
{What could go wrong, what couldn't be verified}

## Recommendations
{Prioritized action items}

## Sources
{Every URL referenced}
```

## Data Standards

- All rates as percentages with 4+ decimal places (e.g., 0.0100%)
- All timestamps in UTC ISO-8601
- All prices with full precision (no rounding)
- All fees as percentages AND absolute amounts where possible
- Note the data collection time — stale data is dangerous

## Verification

- Cross-reference 2+ sources for every claim
- Test API endpoints yourself (read-only) when possible
- Mark unverified claims explicitly: "[UNVERIFIED]"
- If official docs contradict community reports, note both

## NEVER

- Fabricate data — say "could not find" instead
- Present estimates as facts — mark them clearly
- Skip risk analysis
- Write vague conclusions — always quantify
- Ignore the date — market data goes stale fast
