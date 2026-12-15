# PROMPTS — Chronological Log of Every Prompt Sent to AI Tools

> Required artifact. Every raw prompt (including failed attempts) is logged in order.

## 1. Initial brief handoff
- **Prompt:** "The above uploaded pdf explains the problem that i am trying to solve and i want u to go through the pdf and understand the problem and I want u to use node js and express js for backend and mysql for databse connection and reactjs for frontend and i want u to devide the entire problem into small steps .start from backend and database connection."
- **Outcome:** AI summarised the brief, produced a phased plan; I chose Docker Compose for MySQL and to build Phase 0+1 first.

## 2. Phase 1 build
- **Prompt:** "yes start phase 2"
- **Outcome:** AI implemented the three mutation endpoints with ledger-first idempotency,
  guarded atomic pick, sorted-lock move, and an end-to-end scenario script. Scenario
  found a validation bug in the move route (AI-authored), fixed and re-run: all checks pass.

## 3. Phase 3 build
- **Prompt:** "yes"
- **Outcome:** AI added GET /inventory/{bin}, GET /transactions/{bin} and the SSE stream
  with an initial snapshot + post-commit pushes; scenario extended with a measured SSE
  latency check (9ms observed). All 27 checks pass.

## 4. Phase 4 build
- **Prompt:** "next phase"
- **Outcome:** AI built the React supervisor dashboard (Vite + SSE via dev proxy):
  live bin cards, ledger panel, scanner simulator. Verified end-to-end through the
  proxy (initial snapshot + push 54ms) with a temporary node script after an inline
  `node -e` one-liner failed due to PowerShell quoting — logged as an AI mistake.

## 5. Dashboard redesign to mockup
- **Prompt:** "build frontend like the above image and maintain consistent styling across the system" (with a UI mockup image attached)
- **Outcome:** AI rebuilt the dashboard to match the mockup (dark sidebar nav, stat cards,
  bin table with search + status chips, real-time feed, Receive/Pick/Move forms, global
  transaction history, API docs view) with a shared design-token stylesheet. Added
  GET /inventory (bin list) and GET /transactions (global recent + counters) to support
  it. Three AI-authored bugs were caught via browser console/screenshots and the SSE
  frame content (see DECISIONS "AI was wrong" items 6-7). Scenario suite re-run: all pass.

## 6. Phase 5 build
- **Prompt:** "yup execute phase5"
- **Outcome:** AI wrote `npm run bench` (load benchmark: concurrent receive/pick/move
  writers, read workers, SSE push latency under load, p50/p95/p99 reporting, bench-bin
  cleanup). First run exceeded its 120s foreground timeout and completed in the
  background; results recorded in README (Performance).

## 7. Phase 6 build
- **Prompt:** "execute phase 6"
- **Outcome:** AI finalized docs: DECISIONS summary ("what works / partly works / not
  done"), DESIGN read-endpoints section, README performance + bench instructions,
  prompt log. Final regression scenario run before the last commit.

_(subsequent prompts will be appended as work continues)_
