const express = require('express');
const fs = require('fs');
const path = require('path');
const app = express();
const PORT = process.env.PORT || 3000;
const DB_FILE = path.join(__dirname, 'leaderboard.json');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function readLeaders() {
  try {
    if (fs.existsSync(DB_FILE)) return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch (e) {}
  return {};
}

function writeLeaders(data) {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8'); } catch (e) {}
}

// Получить общий топ лучших профилей каждого игрока
app.get('/api/leaders', (req, res) => {
  const data = readLeaders();
  const list = Object.values(data).sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 30);
  res.json(list);
});

// Проверка, не занят ли ник другим игроком
app.post('/api/check-name', (req, res) => {
  const { deviceId, name } = req.body || {};
  if (!name || !String(name).trim()) return res.json({ available: false });
  const target = String(name).trim().toLowerCase();
  const data = readLeaders();
  const taken = Object.values(data).some(p => p.deviceId !== deviceId && String(p.name || '').trim().toLowerCase() === target);
  res.json({ available: !taken });
});

// Сохранить лучший профиль игрока (по deviceId) с защитой от дублей ников
app.post('/api/leaders', (req, res) => {
  const { deviceId, name, money, rating, orders, fleetCount, score } = req.body || {};
  if (!deviceId || !name) return res.status(400).json({ ok: false });

  const cleanName = String(name).trim().slice(0, 18);
  const data = readLeaders();

  const nameTaken = Object.values(data).some(
    p => p.deviceId !== deviceId && String(p.name || '').trim().toLowerCase() === cleanName.toLowerCase()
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
  writeLeaders(data);
  res.json({ ok: true });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Сервер запущен на порту ${PORT}`);
});

