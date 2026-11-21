const http = require('http');
const fs = require('fs');
const dir = process.argv[2];
const a = fs.readFileSync(dir + '/first.mp4');
const b = fs.readFileSync(dir + '/second.mp4');
http.createServer((req,res) => {
  const source = req.url === '/first.mp4' ? a : b;
  let start = 0;
  let end = source.length - 1;
  let code = 200;
  if (req.headers.range) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    if (!m) { res.writeHead(416); res.end(); return; }
    start=Number(m[1]); if(m[2]) end=Math.min(end,Number(m[2]));
    code=206;
  }
  if(start>end){res.writeHead(416);res.end();return;}
  const headers={'Content-Type':'video/mp4','Content-Length':end-start+1,'Accept-Ranges':'bytes'};
  if(code===206) headers['Content-Range']=`bytes ${start}-${end}/${source.length}`;
  res.writeHead(code,headers);
  if(req.method==='HEAD'){res.end();return;}
  let pos=start;
  const timer=setInterval(()=>{
    const next=Math.min(end+1,pos+1024);res.write(source.subarray(pos,next));pos=next;
    if(pos>end){clearInterval(timer);res.end();}
  },10);
  res.on('close',()=>clearInterval(timer));
}).listen(0,'127.0.0.1',function(){console.log('http://127.0.0.1:'+this.address().port);});
