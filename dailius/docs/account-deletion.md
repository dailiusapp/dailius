Settings requires the current password and explicit DELETE confirmation. The
server verifies the current session, signs in with its email, compares the
returned user ID, and passes only that verified ID to Supabase Auth. Configure
SUPABASE_SERVICE_ROLE_KEY only in the server environment. The admin module
imports server-only and uses a separate client without cookie persistence.

Auth deletion cascades to profiles, goals, activities, availability,
preferences, constraints, onboarding progress, commitments, planning events,
weekly plans, and their dependent scheduled blocks and activity-goal links.
The independent waitlist address survives. Hosted infrastructure logs and
backups are outside this application transaction. Staging has no external
per-user analytics deletion integration in the reviewed source.

Apply both account-deletion migrations before enabling this flow. The server
blocks deletion of connected accounts by default. Before setting
`DAILIUS_CALENDAR_DEDICATED_PROJECT_VERIFIED=true`, the operator must verify
the Google Cloud project's full OAuth client and grant usage is dedicated to
Dailius Calendar. The repository establishes only this app's calendar.readonly
scope. Google revocation affects the user's grants across the entire project.

After fresh sign-in and confirmation, the enabled flow posts the owner's stored
refresh token to Google's revocation endpoint. Only HTTP 200 permits removal of
the matching connection. The database protects a concurrently replaced grant.
A timeout, ambiguous response, or provider error preserves the account. If Google
revokes access but account deletion fails, the user can lose Calendar access
while retaining the account. The flow makes no Calendar event mutations.

Successful deletion is followed by local sign-out. Protected Dailius routes
revalidate the user through Auth. Already-issued JWTs can remain
cryptographically valid until expiry; deleting the account does not rewrite
their expiration. A failed or lost deletion response never displays success.
