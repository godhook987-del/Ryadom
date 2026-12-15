const assert = require("node:assert/strict");
const fs = require("node:fs");

const app = fs.readFileSync("app.js", "utf8");
assert.ok(!app.includes("onAuthStateChange(async"), "Auth state callback must not be async");
assert.ok(app.includes("queueMicrotask(()=>{void (async()=>{"), "Async Supabase work must be deferred until after the auth callback");
assert.ok(app.includes('await supabaseClient.functions.invoke("restore-account"'), "Account restoration remains connected to sign-in");
assert.ok(app.includes('sitekey:TURNSTILE_SITE_KEY'), "Cloudflare Turnstile must be mounted on the auth form");
assert.ok(app.includes('supabaseClient.auth.signUp({email,password,options:{data:{display_name:name},emailRedirectTo:window.location.origin+window.location.pathname,captchaToken}})'), "Registration must send its Turnstile token to Supabase Auth");
assert.ok(app.includes('supabaseClient.auth.signInWithPassword({email,password,options:{captchaToken}})'), "Sign-in must send its Turnstile token to Supabase Auth");
assert.ok(app.includes('resetPasswordForEmail(email,{redirectTo:window.location.origin+window.location.pathname,captchaToken})'), "Password reset must send its Turnstile token to Supabase Auth");
assert.ok(app.includes('options:{emailRedirectTo:window.location.origin+window.location.pathname,captchaToken}'), "Confirmation resend must send its Turnstile token to Supabase Auth");
console.log("Auth state callback tests passed");

assert.ok(app.includes("restoreData?.expired"), "An expired deletion must be handled explicitly.");
assert.ok(app.includes('await supabaseClient.auth.signOut({scope:"local"})'), "An expired account must be signed out locally.");

assert.match(app, /if\(authUser\)users=users\.map\(u=>u\.id===authUser\.id\?u:\{id:u\.id,name:u\.name\|\|"Пользователь",avatar:u\.avatar\|\|""\}\)/, "Only the active account may keep private profile data in local storage.");

assert.match(app, /const previousUserId=authUser\?\.id\|\|session\|\|"";\s*if\(previousUserId&&previousUserId!==nextAuthUser\?\.id\)/, "A session restored from local storage must be compared before private cached listings are reused.");

assert.match(app, /if\(session\)safeLocalSet\(SESSION_KEY,session\);else safeLocalRemove\(SESSION_KEY\)/, "The active account ID must persist so a later initial session can clear another account’s private cache.");

assert.match(app, /if\(!authUser&&nextAuthUser\)\{listings=listings\.filter\(item=>item\.status==="published"\);safeLocalSet\(STORAGE_KEY,JSON\.stringify\(listings\)\);\}/, "Cached unpublished listings must be reloaded from Supabase, not shown to a newly initialized session.");
