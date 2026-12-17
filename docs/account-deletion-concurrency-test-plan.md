# Account deletion concurrency test plan

This plan is for an isolated Supabase test project only. Do not run it against production: the tests intentionally create, lock, and delete account-deletion rows.

## Preconditions

- Create a disposable Supabase project with the same migrations and Edge Function code as the candidate release.
- Use a disposable Auth user and record its UUID as `TEST_USER_ID`.
- Apply the candidate migration `20261217170000_serialize_account_restore_and_finalization.sql` to that test project only.
- Connect with two independent PostgreSQL sessions (for example, two `psql` terminals) using a database role permitted to `SET ROLE authenticated` and `SET ROLE service_role`.
- Use a fresh test user for each scenario. Never substitute a real user's UUID.

The examples below use `00000000-0000-4000-8000-000000000001` as a placeholder UUID. Replace it with the disposable test user's UUID.

## Fixture

Run once before each scenario, from an administrative test connection:

```sql
INSERT INTO public.account_deletions (user_id, requested_at, scheduled_for, status)
VALUES (
  '00000000-0000-4000-8000-000000000001',
  now() - interval '31 days',
  now() - interval '1 minute',
  'pending'
)
ON CONFLICT (user_id) DO UPDATE
SET requested_at = EXCLUDED.requested_at,
    scheduled_for = EXCLUDED.scheduled_for,
    status = 'pending';
```

## Scenario A — finalizer claim wins

1. In session A, claim the due request and keep the transaction open:

```sql
BEGIN;
SET LOCAL ROLE service_role;
SELECT public.claim_account_deletion('00000000-0000-4000-8000-000000000001');
-- Expect true. Do not commit yet.
```

2. In session B, set the authenticated user's JWT subject and attempt restoration. This statement should wait while session A holds the row lock:

```sql
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
SELECT public.cancel_my_account_deletion();
```

3. Commit session A. Session B should then return `finalizing`.
4. Commit session B.
5. Verify the row remains with `status = 'deleting'`.

Expected result: restoration cannot cancel a request after the finalizer has claimed it.

## Scenario B — restoration wins

1. Reset the fixture.
2. In session B, delete the pending request but keep the transaction open:

```sql
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
SELECT public.cancel_my_account_deletion();
-- Expect restored. Do not commit yet.
```

3. In session A, attempt the finalizer claim. This statement should wait for session B:

```sql
BEGIN;
SET LOCAL ROLE service_role;
SELECT public.claim_account_deletion('00000000-0000-4000-8000-000000000001');
```

4. Commit session B. Session A should return `false`.
5. Commit session A and verify no row exists for the test user.

Expected result: once restoration deletes the pending request, the finalizer cannot claim it.

## Scenario C — retry after a partial finalizer failure

1. Reset the fixture.
2. Claim the request and commit:

```sql
BEGIN;
SET LOCAL ROLE service_role;
SELECT public.claim_account_deletion('00000000-0000-4000-8000-000000000001');
COMMIT;
```

3. Simulate a worker failure after the claim by doing no further cleanup.
4. On the next scheduled attempt, call the claim again:

```sql
SELECT public.claim_account_deletion('00000000-0000-4000-8000-000000000001');
```

Expected result: `true` while the due row remains in `deleting`, allowing cleanup to retry.

## Scenario D — repeated scheduling cannot reset a claimed request

1. With the row in `deleting`, set the authenticated user's JWT subject as in Scenario B.
2. Call `public.schedule_my_account_deletion()`.

Expected result: the function returns the existing `deleting` state and does not move `scheduled_for` forward. Verify the timestamp is unchanged.

## Evidence to record

For every scenario, record both session outputs, transaction order, final row state, database version, migration version, and test timestamp. Also run negative permission checks:

- `anon` cannot execute any of the three RPCs.
- `authenticated` can execute only `cancel_my_account_deletion()` and `schedule_my_account_deletion()`.
- `service_role` can execute only `claim_account_deletion(uuid)` among these RPCs.

These SQL scenarios verify database locking and RPC grants only. They do not replace Deno runtime tests for the three Edge Functions, Storage failure/retry tests, or an end-to-end disposable-account deletion test.

## Release gate

Do not apply the migration or deploy the Edge Functions to production until all scenarios above pass in an isolated project, the Deno/Storage integration tests pass, and the release owner explicitly approves production rollout.
