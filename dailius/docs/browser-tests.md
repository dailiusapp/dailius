# First-user browser tests

From the application directory (`dailius/`), use Node 22, Docker, and Supabase CLI 2.75.0. Run:

```sh
npm ci
npx playwright install --with-deps chromium
npm test
bash supabase/tests/run-confirm-replan.sh
npm run test:e2e
```

The browser command starts a dedicated local Supabase project, applies the migrations, and removes its volumes on exit. Leave ports 3100, 3101 and 55420–55424 free. After an interrupted run, inspect the dailius-e2e containers and run `supabase stop --workdir <temporary-stack-directory> --no-backup` for the interrupted project. Use a clean checkout without personal environment files.

The suite registers a unique address, follows its local Mailpit confirmation link in the registering browser, and resumes manual onboarding. It skips Google Calendar. A loopback OpenAI fixture selects the actual Gym block and proposes moving it from Wednesday to Thursday. The development server fixes the planning date while authentication uses real time. The recovery test temporarily rejects plan insertion for its own user. Each case deletes its user, and stack teardown discards the mailbox and database. For a failure inspect `npx playwright show-report` locally or download the CI report and trace.

## Separate live integration smoke check

For a separately authorized integration check, use a disposable account, a dedicated test calendar with one synthetic busy event, and a test OpenAI project. Follow the email link, connect the test calendar during onboarding, generate a week, and check that its activities avoid the busy event. Ask the assistant to move a missed session, review the proposed date, accept, and reload the weekly plan. Revoke the calendar grant and remove the test user and event afterward. The automated suite requires no Google or OpenAI credentials.
