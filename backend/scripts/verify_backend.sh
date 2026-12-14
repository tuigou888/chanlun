#!/usr/bin/env bash
# Django 后端全链路验证：启动 → 健康检查/扫描状态/榜单/搜索/个股分析(实网) → 发起真实扫描 → 榜单复查 → 停止
set -u
cd "$(dirname "$0")/.." || exit 1

echo "== 1. 启动 Django (3001) =="
pkill -f "manage.py runserver" 2>/dev/null; sleep 1
nohup python3 manage.py runserver 0.0.0.0:3001 --noreload > backend.log 2>&1 &
ok=""
for _ in $(seq 1 60); do
  # 用真实业务接口探活（触碰 DB + 状态机），比 /api/health 更严格
  if curl -s --max-time 2 http://127.0.0.1:3001/api/scan 2>/dev/null | rg -q '"current"'; then ok=1; break; fi
  sleep 0.5
done
[ -z "$ok" ] && { echo "后端启动失败"; tail -20 backend.log; exit 1; }
sleep 1
echo "后端已就绪"

echo "== 2. 网关链路 (Caddy :81 + XTransformPort=3001) =="
curl -s --max-time 8 "http://127.0.0.1:81/api/health?XTransformPort=3001" && echo

echo "== 3. GET /api/scan（历史状态） =="
curl -s --max-time 10 "http://127.0.0.1:3001/api/scan" | python3 -c "
import json,sys
d=json.load(sys.stdin)
c=d['current']
print('current:', c['status'], 'running=', c['running'])
print('lastRuns:', len(d['lastRuns']), '| 最新:', d['lastRuns'][0]['pool'], d['lastRuns'][0]['status'], '信号', d['lastRuns'][0]['signalCount'])
print('sources:', {k: v['available'] for k,v in d['sources'].items()})
assert d['lastRuns'] and d['sources'], '契约字段缺失'
print('PASS')"
[ $? -ne 0 ] && exit 1

echo "== 4. GET /api/signals（历史榜单） =="
curl -s --max-time 10 "http://127.0.0.1:3001/api/signals?limit=3" | python3 -c "
import json,sys
d=json.load(sys.stdin)
print('run:', d['run']['id'][:10], d['run']['pool'], '| signals:', len(d['signals']))
for s in d['signals']:
    print('  ', s['code'], s['name'], s['mainType'], 'score', s['score'], 'types', s['types'], 'detailKeys', len(s['detail']))
assert d['signals'], '历史榜单为空'
print('PASS')"
[ $? -ne 0 ] && exit 1

echo "== 5. GET /api/stock/search =="
curl -s --max-time 10 "http://127.0.0.1:3001/api/stock/search?q=600519" | python3 -c "
import json,sys; d=json.load(sys.stdin)
s=d['stocks'][0]; print('  按代码:', s['code'], s['name'], 'market', s['market'])
assert s['code']=='600519'
print('PASS')"
curl -s --max-time 10 -G --data-urlencode "q=茅台" "http://127.0.0.1:3001/api/stock/search" | python3 -c "
import json,sys; d=json.load(sys.stdin)
print('  按名称:', [s['name'] for s in d['stocks'][:3]])
assert any('茅台' in s['name'] for s in d['stocks'])
print('PASS')"
[ $? -ne 0 ] && exit 1

echo "== 6. GET /api/analysis?code=600519&period=daily（实网行情+缠论） =="
time curl -s --max-time 60 "http://127.0.0.1:3001/api/analysis?code=600519&period=daily" | python3 -c "
import json,sys
d=json.load(sys.stdin)
if 'error' in d: print('接口报错:', d['error']); sys.exit(1)
print('  stock:', d['stock']['code'], d['stock']['name'])
print('  klines:', len(d['klines']), '| merged:', len(d['merged']), '| bis:', len(d['bis']), '| segs:', len(d['segs']), '| pivots:', len(d['pivots']), '| points:', len(d['points']))
print('  lastClose:', d['lastClose'], 'changePct: %.2f' % d['changePct'])
print('  weeklyContext:', d['weeklyContext']['direction'], '-', d['weeklyContext']['note'][:30])
print('  summary:', d['summary'][:60], '...')
assert len(d['klines'])>200 and len(d['bis'])>5, '结构规模异常'
print('PASS')"
[ $? -ne 0 ] && exit 1

echo "== 7. POST /api/scan 自定义池真实扫描 =="
curl -s --max-time 10 -X POST "http://127.0.0.1:3001/api/scan" -H "Content-Type: application/json" \
  -d '{"pool":"custom","customCodes":"600519,000001,300750,002376,601318","buy1":true,"buy2":true,"buy3":true,"score":true,"minScore":20,"excludeST":true,"minBars":90}' && echo
for _ in $(seq 1 120); do
  st=$(curl -s --max-time 5 "http://127.0.0.1:3001/api/scan" | python3 -c "
import json,sys
c=json.load(sys.stdin)['current']
print(c['status'], c['processed'], c['total'], c['found'], c.get('phase','')[:20])")
  echo "  轮询: $st"
  echo "$st" | rg -q "^(done|failed|cancelled)" && break
  sleep 2
done
echo "$st" | rg -q "^done" || { echo "扫描未完成: $st"; tail -15 backend.log; exit 1; }

echo "== 8. 复查新榜单 =="
curl -s --max-time 10 "http://127.0.0.1:3001/api/signals?limit=10" | python3 -c "
import json,sys
d=json.load(sys.stdin)
r=d['run']
print('  最新run:', r['pool'], r['status'], 'processed', r['processed'], '/', r['total'], '信号', r['signalCount'])
for s in d['signals'][:6]:
    print('   ', s['code'], s['name'], s['mainType'], 'score', s['score'], '@', s['signalDate'])
assert r['processed']==r['total'], '扫描未扫完'
print('PASS')"
[ $? -ne 0 ] && exit 1

echo "== 9. 停止服务 =="
pkill -f "manage.py runserver"; sleep 1
echo "===== 全部验证通过 ====="
