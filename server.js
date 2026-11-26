/* 局域网联机服务器 —— 零依赖，只用 Node.js 内置模块
 * 启动：node server.js   （或双击 start-lan.bat）
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { exec } = require('child_process');

const DIR = __dirname;
const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const rooms = new Map();          // room -> { slots: {w,b}, cfg, createdAt }
const ROOM_TTL = 30 * 60 * 1000;  // 空房间 30 分钟后回收

function lanIPs() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

function send(ws, obj) {
  if (!ws || ws.destroyed || !ws.writable) return;
  let data;
  try { data = Buffer.from(JSON.stringify(obj)); } catch (e) { return; }
  let head;
  if (data.length < 126) {
    head = Buffer.from([0x81, data.length]);
  } else if (data.length < 65536) {
    head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(data.length, 2);
  } else {
    head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(data.length), 2);
  }
  try { ws.write(Buffer.concat([head, data])); } catch (e) {}
}

function rawFrame(ws, opcode, payload) {
  if (!ws || ws.destroyed) return;
  const head = Buffer.from([0x80 | opcode, payload.length]);
  try { ws.write(Buffer.concat([head, payload])); } catch (e) {}
}

function normalizeRoom(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
}

function roomOf(name) {
  let r = rooms.get(name);
  if (!r) { r = { slots: { w: null, b: null }, cfg: null, createdAt: Date.now() }; rooms.set(name, r); }
  return r;
}

function peerOf(room, slot) {
  return room.slots[slot.color === 'w' ? 'b' : 'w'];
}

function broadcastState(room) {
  const ws = room.slots.w, bs = room.slots.b;
  const full = !!(ws && ws.alive && bs && bs.alive);
  const n = (ws && ws.alive ? 1 : 0) + (bs && bs.alive ? 1 : 0);
  send(ws && ws.ws, { t: 'peerstate', ready: full, peers: n });
  send(bs && bs.ws, { t: 'peerstate', ready: full, peers: n });
}

function handleMsg(ws, state, msg) {
  if (!msg || typeof msg !== 'object') return;
  const room = roomOf(state.room);

  if (msg.t === 'join') {
    // 同一身份重连：恢复原座位，不重置棋局
    const id = String(msg.id || '').slice(0, 64);
    for (const color of ['w', 'b']) {
      const s = room.slots[color];
      if (s && s.id && s.id === id) {
        const wasAlive = s.alive;
        s.ws = ws; s.alive = true; state.color = color; state.id = id;
        send(ws, { t: 'joined', color, room: state.room, cfg: room.cfg, resumed: true, ips: lanIPs(), port: state.port });
        if (!wasAlive) send(peerOf(room, s) && peerOf(room, s).ws, { t: 'syncrequest' });
        broadcastState(room);
        return;
      }
    }
    const free = !room.slots.w || !room.slots.w.alive ? 'w' : (!room.slots.b || !room.slots.b.alive ? 'b' : null);
    if (!free) { send(ws, { t: 'error', msg: '房间已满（每间最多 2 人），请换一个房间号' }); return; }
    if (!room.cfg && msg.cfg && typeof msg.cfg === 'object') room.cfg = msg.cfg;
    room.slots[free] = { ws, id: String(msg.id || ''), color: free, alive: true };
    state.color = free; state.id = String(msg.id || '');
    send(ws, { t: 'joined', color: free, room: state.room, cfg: room.cfg, resumed: false, ips: lanIPs(), port: state.port });
    broadcastState(room);
    return;
  }

  // 以下消息必须已入座
  if (!state.color) return;
  const mine = room.slots[state.color];
  if (!mine || mine.ws !== ws) return;
  const other = peerOf(room, mine);

  switch (msg.t) {
    case 'move':
      if (msg.color !== state.color) return;
      // 只转发最小信息，避免把本地状态污染给对手
      send(other && other.ws, {
        t: 'move', color: msg.color,
        from: String(msg.from || '').slice(0, 2),
        to: String(msg.to || '').slice(0, 2),
        promotion: msg.promotion ? String(msg.promotion)[0] : null
      });
      break;
    case 'newgame':
      send(other && other.ws, { t: 'newgame', by: state.color });
      break;
    case 'syncstate':
      send(other && other.ws, {
        t: 'syncstate',
        fen: String(msg.fen || '').slice(0, 120),
        stepsW: Number(msg.stepsW) || 0, stepsB: Number(msg.stepsB) || 0,
        log: Array.isArray(msg.log) ? msg.log.slice(-200) : [],
        turn: msg.turn === 'b' ? 'b' : 'w'
      });
      break;
    case 'cfg':
      if (msg.cfg && typeof msg.cfg === 'object') { room.cfg = msg.cfg; }
      send(other && other.ws, { t: 'cfg', cfg: room.cfg });
      break;
    case 'ping':
      send(ws, { t: 'pong' });
      break;
  }
}

function disconnect(ws, state) {
  if (!state.room || !state.color) return;
  const room = rooms.get(state.room);
  if (!room) return;
  const s = room.slots[state.color];
  if (!s || s.ws !== ws) return;
  s.alive = false;
  s.ws = null;
  if (s.id) {
    s.kickTimer = setTimeout(() => {
      const r = rooms.get(state.room);
      if (r && r.slots[state.color] && r.slots[state.color].id === s.id && !r.slots[state.color].alive) {
        r.slots[state.color] = null;
        if (!r.slots.w && !r.slots.b) rooms.delete(state.room);
      }
    }, ROOM_TTL);
  }
  broadcastState(room);
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); return res.end(); }

  if (url.pathname === '/api/info') {
    const ips = lanIPs();
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ ips, port: server.address() ? server.address().port : null }));
  }

  let file = null;
  if (url.pathname === '/' || url.pathname === '/index.html') file = path.join(DIR, 'index.html');
  if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(500); return res.end('read error'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(data);
  });
});

server.on('upgrade', (req, socket, head) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { return socket.destroy(); }
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_MAGIC).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
    'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');

  const state = {
    room: normalizeRoom(url.searchParams.get('room')),
    color: null, id: '', port: server.address() ? server.address().port : null
  };
  let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);

  socket.on('data', chunk => {
    if (process.env.WS_DEBUG) console.log('[DBG] data', chunk.length, chunk.slice(0, 4).toString('hex'));
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0], b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
      if (len > 4 * 1024 * 1024) { socket.destroy(); return; }
      if (buf.length < off + len + (masked ? 4 : 0)) return;
      let payloadOff = off;
      let payload;
      if (masked) {
        const mask = buf.slice(off, off + 4);
        payloadOff = off + 4;
        payload = Buffer.from(buf.slice(payloadOff, payloadOff + len));
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      } else {
        payload = buf.slice(payloadOff, payloadOff + len);
      }
      buf = buf.slice(payloadOff + len);

      if (opcode === 0x8) { rawFrame(socket, 0x8, Buffer.alloc(0)); socket.end(); return; }
      if (opcode === 0x9) { rawFrame(socket, 0xA, payload); continue; }
      if (opcode === 0xA) continue;
      if (opcode !== 0x1) continue;
      let msg;
      try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { if (process.env.WS_DEBUG) console.log('[DBG] bad json', payload.toString('utf8')); continue; }
      if (process.env.WS_DEBUG) console.log('[DBG] msg', msg.t, 'opcode', opcode, 'len', len);
      handleMsg(socket, state, msg);
    }
  });
  socket.on('close', () => disconnect(socket, state));
  socket.on('error', () => disconnect(socket, state));
});

function listen(port, attempt) {
  server.once('error', err => {
    if (err.code === 'EADDRINUSE' && attempt < 12) {
      console.log('端口 ' + port + ' 被占用，尝试 ' + (port + 1));
      setTimeout(() => listen(port + 1, attempt + 1), 60);
    } else {
      console.error('启动失败：' + err.message);
      process.exit(1);
    }
  });
  server.listen(port, '0.0.0.0', () => {
    const actual = server.address().port;
    const ips = lanIPs();
    console.log('');
    console.log('  国际象棋局域网服务器已启动');
    console.log('  本机打开：http://localhost:' + actual + '/');
    ips.forEach(ip => console.log('  同一 WiFi 下其他设备：http://' + ip + ':' + actual + '/'));
    console.log('  房间号：进入页面后自行设置，两人输入同一个房间号即可对战');
    console.log('  关闭窗口即可停止服务');
    console.log('');
    if (!process.env.NO_BROWSER) {
      exec('start "" "http://localhost:' + actual + '/"');
    }
  });
}

// 每 10 分钟清理彻底空置的房间
setInterval(() => {
  const now = Date.now();
  for (const [name, r] of rooms) {
    if (!r.slots.w && !r.slots.b && now - r.createdAt > ROOM_TTL) rooms.delete(name);
  }
}, 10 * 60 * 1000).unref();

listen(parseInt(process.env.PORT || '8080', 10), 0);
