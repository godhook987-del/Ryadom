const assert = require("node:assert/strict");
const fs = require("node:fs");

const app = fs.readFileSync("app.js", "utf8");
assert.ok(app.includes('document.addEventListener("keydown",viewerKeys);'), "Keyboard shortcuts must be attached when the viewer opens");
assert.ok(app.includes('document.removeEventListener("keydown",viewerKeys);'), "Keyboard shortcuts must be removed when the viewer closes");
assert.ok(app.includes('closeActivePhotoViewer=()=>{closeViewer();viewer.remove();closeActivePhotoViewer=null;}'), "Closing the listing must remove the detached photo viewer");
assert.ok(app.includes('function closeDetailPage(){\n if(closeActivePhotoViewer)closeActivePhotoViewer();'), "Detail navigation must clean up an open photo viewer");
assert.ok(!app.includes('document.addEventListener("keydown",viewerKeys);\n $("categoryCrumb")'), "Photo viewer must not leave a global key listener while closed");
console.log("Photo viewer lifecycle tests passed");
