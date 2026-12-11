#!/bin/bash
# Boot the server, exercise every endpoint against live YouTube, then stop it.
cd /scratch/work/vidze-web || exit 1
PORT=5199
node server/index.js > /tmp/srv.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
for i in $(seq 1 40); do
  sleep 1
  if curl -s -m 2 "http://127.0.0.1:$PORT/api/health" > /tmp/health.json 2>/dev/null; then break; fi
done
B="http://127.0.0.1:$PORT"
echo "health: $(cat /tmp/health.json)"

j() { python3 -c "import json,sys;d=json.load(sys.stdin);$1" 2>&1 | head -30; }

echo "== home =="
curl -s -m 120 "$B/api/home" -o /tmp/home.json
j "print('shelves:',[(s['title'],len(s['items'])) for s in d['shelves']][:10]);print('first:',json.dumps(d['shelves'][0]['items'][0])[:260])" < /tmp/home.json

echo "== search =="
curl -s -m 60 "$B/api/search?q=india%20tech" -o /tmp/search.json
j "print('items',len(d['items']),'shorts',len(d['shorts']),'token',bool(d['token']));print(json.dumps(d['items'][0])[:260])" < /tmp/search.json

echo "== search filter views =="
curl -s -m 60 "$B/api/search?q=music&filter=views" -o /tmp/search2.json
j "print('items',len(d['items']),'| first views:',d['items'][0]['views'])" < /tmp/search2.json

echo "== suggest =="
curl -s -m 20 "$B/api/suggest?q=lofi" | j "print(d['suggestions'][:5])"

echo "== channel =="
curl -s -m 60 "$B/api/channel/UCXuqSBlHAE6Xw-yeJA0Tunw?tab=videos" -o /tmp/ch.json
j "print(d['channel']['title'],'|',d['channel']['subs'],'| items',len(d['items']),'| token',bool(d['token']));print('item0:',d['items'][0]['title'][:60])" < /tmp/ch.json

echo "== channel shorts tab =="
curl -s -m 60 "$B/api/channel/UCXuqSBlHAE6Xw-yeJA0Tunw?tab=shorts" -o /tmp/chs.json
j "print('shorts',len(d['shorts']))" < /tmp/chs.json

echo "== watch =="
curl -s -m 90 "$B/api/watch/dQw4w9WgXcQ" -o /tmp/watch.json
j "v=d['video'];print('title:',v['title'][:50]);print('client',v['client'],'family',v['codecFamily'],'prog',[f['qualityLabel'] for f in v['progressive']],'ladder',[f['height'] for f in v['video']],'audio',v['audio']['itag'] if v['audio'] else None);print('related',len(d['related']),'commentsToken',bool(d['comments']['token']),'caps',len(v['captions']))" < /tmp/watch.json

echo "== playlist =="
curl -s -m 60 "$B/api/playlist/PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI" -o /tmp/pl.json
j "print(d['playlist']['title'][:50],'|',d['playlist']['count'],'| items',len(d['items']))" < /tmp/pl.json

echo "== shorts =="
curl -s -m 90 "$B/api/shorts" -o /tmp/sh.json
j "print('shorts',len(d['items']));print(json.dumps(d['items'][0])[:200])" < /tmp/sh.json

echo "== store =="
curl -s -m 10 "$B/api/state" | j "print('keys',list(d.keys()))"
curl -s -m 10 -X POST "$B/api/subscriptions" -H 'content-type: application/json' -d '{"channel":{"id":"UCXuqSBlHAE6Xw-yeJA0Tunw","name":"Linus Tech Tips"}}' | j "print('sub:',d['subscribed'],len(d['subscriptions']))"
curl -s -m 10 -X POST "$B/api/playlists" -H 'content-type: application/json' -d '{"name":"Test list"}' | j "print('playlist:',d['id'],d['name'])"

echo "== media proxy guard =="
curl -s -m 10 "$B/api/media?u=https%3A%2F%2Fevil.example.com%2Fx" | j "print('blocked:',d)"
echo "== media proxy range (googlevideo, may be refused in sandbox) =="
python3 - <<'PY'
import json
w=json.load(open('/tmp/watch.json'))
f=w['video']['video'][0]
import urllib.parse, subprocess
u=urllib.parse.quote(f['url'],safe='')
out=subprocess.run(['curl','-s','-m','25','-o','/tmp/chunk.bin','-w','%{http_code} %{size_download}','-H','Range: bytes=0-20000',f'http://127.0.0.1:5199/api/media?u={u}'],capture_output=True,text=True)
print('proxy range:',out.stdout)
PY

echo "== server errors =="
grep -i "error\|warn" /tmp/srv.log | head -10
