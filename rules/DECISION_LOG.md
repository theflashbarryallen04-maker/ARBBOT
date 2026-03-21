# Decision Log v1.0.0

Bad architectural/trading decisions caught during implementation. The `/architect` reads this during planning, and `/build` reads it before implementing — so the same mistake doesn't repeat.

## Format

```markdown
### D-{NNN}: {Short title}

- **Date:** YYYY-MM-DD
- **Component:** {filepath}
- **What happened:** {What the agent did}
- **Why it was wrong:** {Why it broke the bot or violated safety rules}
- **Correct approach:** {What should have been done instead}
- **Category:** {FINANCIAL | EXECUTION | API | STATE | ARCHITECTURE}
```

## Categories

| Category       | Meaning                                        | Example                                                    |
| -------------- | ---------------------------------------------- | ---------------------------------------------------------- |
| FINANCIAL      | Calculation error or precision issue            | Using float for funding rate calculation                    |
| EXECUTION      | Order execution safety violation                | Placing leg 2 without confirming leg 1                     |
| API            | Exchange API misuse                             | Retrying POST order without checking status                |
| STATE          | Inconsistent internal state                     | Marking position closed before exchange confirmation       |
| ARCHITECTURE   | Wrong module boundary or dependency direction   | Strategy importing directly from connector implementation  |

## Entries

_(none yet — entries will be added as bad decisions are caught)_
