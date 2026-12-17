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

// Получить общий топ всех игроков
app.get('/api/leaders', (req, res) => {
  const data = readLeaders();
  const list = Object.values(data).sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 30);
  res.json(list);
});

// Сохранить/обновить прогресс игрока в облаке
app.post('/api/leaders', (req, res) => {
  const { id, name, money, rating, orders, fleetCount, score } = req.body || {};
  if (!id || !name) return res.status(400).json({ ok: false });
  const data = readLeaders();
  data[id] = {
    id: String(id).slice(0, 32),
    name: String(name).slice(0, 18),
    money: Number(money) || 0,
    rating: Number(rating) || 5.0,
    orders: Number(orders) || 0,
    fleetCount: Number(fleetCount) || 0,
    score: Number(score) || 0,
    updatedAt: Date.now()
  };
  try { fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2), 'utf8'); } catch (e) {}
  res.json({ ok: true });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Сервер запущен на порту ${PORT}`);
});
