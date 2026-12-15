const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const app = fs.readFileSync("app.js", "utf8");
const match = app.match(/function passwordPolicyError\(value\)\{[^}]*\}/);
assert.ok(match, "passwordPolicyError must exist in app.js");
const passwordUpdates = [...app.matchAll(/auth\.updateUser\(\{password([^}]*)\}\)/g)].map(match => match[1]);
assert.deepEqual(passwordUpdates, ["", ",current_password:currentPassword"], "Password reset must not require the current password; settings changes must");
assert.match(app, /\$\("authPassword"\)\.minLength=m==="register"\?8:0/, "Existing passwords must remain enterable in login mode");
assert.match(app, /authPasswordHint.*Не менее 8 символов/s, "Registration must explain the password requirements");
assert.ok(app.includes('$("showLogin").onclick=()=>setMode("login");setMode("register");'), "Registration mode must initialize the password field before the form is used");

const check = vm.runInNewContext(`(${match[0]})`);
const cases = [
  ["short", "abc", "Пароль должен содержать не менее 8 символов."],
  ["missing lowercase", "ABCDEFG1", "Добавь хотя бы одну строчную латинскую букву (a–z)."],
  ["missing uppercase", "abcdefg1", "Добавь хотя бы одну заглавную латинскую букву (A–Z)."],
  ["missing digit", "Abcdefgh", "Добавь хотя бы одну цифру (0–9)."],
  ["valid", "Abcdefg1", ""],
];

for (const [name, password, expected] of cases) {
  assert.equal(check(password), expected, name);
}

process.stdout.write("Password policy tests passed: " + cases.length + "\n");
