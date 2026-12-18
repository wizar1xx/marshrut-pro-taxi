const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, 'leaderboard.json');

const GH_TOKEN = process.env.GITHUB_TOKEN;
const GH_HOST = ['https://', 'api.', 'github', '.com'].join('');
const GH_URL = `${GH_HOST}/repos/wizar1xx/marshrut-pro-taxi/contents/leaderboard.json`;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

let cache = {};
let fileSha = null;
let lastSyncError = null;
const chatMessages = [];

async function readLeaders() {
  if (GH_TOKEN) {
    try {
      const res = await fetch(GH_URL, {
        headers: {
          'Authorization': `Bearer ${GH_TOKEN}`,
          'Accept': 'application/vnd.github.v3+json',
          'User-Agent': 'marshrut-pro-server'
        }
      });
      if (res.ok) {
        const json = await res.json();
        fileSha = json.sha;
        const decoded = Buffer.from(json.content, 'base64').toString('utf8');
        cache = JSON.parse(decoded || '{}');
        lastSyncError = null;
        return cache;
      } else if (res.status !== 404) {
        lastSyncError = `Read HTTP ${res.status}`;
      }
    } catch (e) {
      lastSyncError = e.message;
    }
    return cache;
  }
  try {
    if (fs.existsSync(DB_FILE)) return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch (e) {}
  return cache;
}

async function writeLeaders(data) {
  cache = data;
  if (GH_TOKEN) {
    try {
      if (!fileSha) await readLeaders();
      const contentB64 = Buffer.from(JSON.stringify(data, null, 2), 'utf8').toString('base64');
      const body = { message: 'Update leaderboard', content: contentB64 };
      if (fileSha) body.sha = fileSha;

      const res = await fetch(GH_URL, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${GH_TOKEN}`,
          'Accept': 'application/vnd.github.v3+json',
          'Content-Type': 'application/json',
          'User-Agent': 'marshrut-pro-server'
        },
        body: JSON.stringify(body)
      });
      if (res.ok) {
        const json = await res.json();
        if (json.content && json.content.sha) fileSha = json.content.sha;
        lastSyncError = null;
      } else {
        lastSyncError = `Write HTTP ${res.status}`;
      }
    } catch (e) {
      lastSyncError = e.message;
    }
    return;
  }
  try { fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8'); } catch (e) {}
}

// === ПОЛНОЦЕННЫЙ WEBSOCKET МУЛЬТИПЛЕЕР ===
const players = new Map();

function broadcastWorldState() {
  const list = Array.from(players.values());
  const payload = JSON.stringify({ type: 'state', players: list });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

wss.on('connection', (ws) => {
  let clientId = null;

  // Отправляем историю чата при подключении
  ws.send(JSON.stringify({ type: 'chat_history', messages: chatMessages.slice(-25) }));

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'pos' && msg.deviceId) {
        clientId = String(msg.deviceId);
        players.set(clientId, {
          deviceId: clientId,
          name: String(msg.name || 'Водитель').slice(0, 18),
          x: Number(msg.x) || 900,
          y: Number(msg.y) || 900,
          angle: Number(msg.angle) || 0,
          carId: msg.carId || 'econom',
          league: msg.league || 'Бронза',
          city: msg.city || 'taganrog',
          updatedAt: Date.now()
        });
      } else if (msg.type === 'chat' && msg.text) {
        const item = {
          id: Date.now() + '_' + Math.floor(Math.random() * 999),
          name: String(msg.name || 'Водитель').trim().slice(0, 18),
          text: String(msg.text).trim().slice(0, 80),
          time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
        };
        chatMessages.push(item);
        if (chatMessages.length > 50) chatMessages.shift();
        const chatPacket = JSON.stringify({ type: 'chat_new', message: item, messages: chatMessages.slice(-25) });
        for (const client of wss.clients) {
          if (client.readyState === WebSocket.OPEN) client.send(chatPacket);
        }
      }
    } catch (e) {}
  });

  ws.on('close', () => {
    if (clientId) {
      players.delete(clientId);
      broadcastWorldState();
    }
  });
});

// Рассылка координат всех машин 15 раз в секунду
setInterval(() => {
  const now = Date.now();
  for (const [id, p] of players.entries()) {
    if (now - p.updatedAt > 30000) players.delete(id);
  }
  if (wss.clients.size > 0) broadcastWorldState();
}, 65);

// === REST API ДЛЯ ЛИДЕРОВ И ПРОВЕРКИ НИКОВ ===
app.get('/api/status', async (req, res) => {
  await readLeaders();
  res.json({
    tokenConfigured: Boolean(GH_TOKEN),
    leadersCount: Object.keys(cache).length,
    wsOnlineCount: players.size,
    lastSyncError
  });
});

app.get('/api/leaders', async (req, res) => {
  const data = await readLeaders();
  const list = Object.values(data)
    .filter(p => p && p.name)
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, 30);
  res.json(list);
});

app.post('/api/check-name', async (req, res) => {
  const { deviceId, name } = req.body || {};
  if (!name || !String(name).trim()) return res.json({ available: false });
  const target = String(name).trim().toLowerCase();
  const data = await readLeaders();
  const taken = Object.values(data).some(
    p => p && p.deviceId !== deviceId && String(p.name || '').trim().toLowerCase() === target
  );
  res.json({ available: !taken });
});

app.post('/api/leaders', async (req, res) => {
  const { deviceId, name, money, rating, orders, fleetCount, score } = req.body || {};
  if (!deviceId || !name) return res.status(400).json({ ok: false });

  const cleanName = String(name).trim().slice(0, 18);
  const data = await readLeaders();

  const nameTaken = Object.values(data).some(
    p => p && p.deviceId !== deviceId && String(p.name || '').trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (nameTaken) return res.status(409).json({ ok: false, error: 'Ник уже занят' });

  data[deviceId] = {
    deviceId: String(deviceId).slice(0, 40),
    name: cleanName,
    money: Number(money) || 0,
    rating: Number(rating) || 5.0,
    orders: Number(orders) || 0,
    fleetCount: Number(fleetCount) || 0,
    score: Number(score) || 0,
    updatedAt: Date.now()
  };
  await writeLeaders(data);
  res.json({ ok: true });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`WebSocket + HTTP сервер запущен на порту ${PORT}`);
});
