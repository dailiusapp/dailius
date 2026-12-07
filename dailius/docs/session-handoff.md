# Session handoff — 2026-12-07

Project context only; this is not authorization to push, deploy, or run SQL.

## Verified staging release

- [PR #14](https://github.com/dailiusapp/dailius/pull/14) merged into `staging` at `4142289916791654270ecca04577e13d0485b94e`. The [staging deployment](https://dailius-git-staging-dailius.vercel.app) was ready and its login page responded. The release did not change `main`.
- [GitHub CI](https://github.com/dailiusapp/dailius/actions/runs/47941555818) passed 162 unit tests (one skipped), the PostgreSQL migration/rollback/concurrency checks, and the first-user Chromium suite. ESLint and TypeScript passed locally. The browser suite uses disposable accounts and fixtures; a passing build does not mean every hosted feature has been exercised.
- Vercel Preview and Production share the hosted Supabase database. The five release scripts were approved for and applied to it in one migration, `20261207225723` (`integrate_dailius_issues_3_7_9_11`), and the resulting schema was verified. See [atomic-writes.md](atomic-writes.md) before changing migration history.

## Ready for review

| Issue | What to check |
| --- | --- |
| [#3](https://github.com/dailiusapp/dailius/issues/3) | A reload or lost response can recover the same weekly-generation result without a duplicate plan. A deliberate regeneration is still possible. |
| [#4](https://github.com/dailiusapp/dailius/issues/4) | Browser CI covers registration confirmation, resumed onboarding, generation/retry, and rejecting and accepting a replan. |
| [#7](https://github.com/dailiusapp/dailius/issues/7) | Preview a work-late or vacation change for the active week; rejection changes nothing and acceptance is saved atomically. |
| [#8](https://github.com/dailiusapp/dailius/issues/8) | Ask a supported active-week planning question; the answer uses the signed-in user's plan and makes no schedule changes. |
| [#9](https://github.com/dailiusapp/dailius/issues/9) | Configure protected windows and check elapsed recovery between explicitly classified Hard workouts. |

All five issues are in GitHub's native **In review** status, with testing steps in the issue comments. Use disposable accounts for tests that change data.

## Hosted tests deferred

- [#6 — Google Calendar import](https://github.com/dailiusapp/dailius/issues/6): Code is deployed and fixture tests passed. For hosted testing, configure a Calendar OAuth web client and set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `APP_URL` in Vercel **Preview → staging**. Set `APP_URL` to `https://dailius-git-staging-dailius.vercel.app` and register `https://dailius-git-staging-dailius.vercel.app/auth/google/callback` as the authorized redirect URI. Redeploy staging after configuration. Use a fresh disposable Dailius login and a Google test account with synthetic events. A regular Dailius login on staging can replace that same user's live Calendar connection in the shared database.
- [#11 — Account deletion](https://github.com/dailiusapp/dailius/issues/11): Code and schema are deployed and the isolated browser flow passed locally. Hosted testing still needs the server-only `SUPABASE_SERVICE_ROLE_KEY` on the staging preview. Never use a real account for a deletion test. Keep Calendar revocation disabled until the Google OAuth project is verified as dedicated to Dailius Calendar. See [account-deletion.md](account-deletion.md).

Neither #6 nor #11 was moved to In review. Do not put credentials in Markdown or commits.

## Resume notes

- [#12 — AI usage limits and cost accounting](https://github.com/dailiusapp/dailius/issues/12) is outside this release. Use GitHub issues for the current backlog.
- Calendar sync, onboarding, and generation remain separate transactions. The time-zone and DST decisions are in [planning-time-rules.md](planning-time-rules.md).
- Ask before choosing unclear product behavior. Distinguish local implementation, verification, migration, deployment, and hosted tests. Use lighter Codex models for routine changes and higher effort for difficult planning or debugging.
