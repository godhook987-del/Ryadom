const assert = require("node:assert/strict");
const fs = require("node:fs");

const app = fs.readFileSync("app.js", "utf8");
assert.match(app, /async function unsubscribePushForCurrentUser\([\s\S]*?action:"unsubscribe"/, "The active user's push endpoint must be removed server-side before logout.");
assert.match(app, /async function unsubscribeLocalPushSubscription\([\s\S]*?subscription\.unsubscribe\(\)/, "A stale local browser subscription must be removed.");
assert.match(app, /void unsubscribeLocalPushSubscription\(\)/, "Account switches and auth loss must clean up the local push subscription.");

const protectedSignOuts = [
  /await unsubscribePushForCurrentUser\(\);const \{error\}=await supabaseClient\.auth\.signOut\(\{scope:"local"\}\)/g,
  /await unsubscribePushForCurrentUser\(\);await supabaseClient\.auth\.signOut\(\{scope:"local"\}\)/g
];
const matches = protectedSignOuts.reduce((sum, pattern) => sum + [...app.matchAll(pattern)].length, 0);
assert.ok(matches >= 4, "Profile, profile-menu, settings, and expired-account sign-outs must clear push subscriptions first.");
assert.match(app, /await unsubscribePushForCurrentUser\(\);\s*const \{data,error\}=await supabaseClient\.functions\.invoke\("delete-account"/, "Account deletion must clear the push endpoint before global session revocation.");
console.log("Push privacy tests passed");
