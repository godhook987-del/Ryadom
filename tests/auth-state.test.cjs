const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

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

const syncStart = app.indexOf("function syncAuthUser(user){");
const syncEnd = app.indexOf("\n}\n\n// Уменьшает фотографию", syncStart) + 2;
assert.ok(syncStart >= 0 && syncEnd > syncStart, "syncAuthUser must remain extractable for privacy regression tests");
const syncSource = app.slice(syncStart, syncEnd);
const stored = new Map();
const context = {
  authUser: null,
  session: "previous-account",
  users: [{id:"previous-account",name:"Old user",email:"private@example.test",phone:"+70000000000",about:"private bio",avatar:"old.jpg"}],
  listings: [{id:"pending-old",ownerId:"previous-account",status:"pending_review"},{id:"public-one",ownerId:"previous-account",status:"published"}],
  messages: [{id:"private-message"}],
  chatConversations: [{id:"private-chat"}],
  notifications: [{id:"private-notification"}],
  activeChat: {id:"private-chat"},
  hiddenConversationIds: new Set(["private-chat"]),
  chatDataLoaded: true,
  STORAGE_KEY: "listings",
  SESSION_KEY: "session",
  $: () => null,
  safeLocalSet: (key,value) => stored.set(key,value),
  safeLocalRemove: key => stored.delete(key),
  safeSessionSet: () => {},
  unsubscribeLocalPushSubscription: () => {},
  save: () => {}
};
vm.runInNewContext(syncSource + '\nsyncAuthUser({id:"new-account",email:"new@example.test",user_metadata:{display_name:"New user",phone:"+79990000000",about:"new bio"}});', context);
assert.equal(context.listings.length, 1, "Unpublished listings from the previous account must be cleared.");
assert.equal(context.listings[0].id, "public-one");
assert.equal(context.messages.length, 0, "Private messages must be cleared when accounts change.");
assert.equal(context.chatConversations.length, 0, "Private conversations must be cleared when accounts change.");
const oldProfile = context.users.find(user=>user.id==="previous-account");
assert.equal(oldProfile.email, undefined, "Previous account email must not remain in local storage.");
assert.equal(oldProfile.phone, undefined, "Previous account phone must not remain in local storage.");
assert.equal(oldProfile.about, undefined, "Previous account private profile cache must be cleared.");
assert.equal(context.session, "new-account");
assert.equal(stored.get("session"), "new-account", "The active account id must be persisted for next-load cache isolation.");
vm.runInNewContext("syncAuthUser(null);", context);
assert.equal(context.session, "", "Sign-out must clear the in-memory account id.");
assert.equal(stored.has("session"), false, "Sign-out must remove the persisted account id.");
assert.equal(context.users.some(user => user.email || user.phone), false, "Sign-out must strip private profile data from local storage.");

console.log("Auth cache isolation tests passed");

const initialContext = {
  authUser: null,
  session: "",
  users: [],
  listings: [{id:"pending-cache",ownerId:"unknown-old-user",status:"pending_review"},{id:"public-cache",status:"published"}],
  messages: [],
  chatConversations: [],
  notifications: [],
  activeChat: null,
  hiddenConversationIds: new Set(),
  chatDataLoaded: false,
  STORAGE_KEY: "listings",
  SESSION_KEY: "session",
  $: () => null,
  safeLocalSet: () => {},
  safeLocalRemove: () => {},
  safeSessionSet: () => {},
  unsubscribeLocalPushSubscription: () => {},
  save: () => {}
};
vm.runInNewContext(syncSource + '\nsyncAuthUser({id:"first-account",email:"first@example.test",user_metadata:{}});', initialContext);
assert.equal(initialContext.listings.length, 1, "A first authenticated session must not reuse cached unpublished listings when no prior account id is known.");
assert.equal(initialContext.listings[0].id, "public-cache");

assert.match(app, /Push-уведомления нужно включить заново в настройках/);
