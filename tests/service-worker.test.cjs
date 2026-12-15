const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("sw.js", "utf8");
const appSource = fs.readFileSync("app.js", "utf8");
assert.match(appSource, /sw\.js\?v=notification-navigation-final-20261216/, "The service worker update must bypass stale cached script URLs.");
const scope = "https://godhook987-del.github.io/Ryadom/";
const handlers = {};
const opened = [];
let navigated = "";
let focused = false;
let clientsList = [];
const self = {
  registration: { scope },
  addEventListener(name, callback) { handlers[name] = callback; }
};
const clients = {
  async matchAll() { return clientsList; },
  async openWindow(url) { opened.push(url); }
};
vm.runInNewContext(source, { self, clients, URL, console });

async function click(url) {
  let pending;
  handlers.notificationclick({
    notification: { close() {}, data: { url } },
    waitUntil(promise) { pending = promise; }
  });
  await pending;
}

(async () => {
  await click("https://evil.example/phishing");
  assert.equal(opened.at(-1), scope + "?openMessages=1", "External notification URLs must fall back to the app");

  await click("https://godhook987-del.github.io/other-app/");
  assert.equal(opened.at(-1), scope + "?openMessages=1", "A different same-origin app path must not be opened");

  await click("./?openMessages=1");
  assert.equal(opened.at(-1), scope + "?openMessages=1", "Valid app-relative links must be preserved");

  clientsList = [{
    url: "https://godhook987-del.github.io/other-app/",
    async navigate(url) { navigated = url; return this; },
    async focus() { focused = true; }
  }];
  await click("./?openMessages=1");
  assert.equal(opened.at(-1), scope + "?openMessages=1", "A window outside this app scope must not be hijacked");
  assert.equal(navigated, "", "Out-of-scope windows must not be navigated");

  clientsList = [{
    url: scope,
    async navigate() { throw new Error("navigation failed"); },
    async focus() { throw new Error("must not focus failed navigation"); }
  }];
  const openedBeforeFailure = opened.length;
  await click("./?openMessages=1");
  assert.equal(opened.length, openedBeforeFailure + 1, "Failed navigation must fall back to opening a new app window");
  assert.equal(opened.at(-1), scope + "?openMessages=1");

  clientsList = [{
    url: scope,
    async navigate(url) { navigated = url; return this; },
    async focus() { focused = true; }
  }];
  await click("./?openMessages=1");
  assert.equal(navigated, scope + "?openMessages=1");
  assert.equal(focused, true, "The existing app window must be focused after navigation");
  console.log("Service worker notification tests passed");
})().catch(error => { console.error(error); process.exitCode = 1; });
