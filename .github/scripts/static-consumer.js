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
const child = spawn(process.execPath, [path.resolve(__dirname, "../../static.js")], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
function request(method, pathname, headers) {
  return new Promise(function(resolve, reject) {
    const req = http.request({ host: "127.0.0.1", port: 8088, path: pathname, method: method, headers: headers }, function(res) {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.setTimeout(5000, () => req.destroy(new Error("Static request timed out")));
    req.on("error", err => { err.message = method + " " + pathname + ": " + err.message + "; server: " + output; reject(err); });
    req.end();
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
    assert.equal((await request("GET", "/missing")).status, 404);
  } finally {
    child.kill();
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(function(err) { console.error(err); process.exitCode = 1; });
