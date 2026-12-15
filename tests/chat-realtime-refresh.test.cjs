const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("app.js", "utf8");
const start = source.indexOf("async function refreshChatFromRealtime(){");
const end = source.indexOf("function subscribeChatRealtime(){", start);
assert.notEqual(start, -1, "Realtime refresh helper must exist");
assert.notEqual(end, -1, "Realtime subscription function must follow the helper");
const helper = source.slice(start, end);

let resolveFirst;
let calls = 0;
let renders = 0;
const context = {
  chatRefreshBusy: false,
  chatRefreshPending: false,
  loadChatData: () => {
    calls += 1;
    if (calls === 1) return new Promise(resolve => { resolveFirst = resolve; });
    return Promise.resolve();
  },
  renderMessagesPage: () => { renders += 1; },
  $: () => ({ classList: { contains: () => false } }),
  console
};
vm.runInNewContext(helper + "\nthis.refreshChatFromRealtime = refreshChatFromRealtime;", context);

(async () => {
  const first = context.refreshChatFromRealtime();
  await Promise.resolve();
  assert.equal(calls, 1, "first event starts one refresh");
  await context.refreshChatFromRealtime();
  assert.equal(calls, 1, "overlapping event is queued, not run concurrently");
  resolveFirst();
  await first;
  assert.equal(calls, 2, "queued event causes a second refresh");
  assert.equal(renders, 2, "each completed refresh updates the open chat UI");
  assert.equal(context.chatRefreshBusy, false, "refresh lock is released");
  console.log("Chat realtime refresh queue tests passed");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

const appSource = fs.readFileSync("app.js", "utf8");
assert.match(appSource, /event:"DELETE",schema:"public",table:"conversations"/, "Conversation deletion must refresh the chat list on both participants' devices.");
assert.match(appSource, /event:"DELETE",schema:"public",table:"messages"[\s\S]*?void refreshChatFromRealtime\(\)/, "Hard message deletion must reconcile the full chat state.");

assert.match(appSource, /window\.addEventListener\("focus",refreshOpenChatOnReturn\)/, "Returning to the tab must refresh the open chat.");
assert.match(appSource, /document\.addEventListener\("visibilitychange",refreshOpenChatOnReturn\)/, "Resuming a mobile tab must refresh the open chat.");
