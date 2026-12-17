import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const html = readFileSync(resolve(root, "index.html"), "utf8");
const app = readFileSync(resolve(root, "app.js"), "utf8");
const css = readFileSync(resolve(root, "style.css"), "utf8");
const webPush = readFileSync(resolve(root, "supabase/functions/web-push/index.ts"), "utf8");

test("the document declares Russian and a mobile viewport", () => {
  assert.match(html, /<html\s+lang=["']ru["']/i);
  assert.match(html, /name=["']viewport["']/i);
});

test("static HTML IDs are unique", () => {
  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  assert.deepEqual([...new Set(duplicates)], []);
});

test("local scripts, stylesheets and images referenced by HTML exist", () => {
  const references = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => match[1])
    .filter((value) => !/^(?:https?:|#|data:|mailto:|tel:)/i.test(value));

  for (const reference of references) {
    const cleanPath = decodeURIComponent(reference.split(/[?#]/, 1)[0]);
    assert.ok(existsSync(resolve(root, cleanPath)), "Missing local resource: " + cleanPath);
  }
});

test("browser code uses the public Supabase key, not a server secret", () => {
  assert.match(app, /sb_publishable_/);
  assert.doesNotMatch(app, /service_role|sb_secret_/i);
  assert.doesNotMatch(html, /service_role|sb_secret_/i);
});

test("dynamic text has a central HTML escaping helper", () => {
  assert.match(app, /function\s+escapeHtml\s*\(/);
  assert.match(app, /&lt;/);
  assert.match(app, /&#039;/);
});

test("favorite removal uses the guarded local-storage helper", () => {
  assert.match(app, /safeLocalSet\(FAVORITES_KEY,JSON\.stringify\(favorites\)\)/);
  assert.doesNotMatch(app, /localStorage\.setItem\(["']ryadom_favorites_v1/);
});

test("no demo listings are presented as real inventory", () => {
  assert.match(app, /const\s+starterListings\s*=\s*\[\s*\]/);
});

test("CSS does not contain literal escaped newline sequences", () => {
  assert.equal(css.includes("\\n"), false, "Found literal backslash-n sequences in style.css");
});

test("photo viewer has a close control, direct click handler and Escape support", () => {
  assert.match(app, /id="photoViewerClose"/);
  assert.match(app, /\$\("photoViewerClose"\)\.onclick\s*=\s*closeViewer/);
  assert.match(app, /if\(e\.key===["']Escape["']\)closeViewer\(\)/);
  assert.match(css, /\.photo-viewer-close\s*\{/);
  assert.match(css, /\.photo-viewer-open\s*\{/);
});

test("no unresolved TODO/FIXME markers remain in release files", () => {
  for (const [name, source] of [["index.html", html], ["app.js", app], ["style.css", css]]) {
    assert.doesNotMatch(source, /TODO|FIXME|XXX/, "Unresolved marker in " + name);
  }
});

test("user-controlled text is escaped in the main dynamic UI templates", () => {
  for (const fragment of [
    "escapeHtml(item.title)",
    "escapeHtml(item.description||",
    "escapeHtml(n.title)",
    "escapeHtml(n.body||",
    "escapeHtml(r.comment||",
    "escapeHtml(u.about)",
    "escapeHtml(profile.avatar_url)"
  ]) {
    assert.ok(app.includes(fragment), "Missing HTML escaping at a user-content rendering point: " + fragment);
  }
});

test("new chat media uploads use the private chat-media bucket", () => {
  const imageUpload = app.match(/async function uploadChatImage\([\s\S]*?\n \}/)?.[0] || "";
  const audioUpload = app.match(/async function uploadChatAudio\([\s\S]*?\n \}/)?.[0] || "";
  assert.match(imageUpload, /storage\.from\(["']chat-media["']\)\.upload/);
  assert.match(audioUpload, /storage\.from\(["']chat-media["']\)\.upload/);
  assert.doesNotMatch(imageUpload + audioUpload, /storage\.from\(["']listing-photos["']\)/);
});

test("private chat media is delivered through short-lived signed URLs", () => {
  assert.match(app, /storage\.from\(parsed\.storageBucket\|\|"chat-media"\)\.createSignedUrl\(parsed\.storagePath,3600\)/);
  assert.match(app, /storageBucket:"chat-media"/);
});


test("legacy chat media is displayed only when its path belongs to the expected sender and conversation", () => {
  assert.match(app, /if\(!validLegacyPath\)return \{text:isAudio\?"Голосовое недоступно":"Изображение недоступно",imageUrl:"",audioUrl:"",storagePath:"",storageBucket:"",isAudio\}/);
  assert.match(app, /storagePath:legacyPath,storageBucket:"listing-photos"/);
});


test("ordinary listing queries do not request internal moderation columns", () => {
  assert.match(app, /const listingSelectFields="id,owner_id,category,subcategory,title,description,price,city,status,created_at,bumped_at,photo_url,photo_urls"/);
  assert.doesNotMatch(app, /const moderationSelectFields=/);
  assert.match(app, /select\(listingSelectFields\)/);
  assert.match(app, /fetchRpcRowsInBatches\("get_listing_moderation_details","p_listing_ids",ids\)/);
});


test("push subscriptions accept only HTTPS endpoints from known browser push providers", () => {
  assert.match(webPush, /function isAllowedPushEndpoint\(value:unknown\)/);
  assert.match(webPush, /host==="fcm\.googleapis\.com"/);
  assert.match(webPush, /host==="updates\.push\.services\.mozilla\.com"/);
  assert.match(webPush, /host==="web\.push\.apple\.com"/);
  assert.match(webPush, /host\.endsWith\("\.notify\.windows\.com"\)/);
  assert.match(webPush, /if\(!isAllowedPushEndpoint\(sub\?\.endpoint\)/);
  assert.match(webPush, /validSubs=subs\.filter\(row=>isAllowedPushEndpoint\(row\.subscription\?\.endpoint\)\)/);
});


test("push webhook JSON bodies are streamed with a strict size limit", () => {
  assert.match(webPush, /async function readJsonBody\(req:Request,maxBytes=16384\)/);
  assert.match(webPush, /total>maxBytes/);
  assert.match(webPush, /new PayloadTooLargeError/);
  assert.match(webPush, /await readJsonBody\(req\)/);
  assert.match(webPush, /PayloadTooLargeError\)return reply\(\{error:"Слишком большой запрос\."\},413/);
});


const restoreAccount = readFileSync(resolve(root, "supabase/functions/restore-account/index.ts"), "utf8");
const photoModeration = readFileSync(resolve(root, "supabase/functions/moderate-listing-photo/index.ts"), "utf8");

test("account restoration never returns raw backend exception messages", () => {
  assert.match(restoreAccount, /Restore account failed:/);
  assert.match(restoreAccount, /Не удалось восстановить профиль\. Попробуйте позже\./);
  assert.equal(restoreAccount.includes("return reply({error:e instanceof Error?e.message"), false);
});

test("photo moderation request bodies are streamed with an 8 KiB limit", () => {
  assert.match(photoModeration, /async function readJsonBody\(req: Request, maxBytes = 8192\)/);
  assert.match(photoModeration, /total > maxBytes/);
  assert.match(photoModeration, /PayloadTooLargeError/);
  assert.match(photoModeration, /await readJsonBody\(req\)/);
  assert.match(photoModeration, /}, 413, responseOrigin\)/);
  assert.match(photoModeration, /imageUrl\.length > 2048/);
});

test("photo moderation does not expose raw AI provider errors to clients", () => {
  assert.match(photoModeration, /AI worker failure:/);
  assert.match(photoModeration, /AI-сервер не смог проверить фотографию\. Повторите позже\./);
  assert.doesNotMatch(photoModeration, /details: workerData/);
});


const sellerPhone = readFileSync(resolve(root, "supabase/functions/get-seller-phone/index.ts"), "utf8");
const deleteListing = readFileSync(resolve(root, "supabase/functions/delete-listing/index.ts"), "utf8");

test("seller phone requests are bounded before JSON parsing", () => {
  assert.match(sellerPhone, /async function readJsonBody\(req: Request, maxBytes = 4096\)/);
  assert.match(sellerPhone, /await readJsonBody\(req\)/);
  assert.match(sellerPhone, /PayloadTooLargeError\) return reply\(\{ error: "Слишком большой запрос\." \}, 413/);
});

test("listing deletion requests are bounded before JSON parsing", () => {
  assert.match(deleteListing, /async function readJsonBody\(req: Request, maxBytes = 4096\)/);
  assert.match(deleteListing, /await readJsonBody\(req\)/);
  assert.match(deleteListing, /PayloadTooLargeError\) return reply\(\{ error: "Слишком большой запрос\." \}, 413/);
});

const applicationSource = readFileSync(resolve(root, "app.js"), "utf8");

test("public profile review queries exclude internal conversation fields", () => {
  assert.match(applicationSource, /from\("reviews"\)\.select\("id,reviewer_id,rating,comment,created_at,deal_status"\)/);
  assert.doesNotMatch(applicationSource, /from\("reviews"\)\.select\("id,conversation_id,reviewer_id/);
});


test("public listing restore queries request only public listing fields", () => {
  assert.doesNotMatch(applicationSource, /from\("listings"\)\.select\("\*"\)\.eq\("id",listingId\)/);
  assert.match(applicationSource, /select\("id,owner_id,category,subcategory,title,description,price,city,status,created_at,bumped_at,photo_url,photo_urls"\)\.eq\("id",listingId\)/);
});


const moderationRateLimitMigration = readFileSync(
  resolve(root, "supabase/migrations/20261217150000_add_photo_moderation_rate_limit.sql"),
  "utf8"
);

test("AI photo moderation uses fixed server-side quotas and a private helper", () => {
  assert.match(moderationRateLimitMigration, /'photo_moderation'/);
  assert.match(moderationRateLimitMigration, /'photo_moderation_mod'/);
  assert.match(moderationRateLimitMigration, /check_user_action_limit\('photo_moderation', 5, 3600\)/);
  assert.match(moderationRateLimitMigration, /check_user_action_limit\('photo_moderation_mod', 30, 3600\)/);
  assert.match(moderationRateLimitMigration, /REVOKE ALL ON FUNCTION public\.consume_photo_moderation_limit\(\) FROM PUBLIC/);
  assert.match(moderationRateLimitMigration, /REVOKE ALL ON FUNCTION public\.consume_photo_moderation_limit\(\) FROM anon/);
  assert.match(moderationRateLimitMigration, /GRANT EXECUTE ON FUNCTION public\.consume_photo_moderation_limit\(\) TO authenticated/);
});

test("AI photo moderation checks quota before calling the external AI worker and fails closed", () => {
  const quotaCall = photoModeration.indexOf('userClient.rpc("consume_photo_moderation_limit")');
  const workerCall = photoModeration.indexOf('fetch("https://ryadom-ai.godhook987.workers.dev/"');
  assert.ok(quotaCall >= 0 && workerCall > quotaCall, "Quota must be checked before the AI worker");
  assert.match(photoModeration, /limitAllowed !== true/);
  assert.match(photoModeration, /Достигнут лимит проверок фотографий/);
  assert.match(photoModeration, /Не удалось проверить лимит\. Попробуйте позже\./);
  assert.match(photoModeration, /}, 503, responseOrigin\)/);
  assert.match(photoModeration, /}, 429, responseOrigin\)/);
});


const deleteAccount = readFileSync(resolve(root, "supabase/functions/delete-account/index.ts"), "utf8");
const finalizeAccountDeletions = readFileSync(
  resolve(root, "supabase/functions/finalize-account-deletions/index.ts"),
  "utf8"
);

test("account deletion uses the atomic scheduling RPC before push cleanup and session revocation", () => {
  const schedule = deleteAccount.indexOf('userClient.rpc("schedule_my_account_deletion")');
  const pushCleanup = deleteAccount.indexOf('.from("push_subscriptions").delete()');
  const revoke = deleteAccount.indexOf('admin.auth.admin.signOut(token)');
  assert.ok(schedule >= 0 && pushCleanup > schedule && revoke > pushCleanup);
  assert.ok(deleteAccount.includes('schedule?.status==="deleting"'));
  assert.ok(deleteAccount.includes("scheduled_for:schedule.scheduled_for"));
  assert.match(deleteAccount, /sessions_revoked:!revokeError/);
  assert.match(deleteAccount, /push_subscriptions_cleared:!pushCleanupError/);
});

test("final account deletion authenticates the cron request before processing records", () => {
  const verify = finalizeAccountDeletions.indexOf('rpc("verify_account_deletion_cron"');
  const selectDue = finalizeAccountDeletions.indexOf('.from("account_deletions").select("user_id")');
  assert.ok(verify >= 0 && selectDue > verify);
  assert.match(finalizeAccountDeletions, /if\(verifyError\|\|valid!==true\)return new Response\("Unauthorized",\{status:401\}\)/);
});

test("final account deletion processes a bounded batch and preserves failed records for retry", () => {
  assert.match(finalizeAccountDeletions, /\.limit\(50\)/);
  assert.match(finalizeAccountDeletions, /if\(requestError\)throw requestError/);
  assert.match(finalizeAccountDeletions, /catch\(e\)\{console\.error\("Final deletion failed for",userId,e\);results\.push\(\{user_id:userId,deleted:false/);
  assert.match(finalizeAccountDeletions, /authUserAlreadyMissing/);
});

test("final account deletion response exposes aggregate results, not user IDs or backend errors", () => {
  assert.match(finalizeAccountDeletions, /processed:results\.length/);
  assert.match(finalizeAccountDeletions, /deleted,/);
  assert.match(finalizeAccountDeletions, /failed:results\.length-deleted/);
  assert.match(finalizeAccountDeletions, /mediaCleanupComplete/);
  assert.doesNotMatch(finalizeAccountDeletions, /processed:results\.length,results,/);
  assert.match(finalizeAccountDeletions, /Не удалось завершить пакет удаления\./);
  assert.doesNotMatch(finalizeAccountDeletions, /Finalization failed\}\,\{status:500/);
});

test("account restoration uses an atomic authenticated database cancellation RPC", () => {
  assert.ok(restoreAccount.includes('userClient.rpc("cancel_my_account_deletion")'));
  assert.ok(restoreAccount.includes('restoreState==="finalizing"'));
  assert.ok(restoreAccount.includes("Окончательное удаление уже началось"));
  assert.equal(restoreAccount.includes('.from("account_deletions").delete()'), false);
  assert.equal(restoreAccount.includes('select("scheduled_for")'), false);
});

test("private chat attachment URLs are refreshed from storage on each message load", () => {
  assert.match(applicationSource, /storage\.from\(parsed\.storageBucket\|\|"chat-media"\)\.createSignedUrl\(parsed\.storagePath,3600\)/);
  assert.match(applicationSource, /if\(parsed\.isAudio\)audioUrl=data\.signedUrl;else imageUrl=data\.signedUrl/);
});

test("failed private chat signing never falls back to a public object URL", () => {
  const signingStart = applicationSource.indexOf("if(parsed.storagePath){");
  const messageReturn = applicationSource.indexOf("\n  return {id:m.id", signingStart);
  assert.ok(signingStart >= 0 && messageReturn > signingStart);
  const signingBlock = applicationSource.slice(signingStart, messageReturn);
  assert.match(signingBlock, /catch\(error\)\{console\.warn\("Private chat media unavailable:"/);
  assert.doesNotMatch(signingBlock, /getPublicUrl|createPublicUrl/);
  assert.match(applicationSource, /storageBucket:"chat-media"/);
});


test("account deletion requires an allowed origin, POST and a verified user session before scheduling", () => {
  const method = deleteAccount.indexOf('if(req.method!=="POST")');
  const origin = deleteAccount.indexOf('if(!allowedOrigins.has(origin))');
  const userAuth = deleteAccount.indexOf('userClient.auth.getUser(token)');
  const schedule = deleteAccount.indexOf('userClient.rpc("schedule_my_account_deletion")');
  assert.ok(method >= 0 && origin > method && userAuth > origin && schedule > userAuth);
  assert.match(deleteAccount, /if\(!token\)return reply\(\{error:"Войдите в аккаунт повторно"\},401,origin\)/);
  assert.match(deleteAccount, /Cache-Control":"no-store, max-age=0"/);
});

test("final account deletion removes user media and related records before deleting Auth identity", () => {
  const media = finalizeAccountDeletions.indexOf('await removeUserBucketFiles("listing-photos")');
  const conversations = finalizeAccountDeletions.indexOf('.from("conversations").delete()');
  const listings = finalizeAccountDeletions.indexOf('.from("listings").delete()');
  const profile = finalizeAccountDeletions.indexOf('.from("profiles").delete()');
  const auth = finalizeAccountDeletions.indexOf('admin.auth.admin.deleteUser(userId)');
  const scheduleRow = finalizeAccountDeletions.indexOf('.from("account_deletions").delete()');
  assert.ok(media >= 0 && conversations > media && listings > conversations);
  assert.ok(profile > listings && auth > profile && scheduleRow > auth);
  assert.match(finalizeAccountDeletions, /await removeUserBucketFiles\("chat-media"\)/);
  assert.match(finalizeAccountDeletions, /await removeUserBucketFiles\("review-photos"\)/);
  assert.match(finalizeAccountDeletions, /await removeBucketPrefix\("chat-media",prefix\)/);
  assert.match(finalizeAccountDeletions, /await removeBucketPrefix\("listing-photos",prefix\)/);
});

test("partial account deletion failures keep the scheduling row for a later retry", () => {
  const scheduleRow = finalizeAccountDeletions.indexOf('.from("account_deletions").delete()');
  const perUserCatch = finalizeAccountDeletions.indexOf('catch(e){console.error("Final deletion failed for"');
  assert.ok(perUserCatch > scheduleRow);
  assert.match(finalizeAccountDeletions, /if\(requestError\)throw requestError/);
  assert.match(finalizeAccountDeletions, /if\(conversationLookupError\)throw conversationLookupError/);
  assert.match(finalizeAccountDeletions, /if\(r\.error\)throw r\.error/);
  assert.match(finalizeAccountDeletions, /authUserAlreadyMissing/);
});

test("restore RPC distinguishes restored, expired, finalizing and missing requests", () => {
  for (const state of ["restored", "expired", "finalizing", "not_found"]) {
    assert.ok(restoreAccount.includes('restoreState==="' + state + '"'));
  }
});

test("orphaned-media cleanup failure is reported separately from account deletion results", () => {
  assert.match(finalizeAccountDeletions, /mediaCleanupComplete=false/);
  assert.match(finalizeAccountDeletions, /catch\(cleanupError\)\{console\.error\("Orphaned media cleanup failed:"/);
  assert.match(finalizeAccountDeletions, /failed:results\.length-deleted/);
});

const accountDeletionRaceMigration = readFileSync(
  resolve(root, "supabase/migrations/20261217170000_serialize_account_restore_and_finalization.sql"),
  "utf8"
);

test("account deletion claim and restore cancellation serialize on the same database row", () => {
  assert.ok(accountDeletionRaceMigration.includes("ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending'"));
  assert.ok(accountDeletionRaceMigration.includes("SET status = 'deleting'"));
  assert.ok(accountDeletionRaceMigration.includes("status IN ('pending', 'deleting')"));
  assert.ok(accountDeletionRaceMigration.includes("status = 'pending'"));
  assert.ok(accountDeletionRaceMigration.includes("scheduled_for > now()"));
  assert.ok(accountDeletionRaceMigration.includes("auth.uid()"));
  assert.ok(accountDeletionRaceMigration.includes("GRANT EXECUTE ON FUNCTION public.claim_account_deletion(uuid) TO service_role"));
  assert.ok(accountDeletionRaceMigration.includes("GRANT EXECUTE ON FUNCTION public.cancel_my_account_deletion() TO authenticated"));
  assert.ok(accountDeletionRaceMigration.includes("REVOKE ALL ON FUNCTION public.claim_account_deletion(uuid) FROM authenticated"));
});

test("a deletion request cannot reset a finalizer claim", () => {
  assert.ok(accountDeletionRaceMigration.includes("FUNCTION public.schedule_my_account_deletion()"));
  assert.ok(accountDeletionRaceMigration.includes("WHERE current_request.status = 'pending'"));
  assert.ok(accountDeletionRaceMigration.includes("GRANT EXECUTE ON FUNCTION public.schedule_my_account_deletion() TO authenticated"));
  assert.ok(deleteAccount.includes('schedule?.status==="deleting"'));
  assert.ok(deleteAccount.includes("Повторно запланировать его нельзя"));
});

test("finalizer claims a due deletion before touching user media or records", () => {
  const claim = finalizeAccountDeletions.indexOf('rpc("claim_account_deletion"');
  const media = finalizeAccountDeletions.indexOf('await removeUserBucketFiles("listing-photos")');
  assert.ok(claim >= 0 && media > claim);
  assert.ok(finalizeAccountDeletions.includes("if(claimed!==true){results.push({deleted:false,skipped:true});continue;}"));
  assert.ok(finalizeAccountDeletions.includes("failed:results.length-deleted-skipped"));
  assert.ok(finalizeAccountDeletions.includes("skipped,"));
});


test("client signs out locally when final account deletion has already been claimed", () => {
  assert.ok(applicationSource.includes("restoreFailure?.finalizing"));
  assert.ok(applicationSource.includes('response.clone().json()'));
  assert.ok(applicationSource.includes('supabaseClient.auth.signOut({scope:"local"})'));
  assert.ok(applicationSource.includes("Окончательное удаление уже началось"));
});

test("client handles a deletion request that reaches finalization before scheduling", () => {
  assert.ok(applicationSource.includes("failure?.finalizing"));
  assert.ok(applicationSource.includes('failure=await response.clone().json()'));
  assert.ok(applicationSource.includes('alert(failure.error||"Окончательное удаление уже началось.'));
  assert.ok(applicationSource.includes('showHomePage();'));
});

const restrictedColumnMigration = readFileSync(
  resolve(root, "supabase/migrations/20261217183000_restrict_public_and_moderation_column_access.sql"),
  "utf8"
);

test("public SQL reads cannot expose listing or review moderation internals", () => {
  assert.ok(restrictedColumnMigration.includes("REVOKE SELECT ON TABLE public.listings FROM anon, authenticated"));
  assert.ok(restrictedColumnMigration.includes("REVOKE SELECT ON TABLE public.reviews FROM anon, authenticated"));
  for (const field of ["moderation_flags", "moderation_level", "moderation_checked_at", "photo_review_status", "photo_moderation_result", "photo_moderation_checked_at", "conversation_id", "deal_status_reason", "photo_paths"]) {
    assert.ok(restrictedColumnMigration.includes(field), "Missing restricted field: " + field);
  }
  assert.ok(restrictedColumnMigration.includes("GRANT SELECT ("));
});

test("moderation-only listing and review details are returned through moderator-checked RPCs", () => {
  assert.ok(restrictedColumnMigration.includes("FUNCTION public.get_listing_moderation_details(p_listing_ids uuid[])"));
  assert.ok(restrictedColumnMigration.includes("FUNCTION public.get_review_moderation_details(p_review_ids uuid[])"));
  assert.ok(restrictedColumnMigration.includes("public.is_current_user_moderator()"));
  assert.ok(restrictedColumnMigration.includes("f.status = 'pending'"));
  assert.ok(app.includes('fetchRpcRowsInBatches("get_listing_moderation_details","p_listing_ids",ids)'));
  assert.ok(app.includes('fetchRpcRowsInBatches("get_review_moderation_details","p_review_ids",reviewIds)'));
  assert.ok(!app.includes('select("id,conversation_id,listing_id,reviewer_id,reviewed_user_id,rating,comment,deal_status,deal_status_reason,photo_paths,created_at")'));
});

test("review eligibility check does not expose conversation IDs through direct table reads", () => {
  assert.ok(restrictedColumnMigration.includes("FUNCTION public.has_review_for_conversation(p_conversation_id uuid)"));
  assert.ok(app.includes('rpc("has_review_for_conversation"'));
  assert.ok(!app.includes('.eq("conversation_id",conversationId).eq("reviewer_id",u.id)'));
});

test("moderation RPC reads are split into batches no larger than the database limit", () => {
  assert.match(app, /async function fetchRpcRowsInBatches\(functionName,argumentName,ids,batchSize=100\)/);
  assert.match(app, /offset\+=batchSize/);
  assert.match(app, /ids\.slice\(offset,offset\+batchSize\)/);
  assert.match(app, /fetchRpcRowsInBatches\("get_listing_moderation_details","p_listing_ids",ids\)/);
  assert.match(app, /fetchRpcRowsInBatches\("get_review_moderation_details","p_review_ids",reviewIds\)/);
});
