const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const multer = require('multer');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const DATA_FILE = path.join(__dirname, 'data', 'db.json');
const PORT = process.env.PORT || 3000;

const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, path.join(__dirname, 'uploads')),
  filename: (_, file, cb) => cb(null, `${Date.now()}-${file.originalname.replace(/\s+/g, '-')}`)
});
const upload = multer({ storage });

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: 'ts-web-secret',
  resave: false,
  saveUninitialized: false
}));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use(express.static(path.join(__dirname, 'public')));

const defaultDB = {
  users: [],
  messages: [],
  privateMessages: [],
  follows: {},
  shorts: [],
  streams: []
};

function readDB() {
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(defaultDB, null, 2));
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
}

function writeDB(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function auth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

function adminOnly(req, res, next) {
  if (req.session.user?.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  next();
}

app.post('/api/register', async (req, res) => {
  const { username, password, role = 'normal' } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Missing fields' });

  const db = readDB();
  if (db.users.some((u) => u.username === username)) {
    return res.status(409).json({ error: 'Username already exists' });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = {
    id: Date.now().toString(),
    username,
    passwordHash,
    role: ['normal', 'member', 'admin'].includes(role) ? role : 'normal',
    avatar: '',
    bio: '',
    colorTheme: '#6d5dfc'
  };
  db.users.push(user);
  writeDB(db);

  req.session.user = { id: user.id, username: user.username, role: user.role, avatar: user.avatar, colorTheme: user.colorTheme };
  res.json({ user: req.session.user });
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body;
  const db = readDB();
  const user = db.users.find((u) => u.username === username);
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

  req.session.user = { id: user.id, username: user.username, role: user.role, avatar: user.avatar, colorTheme: user.colorTheme };
  res.json({ user: req.session.user });
});

app.post('/api/logout', auth, (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/me', (req, res) => {
  res.json({ user: req.session.user || null });
});

app.post('/api/profile', auth, upload.single('avatar'), (req, res) => {
  const db = readDB();
  const user = db.users.find((u) => u.id === req.session.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  user.bio = req.body.bio || user.bio;
  if (req.file) {
    user.avatar = `/uploads/${req.file.filename}`;
  }

  req.session.user.avatar = user.avatar;
  writeDB(db);
  res.json({ profile: { username: user.username, avatar: user.avatar, bio: user.bio, role: user.role } });
});

app.get('/api/users', auth, (req, res) => {
  const db = readDB();
  const users = db.users.map((u) => ({ id: u.id, username: u.username, role: u.role, avatar: u.avatar, bio: u.bio }));
  res.json({ users });
});

app.post('/api/follow/:userId', auth, (req, res) => {
  const db = readDB();
  const me = req.session.user.id;
  const targetId = req.params.userId;
  db.follows[me] = db.follows[me] || [];
  if (!db.follows[me].includes(targetId) && me !== targetId) db.follows[me].push(targetId);
  writeDB(db);
  res.json({ follows: db.follows[me] });
});

app.post('/api/shorts', auth, upload.single('video'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Video required' });
  const db = readDB();
  const short = {
    id: Date.now().toString(),
    userId: req.session.user.id,
    username: req.session.user.username,
    video: `/uploads/${req.file.filename}`,
    caption: req.body.caption || '',
    likes: [],
    comments: [],
    createdAt: new Date().toISOString()
  };
  db.shorts.unshift(short);
  writeDB(db);
  res.json({ short });
});

app.get('/api/shorts', auth, (req, res) => {
  const db = readDB();
  res.json({ shorts: db.shorts });
});

app.post('/api/shorts/:id/like', auth, (req, res) => {
  const db = readDB();
  const short = db.shorts.find((s) => s.id === req.params.id);
  if (!short) return res.status(404).json({ error: 'Short not found' });

  const me = req.session.user.id;
  if (short.likes.includes(me)) short.likes = short.likes.filter((x) => x !== me);
  else short.likes.push(me);
  writeDB(db);
  res.json({ likes: short.likes.length });
});

app.post('/api/shorts/:id/comment', auth, (req, res) => {
  const db = readDB();
  const short = db.shorts.find((s) => s.id === req.params.id);
  if (!short) return res.status(404).json({ error: 'Short not found' });
  short.comments.push({ username: req.session.user.username, text: req.body.text || '' });
  writeDB(db);
  res.json({ comments: short.comments });
});

app.post('/api/upload', auth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  res.json({ url: `/uploads/${req.file.filename}`, original: req.file.originalname });
});

app.post('/api/admin/theme', auth, adminOnly, (req, res) => {
  const { color } = req.body;
  const db = readDB();
  const me = db.users.find((u) => u.id === req.session.user.id);
  me.colorTheme = color || '#6d5dfc';
  req.session.user.colorTheme = me.colorTheme;
  writeDB(db);
  res.json({ color: me.colorTheme });
});

app.get('/api/streams', auth, (req, res) => {
  const db = readDB();
  res.json({ streams: db.streams });
});

app.post('/api/streams', auth, (req, res) => {
  const db = readDB();
  const stream = {
    id: Date.now().toString(),
    title: req.body.title || 'Untitled Stream',
    host: req.session.user.username,
    liveChat: []
  };
  db.streams.unshift(stream);
  writeDB(db);
  res.json({ stream });
});

const onlineUsers = new Map();

io.on('connection', (socket) => {
  socket.on('join', ({ username }) => {
    onlineUsers.set(username, socket.id);
    io.emit('online', Array.from(onlineUsers.keys()));
  });

  socket.on('chat:message', ({ username, text, fileUrl }) => {
    io.emit('chat:message', { username, text, fileUrl, time: Date.now() });
  });

  socket.on('chat:voice', ({ username, audioBase64 }) => {
    io.emit('chat:voice', { username, audioBase64, time: Date.now() });
  });

  socket.on('private:message', ({ from, to, text }) => {
    const toSocketId = onlineUsers.get(to);
    if (toSocketId) io.to(toSocketId).emit('private:message', { from, text, time: Date.now() });
    socket.emit('private:message', { from: `(to ${to})`, text, time: Date.now() });
  });

  socket.on('webrtc:signal', ({ to, from, data }) => {
    const targetSocket = onlineUsers.get(to);
    if (targetSocket) io.to(targetSocket).emit('webrtc:signal', { from, data });
  });

  socket.on('stream:chat', ({ streamId, username, text }) => {
    io.emit(`stream:chat:${streamId}`, { username, text, time: Date.now() });
  });

  socket.on('disconnect', () => {
    for (const [username, id] of onlineUsers.entries()) {
      if (id === socket.id) onlineUsers.delete(username);
    }
    io.emit('online', Array.from(onlineUsers.keys()));
  });
});

server.listen(PORT, () => {
  console.log(`TS Web running on http://localhost:${PORT}`);
});
