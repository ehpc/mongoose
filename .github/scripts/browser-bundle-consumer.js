"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const acorn = require("acorn");
const puppeteer = require("puppeteer-core");
const bundle = path.resolve(__dirname, "../../dist/browser.umd.js");

function check(mongoose) {
  const schema = new mongoose.Schema({ name: { type: String, required: true }, age: { type: Number, min: 0 } });
  const valid = new mongoose.Document({ name: "Ada", age: 42 }, schema);
  const invalid = new mongoose.Document({ age: -1 }, schema);
  return { valid: !valid.validateSync(), errors: Object.keys(invalid.validateSync().errors).sort() };
}

(async function() {
  acorn.parse(fs.readFileSync(bundle, "utf8"), { ecmaVersion: 5 });
  assert.deepStrictEqual(check(require(bundle)), { valid: true, errors: ["age", "name"] });
  const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox", "--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"] });
  try {
    const page = await browser.newPage();
    await page.goto("about:blank");
    await page.addScriptTag({ path: bundle });
    const mongoose = await page.evaluateHandle(function() { return window.mongoose; });
    const result = await page.evaluate(check, mongoose);
    assert.deepStrictEqual(result, { valid: true, errors: ["age", "name"] });
  } finally {
    await browser.close();
  }
})().catch(function(err) { console.error(err); process.exitCode = 1; });
