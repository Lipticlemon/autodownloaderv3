'use strict';

// Local test media only. The server never makes outgoing requests.
const http = require('http');
const fs = require('fs');
const media = fs.readFileSync(process.argv[2]);
const server = http.createServer((request, response) => {
  if (request.url === '/playlist.html') {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end('<!doctype html><title>Local playlist fixture</title><video controls src="/fixture.mp4"></video><video controls src="/fixture-two.mp4"></video>');
    return;
  }
  const slow = request.url === '/slow.mp4';
  if (request.url !== '/fixture.mp4' && request.url !== '/fixture-two.mp4' && !slow) {
    response.writeHead(404); response.end(); return;
  }
  let start = 0;
  let end = media.length - 1;
  let status = 200;
  if (request.headers.range) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range);
    if (!match) { response.writeHead(416); response.end(); return; }
    start = Number(match[1]);
    if (match[2]) end = Math.min(Number(match[2]), end);
    if (start > end) { response.writeHead(416); response.end(); return; }
    status = 206;
  }
  const headers = {
    'Content-Type': 'video/mp4',
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes'
  };
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${media.length}`;
  response.writeHead(status, headers);
  if (request.method === 'HEAD') { response.end(); return; }
  if (!slow) { response.end(media.subarray(start, end + 1)); return; }
  let cursor = start;
  const timer = setInterval(() => {
    const next = Math.min(cursor + 1024, end + 1);
    response.write(media.subarray(cursor, next)); cursor = next;
    if (cursor > end) { clearInterval(timer); response.end(); }
  }, 100);
  response.on('close', () => clearInterval(timer));
});
server.listen(0, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${server.address().port}`);
});
