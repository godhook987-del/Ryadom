const assert = require("node:assert/strict");
const fs = require("node:fs");

const app = fs.readFileSync("app.js", "utf8");
assert.ok(!app.includes("onAuthStateChange(async"), "Auth state callback must not be async");
assert.ok(app.includes("queueMicrotask(()=>{void (async()=>{"), "Async Supabase work must be deferred until after the auth callback");
assert.ok(app.includes('await supabaseClient.functions.invoke("restore-account"'), "Account restoration remains connected to sign-in");
console.log("Auth state callback tests passed");
