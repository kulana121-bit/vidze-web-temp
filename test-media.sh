#!/bin/bash
# Prove the media proxy passes byte ranges through untouched, with the right
# client headers, and refuses anything that is not googlevideo.
cd /scratch/work/vidze-web || exit 1

# A tiny origin server that serves a 2 MB file and honours Range.
mkdir -p /tmp/origin && head -c 2097152 /dev/urandom > /tmp/origin/blob.bin
cat > /tmp/origin/serve.js <<'EOF'
const http = require('node:http');
const fs = require('node:fs');
const path = '/tmp/origin/blob.bin';
const size = fs.statSync(path).size;
http.createServer((req, res) => {
  const range = req.headers.range;
  if (!range) {
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': size, 'accept-ranges': 'bytes' });
    return fs.createReadStream(path).pipe(res);
  }
  const m = /bytes=(\d+)-(\d*)/.exec(range);
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : size - 1;
  res.writeHead(206, {
    'content-type': 'video/mp4',
    'content-range': `bytes ${start}-${end}/${size}`,
    'content-length': end - start + 1,
    'accept-ranges': 'bytes',
  });
  fs.createReadStream(path, { start, end }).pipe(res);
}).listen(5210, '127.0.0.1', () => console.log('origin up'));
EOF
node /tmp/origin/serve.js > /tmp/origin.log 2>&1 &
ORIGIN=$!
VIDZE_MEDIA_HOSTS=127.0.0.1 PORT=5199 node server/index.js > /tmp/srv.log 2>&1 &
SRV=$!
trap 'kill $SRV $ORIGIN 2>/dev/null' EXIT
for i in $(seq 1 30); do sleep 1; curl -s -m 2 http://127.0.0.1:5199/api/health > /dev/null && break; done

U=$(python3 -c "import urllib.parse;print(urllib.parse.quote('http://127.0.0.1:5210/blob.bin',safe=''))")
echo "--- full fetch ---"
curl -s -o /tmp/full.bin -w "status=%{http_code} size=%{size_download} type=%{content_type}\n" "http://127.0.0.1:5199/api/media?u=$U"
echo "--- range 1000-1999 ---"
curl -s -D /tmp/h.txt -o /tmp/part.bin -H 'Range: bytes=1000-1999' -w "status=%{http_code} size=%{size_download}\n" "http://127.0.0.1:5199/api/media?u=$U"
grep -i "content-range\|accept-ranges\|access-control" /tmp/h.txt
echo "--- bytes match origin? ---"
python3 - <<'PY'
import hashlib
full = open('/tmp/full.bin','rb').read()
part = open('/tmp/part.bin','rb').read()
print('full len', len(full), 'part len', len(part))
print('range slice identical:', full[1000:2000] == part)
PY
echo "--- guard: non-googlevideo host ---"
curl -s "http://127.0.0.1:5199/api/media?u=$(python3 -c "import urllib.parse;print(urllib.parse.quote('https://evil.example.com/x.mp4',safe=''))")"
echo
echo "--- captions guard ---"
curl -s "http://127.0.0.1:5199/api/captions?u=$(python3 -c "import urllib.parse;print(urllib.parse.quote('https://evil.example.com/x',safe=''))")"
echo
echo "--- client-header derivation from a googlevideo URL ---"
node -e "
const {forStreamUrl, mediaHeaders} = require('/scratch/work/vidze-web/server/player');
for (const u of ['https://rr3---sn-x.googlevideo.com/videoplayback?c=ANDROID_VR&cver=1.65.10',
                 'https://rr3---sn-x.googlevideo.com/videoplayback?c=IOS&cver=21.26.4',
                 'https://rr3---sn-x.googlevideo.com/videoplayback?c=VISIONOS&cver=1.02',
                 'https://rr3---sn-x.googlevideo.com/videoplayback?c=WEB&cver=2.2024']) {
  const c = forStreamUrl(u);
  console.log(u.split('?')[1], '->', c.clientName, '| ua:', c.userAgent.slice(0,32));
}
"
echo "--- server errors ---"
grep -i error /tmp/srv.log | head -5
