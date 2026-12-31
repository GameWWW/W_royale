// Отдаёт веб-версию из ./web и соединяет игроков
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { WebSocketServer } = require('ws');
const WEB = path.join(__dirname, 'web'), DB = path.join(__dirname, 'users.json');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.png': 'image/png' };
const users = Object.assign(Object.create(null), fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB)) : {});
const save = () => fs.writeFileSync(DB, JSON.stringify(users));
const online = new Map(), invites = new Set();
const server = http.createServer((req, res) => {
  const file = path.join(WEB, path.normalize(req.url.split('?')[0].replace(/\/$/, '/index.html')));
  if (!file.startsWith(WEB + path.sep)) return res.writeHead(403).end();
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end('not found');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data);
  });
});
const send = (ws, m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));
const info = (ws, text) => send(ws, { t: 'info', text });
function friends(nick) {
  if (users[nick]) send(online.get(nick), { t: 'friends', list: users[nick].friends.map(f => ({ nick: f, online: online.has(f) })) });
}
const notify = nick => Object.keys(users).filter(n => users[n].friends.includes(nick)).forEach(friends);
function leave(ws) {
  const p = ws.peer;
  if (!p) return;
  ws.peer = p.peer = null;
  send(p, { t: 'peer_left' });
}
new WebSocketServer({ server, maxPayload: 65536 }).on('connection', ws => {
  ws.on('error', () => {});
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m) return;
    if (m.t === 'hello') {
      const n = String(m.nick || '').trim();
      if (!/^[\p{L}\p{N}_-]{3,16}$/u.test(n)) return info(ws, 'Ник: 3-16 букв или цифр');
      if (users[n] && users[n].token !== m.token) return info(ws, 'Этот ник занят');
      users[n] ||= { token: crypto.randomUUID(), friends: [] };
      save();
      if (ws.nick && ws.nick !== n) { online.delete(ws.nick); notify(ws.nick); }
      ws.nick = n; online.set(n, ws);
      send(ws, { t: 'welcome', token: users[n].token });
      info(ws, 'Вы вошли как ' + n);
      friends(n); return notify(n);
    }
    const me = ws.nick;
    if (!me) return info(ws, 'Сначала войдите под ником');
    if (m.t === 'add' || m.t === 'remove') {
      const n = String(m.nick);
      if (!users[n] || n === me) return info(ws, 'Игрок не найден');
      for (const [a, b] of [[me, n], [n, me]]) {
        users[a].friends = users[a].friends.filter(x => x !== b);
        if (m.t === 'add') users[a].friends.push(b);
        friends(a);
      }
      save();
    } else if (m.t === 'invite' && users[me].friends.includes(m.to)) {
      invites.add(me + '>' + m.to);
      send(online.get(m.to), { t: 'invited', from: me });
      info(ws, 'Приглашение отправлено');
    } else if (m.t === 'accept' && invites.delete(m.from + '>' + me)) {
      const host = online.get(m.from);
      if (!host || host.peer || ws.peer) return info(ws, 'Игрок недоступен');
      host.peer = ws; ws.peer = host;
      send(host, { t: 'start', role: 'host', peer: me });
      send(ws, { t: 'start', role: 'guest', peer: m.from });
    } else if (m.t === 'relay') send(ws.peer, { t: 'relay', d: m.d });
    else if (m.t === 'leave') leave(ws);
  });
  ws.on('close', () => {
    leave(ws);
    if (ws.nick && online.get(ws.nick) === ws) { online.delete(ws.nick); notify(ws.nick); }
  });
});
server.listen(process.env.PORT || 8080);
