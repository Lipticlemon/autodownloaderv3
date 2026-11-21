const http = require('http');
const server = http.createServer((req, res) => {
  console.log('REQUEST ' + req.url);
  if (req.url === '/stall' || req.url === '/cancel') return;
  if (req.url === '/error') {
    res.writeHead(503, { 'Content-Type': 'text/plain' });
    return res.end('Temporary failure');
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(req.url === '/invalid' ? 'not json' : JSON.stringify({ tag_name: '9999.12.31' }));
});
server.listen(0, '127.0.0.1', () => console.log('http://127.0.0.1:' + server.address().port));
