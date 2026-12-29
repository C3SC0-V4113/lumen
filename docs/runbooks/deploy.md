# Staging deploy runbook

## Credentials and resources

The `staging` GitHub environment requires:

- `CLOUDFLARE_ACCOUNT_ID` for the account already selected in `wrangler.jsonc`.
- `CLOUDFLARE_API_TOKEN` scoped to that account with Workers Scripts: Edit, D1: Edit, and Workers
  R2 Storage: Edit. Do not grant zone, DNS, user, or account-wide administration permissions.

The workflow is triggered by pushes to `main`. It calls the reusable Quality and Playwright
workflows as dependent jobs (Playwright covers Chromium, Firefox and WebKit). The deploy job waits for both, builds the staging Worker, applies D1
migrations, deploys, and checks `https://lumen-staging.cescovalledev.workers.dev` and the primary
response headers. Deploys are serialized and an active deploy is never cancelled by a newer push.
Every deploy command must include `--env staging`; the top-level Wrangler environment is local-only
and has `workers_dev: false` as an additional guard.

If an authorized operator must deploy manually, use the staging environment explicitly:

```sh
export CLOUDFLARE_ENV=staging
pnpm run build
pnpm exec wrangler d1 migrations apply lumen-staging --remote --env staging
pnpm exec wrangler deploy --env staging
```

Build before applying migrations or deploying. Astro's Cloudflare adapter writes the selected
environment to `dist/server/wrangler.json`; Wrangler uses this redirected config when deploying
the build. A staging build freezes staging `vars` into the Worker bundle. A local build can therefore
deploy local `SITE_URL` and `SITE_ENV` values if it is reused for staging. Rebuild with
`CLOUDFLARE_ENV=staging` for every manual staging deploy.

The R2 binding is configured as `lumen-staging-media`; create that bucket in the account before the
first staging deploy. Resource provisioning is not part of the workflow.

## Enable the CMS on staging

Run once, from an authorized operator environment, after the deploy that adds the auth tables. Until
then the public site works, the auth pages answer 503 and `/cms` answers 404.

1. Set the secret. Generate it with `openssl rand -base64 48` and paste it at the prompt:

   ```sh
   pnpm exec wrangler secret put BETTER_AUTH_SECRET --env staging
   ```

2. Create the first admin's invitation. The link is printed once and lasts 72 hours; the SQL file
   holds only its hash. The script refuses to replace a file, so delete it once it has run.

   ```sh
   pnpm run auth:invite-admin --email you@example.com --name "Your name" \
     --origin https://lumen-staging.cescovalledev.workers.dev --sql invite.sql
   pnpm exec wrangler d1 execute lumen-staging --remote --env staging --file invite.sql
   rm invite.sql
   ```

3. Open the link, choose a password and sign in. Then check the Worker's CPU time and `exceededCpu`
   outcomes, as [ADR 0010](../adr/0010-password-hashing.md) explains.

Do not enable Workers Logs, Logpush or other request logging before redacting `/cms/invite` and
`/cms/reset` URLs, which carry one-time tokens, in the request line and in the `Referer` header; `wrangler tail` shows them live. See
[ADR 0009](../adr/0009-authentication-and-sessions.md).

The same script is the way back in when no admin can sign in: invite an address that has no account.

## Roll back a Worker version

Find the previous healthy Worker version in the Cloudflare dashboard, then run from an authorized
operator environment:

```sh
pnpm exec wrangler rollback --env staging <version-id>
```

Worker rollback does not reverse D1 schema changes. Keep migrations backward compatible with the
currently deployed Worker and use a forward migration for schema correction.

## Recover from a failed D1 migration

1. Stop further staging deploys while diagnosing the failed migration.
2. Inspect the GitHub Actions log and current migration state in the Cloudflare dashboard.
3. If the migration did not apply, correct it before its first successful application, or add a new
   forward migration if any statements already took effect.
4. Verify the correction against local D1 with `pnpm run db:migrate:local` and the integration test.
5. Merge the correction through the normal quality/E2E gates. CI applies pending migrations before
   deploying the Worker.

Do not manually mark an unapplied migration as applied or edit a migration already recorded as
successful in staging. If state is ambiguous, preserve the database and prepare a reviewed forward
migration.
