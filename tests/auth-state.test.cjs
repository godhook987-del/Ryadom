const assert = require("node:assert/strict");
const fs = require("node:fs");

const app = fs.readFileSync("app.js", "utf8");
assert.doesNotMatch(app, /onAuthStateChange\\(async\\s*\\(/, "Auth state callback must not be async");
assert.match(
  app,
  /onAuthStateChange\\(\\(event,sessionData\\)=>\\{\\s*syncAuthUser\\(sessionData\\?\\.user\\|\\|null\\);\\s*queueMicrotask\\(\\(\\)=>\\{void \\(async\\(\\)=>\\{/,
  "Async Supabase work must run after the auth callback releases its lock"
);
assert.match(app, /await supabaseClient\\.functions\\.invoke\\("restore-account"/, "Account restoration remains connected to sign-in");
process.stdout.write("Auth state callback tests passed\\n");
