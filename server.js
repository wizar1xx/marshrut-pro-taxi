const express = require('express');
const fs = require('fs');
const path = require('path');
const app = express();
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
const activeDrivers = {};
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

app.get('/api/status', async (req, res) => {
  await readLeaders();
  res.json({
    tokenConfigured: Boolean(GH_TOKEN),
    playersCount: Object.keys(cache).length,
    onlineCount: Object.keys(activeDrivers).length,
    chatCount: chatMessages.length,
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

// Живой мультиплеер (координаты игроков)
app.post('/api/online', (req, res) => {
  const { deviceId, name, x, y, angle, carId, league } = req.body || {};
  const now = Date.now();
  if (deviceId && name) {
    activeDrivers[deviceId] = {
      deviceId: String(deviceId),
      name: String(name).slice(0, 18),
      x: Number(x) || 900,
      y: Number(y) || 900,
      angle: Number(angle) || 0,
      carId: carId || 'econom',
      league: league || 'Бронза',
      updatedAt: now
    };
  }
  for (const id of Object.keys(activeDrivers)) {
    if (now - activeDrivers[id].updatedAt > 25000) delete activeDrivers[id];
  }
  const all = Object.values(activeDrivers);
  const others = all.filter(d => d.deviceId !== String(deviceId));
  res.json({ drivers: others, onlineCount: all.length });
});

// Онлайн-рация (чат)
app.get('/api/chat', (req, res) => {
  res.json(chatMessages.slice(-25));
});

app.post('/api/chat', (req, res) => {
  const { name, text } = req.body || {};
  if (!name || !text || !String(text).trim()) return res.status(400).json({ ok: false });
  chatMessages.push({
    id: Date.now() + '_' + Math.floor(Math.random() * 999),
    name: String(name).trim().slice(0, 18),
    text: String(text).trim().slice(0, 80),
    time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
  });
  if (chatMessages.length > 50) chatMessages.shift();
  res.json({ ok: true, messages: chatMessages.slice(-25) });
});

// Fallback строго в самом конце!
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Сервер запущен на порту ${PORT}`);
});
