const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const app = fs.readFileSync("app.js", "utf8");
const html = fs.readFileSync("index.html", "utf8");
assert.ok(/id="photoInput"[^>]*accept="image\/jpeg,image\/png,image\/webp"/.test(html), "Listing photo picker must only offer supported image formats");
assert.ok(app.includes('["image/jpeg","image/png","image/webp"].includes(file.type)'), "Photo upload must enforce the storage MIME allowlist");
assert.ok(app.includes('if(!file || !["image/jpeg","image/png","image/webp"].includes(file.type))'), "Chat photo upload helper must enforce the storage MIME allowlist too");
const start = app.indexOf("function parseChatMessageBody(");
const end = app.indexOf("\nasync function uploadChatImage(", start);
assert.ok(start >= 0 && end > start, "parseChatMessageBody must exist");
const source = app.slice(start, end);
const parse = vm.runInNewContext(source + "\nparseChatMessageBody", {
  CHAT_IMAGE_PREFIX: "[[RYADOM_CHAT_IMAGE]]",
  CHAT_AUDIO_PREFIX: "[[RYADOM_CHAT_AUDIO]]",
  SUPABASE_URL: "https://hdxnuoogaoyzijgnbzql.supabase.co",
  URL,
});
const sender = "123e4567-e89b-42d3-a456-426614174000";
const other = "123e4567-e89b-42d3-a456-426614174002";
const conversation = "123e4567-e89b-42d3-a456-426614174001";
const file = "123e4567-e89b-42d3-a456-426614174003.jpg";
const path = sender + "/chat/" + conversation + "/" + file;
const valid = parse("[[RYADOM_CHAT_IMAGE]]" + JSON.stringify({path}), sender, conversation);
assert.equal(valid.storagePath, path);
assert.equal(valid.storageBucket, "chat-media");
const wrongSender = parse("[[RYADOM_CHAT_IMAGE]]" + JSON.stringify({path}), other, conversation);
assert.equal(wrongSender.storagePath, "");
assert.equal(wrongSender.text, "Изображение недоступно");
const wrongConversation = parse("[[RYADOM_CHAT_IMAGE]]" + JSON.stringify({path}), sender, other);
assert.equal(wrongConversation.storagePath, "");
const legacyUrl = "https://hdxnuoogaoyzijgnbzql.supabase.co/storage/v1/object/public/listing-photos/" + path;
const legacy = parse("[[RYADOM_CHAT_IMAGE]]" + JSON.stringify({url: legacyUrl}), sender, conversation);
assert.equal(legacy.storagePath, path);
assert.equal(legacy.storageBucket, "listing-photos");
const external = parse("[[RYADOM_CHAT_IMAGE]]" + JSON.stringify({url: "https://example.com/image.jpg"}), sender, conversation);
assert.equal(external.imageUrl, "");
assert.equal(external.text, "Изображение недоступно");
const audioFile = "123e4567-e89b-42d3-a456-426614174004.webm";
const audioPath = sender + "/chat/" + conversation + "/" + audioFile;
const validAudio = parse("[[RYADOM_CHAT_AUDIO]]" + JSON.stringify({path: audioPath}), sender, conversation);
assert.equal(validAudio.storagePath, audioPath);
assert.equal(validAudio.storageBucket, "chat-media");
assert.equal(validAudio.isAudio, true);
const spoofedAudio = parse("[[RYADOM_CHAT_AUDIO]]" + JSON.stringify({path: audioPath}), other, conversation);
assert.equal(spoofedAudio.storagePath, "");
assert.equal(spoofedAudio.text, "Голосовое недоступно");
const invalidExtension = parse("[[RYADOM_CHAT_IMAGE]]" + JSON.stringify({path: sender + "/chat/" + conversation + "/123e4567-e89b-42d3-a456-426614174005.exe"}), sender, conversation);
assert.equal(invalidExtension.storagePath, "");
const plain = parse("Обычное сообщение", sender, conversation);
assert.equal(plain.text, "Обычное сообщение");
process.stdout.write("Chat media path tests passed: 9\n");
