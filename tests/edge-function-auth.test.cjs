const fs = require("node:fs");
const assert = require("node:assert/strict");

const config = fs.readFileSync("supabase/config.toml", "utf8");
const push = fs.readFileSync("supabase/functions/web-push/index.ts", "utf8");
const finalize = fs.readFileSync("supabase/functions/finalize-account-deletions/index.ts", "utf8");
const deleteAccount = fs.readFileSync("supabase/functions/delete-account/index.ts", "utf8");
const restoreAccount = fs.readFileSync("supabase/functions/restore-account/index.ts", "utf8");
const webPush = fs.readFileSync("supabase/functions/web-push/index.ts", "utf8");
const deleteListing = fs.readFileSync("supabase/functions/delete-listing/index.ts", "utf8");
const photoModeration = fs.readFileSync("supabase/functions/moderate-listing-photo/index.ts", "utf8");
const app = fs.readFileSync("app.js", "utf8");
const sellerPhone = fs.readFileSync("supabase/functions/get-seller-phone/index.ts", "utf8");

assert.match(config, /\[functions\.web-push\]\s*verify_jwt\s*=\s*false/);
assert.match(config, /\[functions\.finalize-account-deletions\]\s*verify_jwt\s*=\s*false/);
const unverifiedFunctions = [...config.matchAll(/\[functions\.([^\]]+)\]\s*verify_jwt\s*=\s*false/g)].map(match => match[1]).sort();
assert.deepEqual(unverifiedFunctions, ["finalize-account-deletions", "web-push"], "Only endpoints with independent secret validation may disable JWT verification.");

// The webhook path must compare its private header against the stored secret.
assert.match(push, /body\.action\s*===\s*"notification_webhook"/);
assert.match(push, /x-webhook-secret/);
assert.match(push, /cfg\.webhook_secret/);

// User-facing push subscription actions must independently validate a real user token.
assert.match(push, /startsWith\("Bearer "\)/);
assert.match(push, /auth\.getUser\(token\)/);
assert.match(push, /body\.action\s*===\s*"subscribe"/);
assert.match(push, /body\.action\s*===\s*"unsubscribe"/);

// The scheduled deletion endpoint must reject requests without the private cron secret.
assert.match(finalize, /x-cron-secret/);
assert.match(finalize, /verify_account_deletion_cron/);
assert.match(finalize, /valid\s*!==\s*true/);
assert.match(finalize, /order\("scheduled_for",\s*\{ascending:\s*true\}\)/, "Deletion batches must process the oldest scheduled requests first.");
assert.match(finalize, /authUserAlreadyMissing/, "A retry must finish if the Auth user was deleted before a previous run failed to clear its queue row.");
assert.match(finalize, /status\s*===\s*404/);
assert.match(finalize, /code\s*===\s*"user_not_found"/);

// Account-deletion endpoints must not cache private responses or expose raw backend errors.
assert.match(deleteAccount, /Cache-Control.*no-store/s);
assert.match(deleteAccount, /Не удалось запланировать удаление\. Попробуйте позже\./);
assert.doesNotMatch(deleteAccount, /return reply\(\{error:message\}/);
assert.match(restoreAccount, /Cache-Control.*no-store/s);

// Listing deletion must commit the database deletion before best-effort media cleanup.
const listingDeleteIndex = deleteListing.indexOf('.from("listings")');
const databaseDeleteIndex = deleteListing.indexOf('.delete()', listingDeleteIndex);
const mediaCleanupIndex = deleteListing.indexOf('removePrefix(admin, "chat-media"');
assert.ok(listingDeleteIndex >= 0 && databaseDeleteIndex > listingDeleteIndex);
assert.ok(mediaCleanupIndex > databaseDeleteIndex, "Media must not be removed before the listing record is deleted.");
assert.match(deleteListing, /cleanupErrors/);
assert.match(deleteListing, /cleanupPending: cleanupErrors\.length > 0/);

// Allowed browser origins must be reflected on moderation errors as well as successes.
assert.match(photoModeration, /const responseOrigin = allowedOrigins\.has\(origin\) \? origin : "null"/);
assert.match(photoModeration, /responseOrigin/);

assert.match(app, /updateUser\(\{password,\s*currentPassword\}\)/);

// Seller phone is revealed only to an authenticated non-owner for a published listing,
// after a server-side rate-limit check and explicit public-phone opt-in.
assert.match(sellerPhone, /userClient\.auth\.getUser\(token\)/);
assert.match(sellerPhone, /listing\.status !== "published"/);
assert.match(sellerPhone, /listing\.owner_id === requester\.id/);
assert.match(sellerPhone, /consume_phone_reveal_limit/);
assert.match(sellerPhone, /metadata\.phone_public !== true/);
assert.match(sellerPhone, /Cache-Control.*no-store/s);

console.log("Edge Function, password API, and cleanup contract tests passed.");

assert.match(restoreAccount, /expired:\s*true/);
assert.match(restoreAccount, /Срок восстановления истёк/);
assert.doesNotMatch(restoreAccount, /},410,origin/);

const frontendApp = fs.readFileSync("app.js", "utf8");
assert.match(frontendApp, /data\.sessions_revoked===false/);
assert.match(frontendApp, /сеансы на других устройствах/);

assert.match(webPush, /body:"У вас новое сообщение\. Откройте Рядом, чтобы прочитать\."/);
assert.doesNotMatch(webPush, /body:record\.body/);

assert.match(webPush, /Cache-Control.*no-store/s);

assert.match(deleteAccount, /from\("push_subscriptions"\)\.delete\(\)\.eq\("user_id",user\.id\)/);
assert.match(deleteAccount, /push_subscriptions_cleared:\!pushCleanupError/);

assert.match(frontendApp, /Push-уведомления отключены на всех устройствах/);

assert.match(frontendApp, /data\.push_subscriptions_cleared===false/);
assert.match(deleteAccount, /admin\.auth\.admin\.signOut\(token\)/);
