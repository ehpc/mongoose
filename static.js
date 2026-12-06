'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const url = require('url');
const mime = require('mime-types');
const serveStatic = require('serve-static');
const root = fs.realpathSync(process.cwd());
const nul = String.fromCharCode(0);
const serve = serveStatic(root, {
  dotfiles: 'allow',
  redirect: false,
  cacheControl: false,
  setHeaders: function(res) { res.setHeader('Cache-Control', 'max-age=0'); }
});

function insideRoot(file) {
  const relative = path.relative(root, file);
  return relative !== '..' && relative.indexOf('..' + path.sep) !== 0 && !path.isAbsolute(relative);
}

function end(res, status) {
  res.statusCode = status;
  res.end();
}

function streamBundle(req, res, directory, files) {
  const resolved = [];
  let pending = files.length;
  let failed = false;
  if (!pending) return sendBundle(req, res, []);
  files.forEach(function(file, index) {
    if (typeof file !== 'string' || file.indexOf(nul) !== -1) {
      if (!failed) { failed = true; end(res, 400); }
      return;
    }
    const candidate = path.resolve(directory, file);
    if (!insideRoot(candidate)) {
      if (!failed) { failed = true; end(res, 403); }
      return;
    }
    fs.realpath(candidate, function(err, real) {
      if (failed) return;
      if (err) { failed = true; return end(res, 404); }
      if (!insideRoot(real)) { failed = true; return end(res, 403); }
      fs.stat(real, function(statErr, stat) {
        if (failed) return;
        if (statErr || !stat.isFile()) { failed = true; return end(res, 404); }
        resolved[index] = { name: file, path: real, stat: stat };
        if (--pending === 0) sendBundle(req, res, resolved);
      });
    });
  });
}

function sendBundle(req, res, files) {
  let size = 0;
  let inode = 0;
  let mtime = 0;
  files.forEach(function(file) {
    size += file.stat.size;
    inode += file.stat.ino;
    mtime = Math.max(mtime, Date.parse(file.stat.mtime));
  });
  const etag = JSON.stringify([inode, size, mtime].join('-'));
  const headers = {
    'Cache-Control': 'max-age=0',
    ETag: etag,
    'Last-Modified': new Date(mtime).toUTCString(),
    'Content-Type': files.length ? (mime.lookup(files[0].name) || 'application/octet-stream') : 'application/octet-stream',
    'Content-Length': size
  };
  const clientTime = Date.parse(req.headers['if-modified-since']);
  const clientTag = req.headers['if-none-match'];
  if ((clientTime || clientTag) && (!clientTag || clientTag === etag) && (!clientTime || clientTime >= mtime)) {
    res.writeHead(304, { 'Cache-Control': 'max-age=0', ETag: etag });
    return res.end();
  }
  let start = 0;
  let finish = size - 1;
  let status = 200;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (files.length === 1 && range && (range[1] || range[2])) {
    if (!range[1]) { start = size - Number(range[2]); finish = size - 1; }
    else { start = Number(range[1]); finish = range[2] ? Number(range[2]) : size - 1; }
    if (start >= 0 && start < finish && finish < size) {
      status = 206;
      headers['Content-Range'] = 'bytes ' + start + '-' + finish + '/' + size;
      headers['Content-Length'] = finish - start + 1;
    } else { start = 0; finish = size - 1; }
  }
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || !files.length) return res.end();
  let index = 0;
  function next() {
    if (index === files.length) return res.end();
    const item = files[index++];
    const options = status === 206 ? { start: start, end: finish } : {};
    const input = fs.createReadStream(item.path, options);
    input.on('error', function(err) { res.destroy(err); });
    input.on('end', next);
    input.pipe(res, { end: false });
  }
  next();
}

function directoryFallback(req, res, pathname, directory) {
  fs.stat(directory, function(err, stat) {
    if (err || !stat.isDirectory()) return end(res, 404);
    fs.stat(path.join(directory, 'index.html'), function(indexErr, indexStat) {
      if (!indexErr && indexStat.isFile() && pathname.slice(-1) !== '/') {
        res.statusCode = 301;
        res.setHeader('Location', encodeURI(pathname) + '/');
        return res.end();
      }
      fs.realpath(path.join(directory, 'index.json'), function(pathErr, manifest) {
        if (pathErr) return end(res, 404);
        if (!insideRoot(manifest)) return end(res, 403);
        fs.readFile(manifest, 'utf8', function(readErr, content) {
          if (readErr) return end(res, 404);
          let index;
          try { index = JSON.parse(content); } catch (parseErr) { return end(res, 400); }
          if (!index || !Array.isArray(index.files)) return end(res, 400);
          streamBundle(req, res, directory, index.files);
        });
      });
    });
  });
}

function startStaticServer(omitFavicon) {
  const server = http.createServer(function(req, res) {
    if (omitFavicon && req.url === '/favicon.ico') {
      req.destroy();
      res.statusCode = 204;
      return res.end();
    }
    req.resume();
    let pathname;
    try { pathname = decodeURIComponent(url.parse(req.url).pathname); } catch (err) { return end(res, 400); }
    if (pathname.indexOf(nul) !== -1) return end(res, 400);
    const file = path.resolve(root, '.' + pathname);
    if (!insideRoot(file)) return end(res, 403);
    const method = req.method;
    if (method !== 'GET' && method !== 'HEAD') {
      req.method = 'GET';
      res.once('finish', function() { req.method = method; });
    }
    fs.realpath(file, function(realErr, real) {
      if (realErr) return end(res, 404);
      if (!insideRoot(real)) return end(res, 403);
      fs.stat(real, function(statErr, stat) {
        if (statErr) return end(res, 404);
        if (!stat.isDirectory()) return dispatch();
        fs.realpath(path.join(real, 'index.html'), function(indexErr, indexFile) {
          if (!indexErr && !insideRoot(indexFile)) return end(res, 403);
          dispatch();
        });
      });
    });
    function dispatch() {
      serve(req, res, function(err) {
        if (err) return end(res, err.statusCode || 500);
        directoryFallback(req, res, pathname, file);
      });
    }
  }).listen(8088);
  console.error(omitFavicon ? 'now listening on http://localhost:8088' : 'now listening on localhost:8088');
  return server;
}

module.exports = startStaticServer;
if (require.main === module) startStaticServer(true);