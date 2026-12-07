# Not Yet Functional

Running list of UI that exists in the app but isn't backed by real
functionality yet — things intentionally deferred while building the
UI/data-collection layer first. Distinct from `docs/future-ideas.md`
(which is unbuilt product vision); everything here already has a page,
button, or form in the app that a user can click today.

Update this file as new stubs are added or items get resolved.

---

# Conversational Replanning (AI-assisted, partial)

**Where:** `/assistant` — a real chat interface backed by an OpenAI
integration (`features/assistant/`), now routed through an AI-assisted
planning pipeline (`features/planning/services/`) per
`docs/requirements/scheduling refactoring.md`.

**What works:** four intents — "I missed activity X," "move upcoming
activity X to [day]," "move commitment X to [day]" (manually-added, one-time
commitments only — see below), and "prioritize/deprioritize goal X" —
chained classifiers (`classifyIntent.ts`, unifying `extractIntent.ts`,
`extractFutureRescheduleIntent.ts`, `extractCommitmentMoveIntent.ts`, and
`extractPriorityChangeIntent.ts`) turn a message into a `PlanningTrigger`.
Supported active-week plan questions are read-only. Current-week work-late and
vacation requests can also be previewed and confirmed. The AI move flow is:

```
AI Planner (aiPlanner.ts) — proposes structured PlanningOperations
        ↓
applyPlanningOperations.ts — applies them to a snapshot (never the DB),
        using the deterministic engine's own placement (placeOccurrence)
        ↓
planningValidator.ts — checks the resulting week against hard constraints
        ↓
planningLoop.ts — bounded retry (MAX_PLANNING_ATTEMPTS = 3): invalid
        attempts feed their violations back to the AI for a revised proposal
        ↓
proposeReplan.ts — returns an ephemeral proposal (summary + operations +
        plain-language change list) to the chat UI for review
        ↓
User clicks [Accept Changes] / [Keep Current Plan]
        ↓
confirmReplan.ts — re-validates the *exact* operations fresh against
        current DB state, then commits the approved changes with the
        transactional confirm_replan RPC.
```

The AI only ever proposes *which* activities move and to roughly *which
day* (`targetDate`) — the deterministic engine's existing slot-search
(`placeOccurrence`) always decides the exact time, same principle as
before, now generalized from one activity to a whole-week, multi-operation
proposal. Every AI planning attempt is logged to `ai_planning_events`
(trigger, model, attempts, tokens, result), which also backs a simple
per-user daily/monthly planning limit (`AI_DAILY_LIMIT`/`AI_MONTHLY_LIMIT`).
It does not cover every AI call; end-to-end accounting remains open in #12.

**What's still missing:**
- **Google Calendar commitments can't be rescheduled — by design, not yet
  built.** `MOVE_COMMITMENT` only ever applies to a commitment with
  `source = "Manual"` (a one-time entry from Add Activity); a commitment
  synced from Google Calendar is never given an id in the AI's context
  (`buildPlanningContext.ts`), so it can never be referenced or moved. This
  is because the Google Calendar integration is read-only
  (`calendar.readonly` OAuth scope — see `features/calendar/services/`) and
  its sync does a hard delete-and-replace of the week's Google-sourced rows
  on every run with no merge logic, so even a local-only edit would silently
  revert on the next sync. Making Google-sourced commitments reschedulable
  would require requesting write OAuth scope, re-consent from existing
  users, and new Google Calendar API write calls — a materially bigger
  feature than the local, Manual-only version built so far.
- Commitment moves are also day-only (no exact-time picking) and
  move-only — no add/remove-commitment via chat yet. Manual commitments
  can also be edited outside chat.
- Questions outside the active week and questions without clear, stored
  rationale still have limited answers.
- Work-late and vacation changes outside the active week remain unsupported.
- `SWAP_ACTIVITIES`, `CHANGE_DURATION`, `SPLIT_ACTIVITY` operation types —
  the AI planner can currently only propose `MOVE_ACTIVITY`, `ADD_ACTIVITY`,
  `REMOVE_ACTIVITY`, `CHANGE_PRIORITY`.
- Recovery spacing is enforced for workouts explicitly classified Hard.
  Activities with legacy exercise names alone are not subject to that rule.
- **Persisted proposals** — a proposal is ephemeral (computed server-side,
  echoed to the client, re-validated fresh on accept), not stored in a
  `planning_proposals` table with the DRAFT/PENDING_USER/ACCEPTED/...
  status lifecycle the requirements doc describes. Works fine within one
  chat session; doesn't survive a page reload between propose and accept.
- Usage-limit *enforcement* is real but intentionally simple — flat env-
  configured daily/monthly caps per user, no tiers, no admin UI to view or
  adjust them.
- Model routing beyond one configurable model (`AI_PLANNER_MODEL` env var,
  defaults to `gpt-4o-mini` for every AI call in this pipeline).
- **Persisted chat history** — conversations are client-side state only
  and reset on page reload. Deliberately deferred for this first pass;
  would need a new `chat_messages` table + migration.

---

# Hosted account-deletion validation

**Where:** `/settings` (`features/settings/`). Self-service deletion is implemented
and passed local browser tests with disposable accounts.

**Still deferred:** Hosted staging testing needs the server-only
`SUPABASE_SERVICE_ROLE_KEY`. Calendar-connected accounts remain blocked while
automatic revocation is disabled. See [account-deletion.md](account-deletion.md)
and [session-handoff.md](session-handoff.md).

---

# Analytics

**Where:** Not implemented anywhere in the app.

**What's missing:** `docs/requirements/onboarding-flow.md` specifies
events to track (Onboarding Started, Calendar Connected/Skipped, Goal
Added, Activity Added, Availability Completed, Preferences Completed,
Plan Generated, Onboarding Completed) — no analytics provider is wired
up yet, so none of these currently fire anywhere.

---

# Apple Calendar / Microsoft Outlook

Explicitly out of scope per `docs/requirements/onboarding-flow.md`'s own
"Out of Scope (MVP)" section — listed here only for completeness.
