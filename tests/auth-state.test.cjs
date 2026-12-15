const assert = require("node:assert/strict");
const fs = require("node:fs");

const app = fs.readFileSync("app.js", "utf8");
assert.ok(!app.includes("onAuthStateChange(async"), "Auth state callback must not be async");
assert.ok(
  app.includes('onAuthStateChange((event,sessionData)=>{\\n   syncAuthUser(sessionData?.user||null);\\n   queueMicrotask(()=>{void (async()=>{'),
  "Async Supabase work must run after the auth callback releases its lock"
);
assert.ok(app.includes('await supabaseClient.functions.invoke("restore-account"'), "Account restoration remains connected to sign-in");
process.stdout.write("Auth state callback tests passed\\n");
