'use strict';
/* Zero-dependency server: serves public/ and the /api routes. Run with: npm start */

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { handle } = require('./lib/handler');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

function serveStatic(req, res) {
  const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
  const rel = pathname === '/' ? '/index.html' : pathname;
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (file.indexOf(PUBLIC_DIR + path.sep) !== 0) { res.statusCode = 403; return res.end('Forbidden'); }
  fs.readFile(file, function (err, data) {
    if (err) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(data);
  });
}

const server = http.createServer(function (req, res) {
  if (req.url === '/health') { res.setHeader('Content-Type', 'text/plain'); return res.end('ok'); }
  if (req.url.indexOf('/api/') === 0 || req.url === '/api') return handle(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end('Method not allowed'); }
  return serveStatic(req, res);
});

// A classroom of students opens many connections at once.
server.keepAliveTimeout = 30000;
server.maxConnections = 2000;

server.listen(PORT, '0.0.0.0', function () {
  console.log('\nSpeech feedback is running.\n');
  console.log('  This computer:   http://localhost:' + PORT);
  const nets = os.networkInterfaces();
  Object.keys(nets).forEach(function (name) {
    (nets[name] || []).forEach(function (n) {
      if (n.family === 'IPv4' && !n.internal) console.log('  Same Wi-Fi:      http://' + n.address + ':' + PORT + '   (share this with students)');
    });
  });
  console.log('  Host page:       add #host to the address, for example http://localhost:' + PORT + '/#host');
  if (!process.env.HOST_PASSWORD) console.log('\n  Host password is "teacher123". Set HOST_PASSWORD to change it.');
  console.log('');
});

module.exports = server;
