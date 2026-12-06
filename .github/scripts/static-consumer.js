"use strict";

const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const spawn = require("child_process").spawn;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "mongoose-static-"));
fs.writeFileSync(path.join(root, "hello.txt"), "hello world");
fs.writeFileSync(path.join(root, ".hidden"), "hidden");
fs.mkdirSync(path.join(root, "folder"));
fs.writeFileSync(path.join(root, "folder", "index.html"), "<h1>folder</h1>");
fs.mkdirSync(path.join(root, "bundle"));
fs.writeFileSync(path.join(root, "bundle", "index.json"), JSON.stringify({ files: ["a.js", "b.js"] }));
fs.writeFileSync(path.join(root, "bundle", "a.js"), "first();\n");
fs.writeFileSync(path.join(root, "bundle", "b.js"), "second();\n");
const outside = root + "-sibling";
fs.mkdirSync(outside);
fs.writeFileSync(path.join(outside, "secret.txt"), "outside-secret");
fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "leak.txt"));
fs.symlinkSync(path.join(root, "hello.txt"), path.join(root, "linked.txt"));
fs.mkdirSync(path.join(root, "index-link"));
fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "index-link", "index.html"));
fs.mkdirSync(path.join(root, "manifest-link"));
fs.writeFileSync(path.join(outside, "index.json"), JSON.stringify({ files: [] }));
fs.symlinkSync(path.join(outside, "index.json"), path.join(root, "manifest-link", "index.json"));
fs.mkdirSync(path.join(root, "escape"));
fs.mkdirSync(path.join(root, "bad-bundle"));
fs.writeFileSync(path.join(root, "bad-bundle", "index.json"), JSON.stringify({ files: [String.fromCharCode(0)] }));
fs.writeFileSync(path.join(root, "escape", "index.json"), JSON.stringify({ files: ["../../" + path.basename(outside) + "/secret.txt"] }));
fs.mkdirSync(path.join(root, "single"));
fs.writeFileSync(path.join(root, "single", "index.json"), JSON.stringify({ files: ["one.txt"] }));
fs.writeFileSync(path.join(root, "single", "one.txt"), "abcdef");
const child = spawn(process.env.STATIC_NODE || process.execPath, [path.resolve(process.argv[2] || path.join(__dirname, "../../static.js"))], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
function request(method, pathname, headers, body) {
  console.log(method + " " + pathname);
  return new Promise(function(resolve, reject) {
    const req = http.request({ host: "127.0.0.1", port: 8088, path: pathname, method: method, headers: headers }, function(res) {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.setTimeout(5000, () => req.destroy(new Error("Static request timed out")));
    req.on("error", err => { console.error("Server output:", output); reject(err); });
    req.end(body);
  });
}
(async function() {
  try {
    await new Promise(function(resolve, reject) {
      const timer = setTimeout(() => reject(new Error("Static server did not start: " + output)), 10000);
      function observe(data) { output += data; if (output.includes("now listening")) { clearTimeout(timer); resolve(); } }
      child.stderr.on("data", observe);
      child.stdout.on("data", observe);
      child.once("error", reject);
      child.once("exit", code => reject(new Error("Static server exited early: " + code + " " + output)));
    });
    const file = await request("GET", "/hello.txt");
    assert.equal(file.status, 200);
    assert.equal(file.body, "hello world");
    assert.equal(file.headers["cache-control"], "max-age=0");
    assert.equal((await request("GET", "/.hidden")).body, "hidden");
    const head = await request("HEAD", "/hello.txt");
    assert.equal(head.status, 200);
    assert.equal(head.body, "");
    assert.equal(Number(head.headers["content-length"]), 11);
    const partial = await request("GET", "/hello.txt", { range: "bytes=0-3" });
    assert.equal(partial.status, 206);
    assert.equal(partial.body, "hell");
    assert.equal((await request("GET", "/hello.txt", { "if-none-match": file.headers.etag })).status, 304);
    const redirect = await request("GET", "/folder");
    assert.equal(redirect.status, 301);
    assert.equal(redirect.headers.location, "/folder/");
    assert.equal((await request("GET", "/folder/")).body, "<h1>folder</h1>");
    const bundle = await request("GET", "/bundle");
    assert.equal(bundle.status, 200);
    assert.equal(bundle.body, "first();\nsecond();\n");
    assert(/javascript/.test(bundle.headers["content-type"]));
    assert.equal((await request("GET", "/bundle", { "if-none-match": bundle.headers.etag })).status, 304);
    const bundleHead = await request("HEAD", "/bundle");
    assert.equal(bundleHead.status, 200);
    assert.equal(bundleHead.body, "");
    assert.equal(Number(bundleHead.headers["content-length"]), Buffer.byteLength(bundle.body));
    assert.equal((await request("GET", "/bundle", { range: "bytes=0-3" })).body, bundle.body);
    const oneRange = await request("GET", "/single", { range: "bytes=1-3" });
    assert.equal(oneRange.status, 206);
    assert.equal(oneRange.body, "bcd");
    const escaped = await request("GET", "/../" + path.basename(outside) + "/secret.txt");
    assert([403, 404].includes(escaped.status));
    assert(!escaped.body.includes("outside-secret"));
    assert.equal((await request("GET", "/escape")).status, 403);
    assert.equal((await request("GET", "/bad-bundle")).status, 400);
    assert.equal((await request("GET", "/leak.txt")).status, 403);
    assert.equal((await request("GET", "/linked.txt")).body, "hello world");
    assert.equal((await request("GET", "/index-link/")).status, 403);
    assert.equal((await request("GET", "/manifest-link")).status, 403);
    assert.equal((await request("GET", "/%00")).status, 400);
    assert.equal((await request("GET", "/hello.txt")).body, "hello world");
    assert.equal((await request("POST", "/hello.txt", {}, "payload")).body, "hello world");
    assert.equal((await request("GET", "/missing")).status, 404);
  } finally {
    child.kill();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
})().catch(function(err) { console.error(err); process.exitCode = 1; });