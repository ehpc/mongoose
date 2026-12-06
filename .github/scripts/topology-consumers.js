"use strict";

const assert = require("assert");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const MongoClient = require("mongodb").MongoClient;
const topology = require("mongodb-topology-manager");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "mongoose-{topology}-"));
const mongod = process.env.TOPO_MONGOD;
const mongos = process.env.TOPO_MONGOS;

function freePort() {
  return new Promise(function(resolve, reject) {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", function() {
      const port = server.address().port;
      server.close(function(err) { if (err) reject(err); else resolve(port); });
    });
  });
}

function options(port, name) {
  const dbpath = path.join(root, name);
  fs.mkdirSync(dbpath, { recursive: true });
  return { bind_ip: "127.0.0.1", port: port, dbpath: dbpath };
}

async function ping(uri) {
  const client = await MongoClient.connect(uri, { useNewUrlParser: true, useUnifiedTopology: true });
  try { assert.strictEqual((await client.db("admin").command({ ping: 1 })).ok, 1); }
  finally { await client.close(); }
}

(async function() {
  try {
    if (!["single", "repl", "sharded"].includes(process.argv[2])) throw new Error("Expected a topology mode");
    if (process.argv[2] === "single") {
    console.log("Testing standalone topology");
    const singlePort = await freePort();
    const single = new topology.Server(mongod, options(singlePort, "single"));
    try {
      fs.writeFileSync(path.join(single.options.dbpath, "old-data"), "old");
      const keep = path.join(root, "keep");
      fs.writeFileSync(keep, "keep");
      await single.purge();
      assert(!fs.existsSync(path.join(single.options.dbpath, "old-data")));
      assert.equal(fs.readFileSync(keep, "utf8"), "keep");
      await single.purge();
      assert(fs.existsSync(single.options.dbpath));
      console.log("Starting standalone");
      await single.start();
      console.log("Standalone started");
      await ping("mongodb://127.0.0.1:" + singlePort);
    } finally { await single.stop(); }

    }
    if (process.argv[2] === "repl") {
    console.log("Testing replica topology");
    const replPorts = [await freePort(), await freePort(), await freePort()];
    const repl = new topology.ReplSet(mongod, [
      { options: options(replPorts[0], "repl0") },
      { options: options(replPorts[1], "repl1") },
      { arbiterOnly: true, options: options(replPorts[2], "repl2") }
    ], { replSet: "rs" });
    try {
      console.log("Starting replica set");
      await repl.start();
      console.log("Replica set started");
      await ping("mongodb://127.0.0.1:" + replPorts[0] + ",127.0.0.1:" + replPorts[1] + ",127.0.0.1:" + replPorts[2] + "/?replicaSet=rs");
    } finally { await repl.stop(); }

    }
    if (process.argv[2] === "sharded") {
    console.log("Testing sharded topology");
    const shardPort = await freePort();
    const configPort = await freePort();
    const proxyPort = await freePort();
    const sharded = new topology.Sharded({ mongod: mongod, mongos: mongos });
    try {
      const shardOptions = options(shardPort, "shard");
      shardOptions.shardsvr = null;
      await sharded.addShard([{ options: shardOptions }], { replSet: "rs1" });
      await sharded.addConfigurationServers([{ options: options(configPort, "config") }], { replSet: "rs0" });
      await sharded.addProxies([{ bind_ip: "127.0.0.1", port: proxyPort, configdb: "127.0.0.1:" + configPort }], { binary: mongos });
      console.log("Starting sharded topology");
      await sharded.start();
      console.log("Sharded topology started");
      await sharded.enableSharding("test");
      await ping("mongodb://127.0.0.1:" + proxyPort);
    } finally { await sharded.stop(); }
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(function(err) { console.error(err); process.exitCode = 1; });