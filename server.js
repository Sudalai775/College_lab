const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = 3000;

// Create uploads folder
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

// Multer setup (10 MB limit, safe file types)
const storage = multer.diskStorage({
  destination: uploadDir,
  filename: (req, file, cb) => cb(null, Date.now() + '-' + file.originalname)
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/', 'application/pdf', 'text/', 'application/zip', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    if (allowed.some(t => file.mimetype.startsWith(t))) cb(null, true);
    else cb(new Error('Invalid file type'));
  }
});

app.use(express.static(__dirname));
app.use('/uploads', express.static(uploadDir));

// Upload route
app.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({error: 'No file'});
  res.json({
    originalname: req.file.originalname,
    filePath: '/uploads/' + req.file.filename,
    fileSize: req.file.size,
    timestamp: Date.now()
  });
});

// Message persistence
const messagesFile = path.join(__dirname, 'messages.json');
let messages = [];
if (fs.existsSync(messagesFile)) {
  try { messages = JSON.parse(fs.readFileSync(messagesFile, 'utf8')); }
  catch(e) { messages = []; }
}

const MAX_MESSAGES = 300;
const MAX_FILE_AGE = 7 * 24 * 60 * 60 * 1000; // 7 days

function saveMessages() {
  fs.writeFileSync(messagesFile, JSON.stringify(messages.slice(-MAX_MESSAGES), null, 2));
}

// Auto-clean old files
function cleanOldFiles() {
  fs.readdir(uploadDir, (err, files) => {
    if (err) return;
    files.forEach(f => {
      const p = path.join(uploadDir, f);
      fs.stat(p, (err, s) => {
        if (s && Date.now() - s.mtimeMs > MAX_FILE_AGE)
          fs.unlink(p, () => console.log('Deleted old:', f));
      });
    });
  });
}
cleanOldFiles();
setInterval(cleanOldFiles, 3600000);

// Rate limiting
const recent = new Map();

io.on('connection', socket => {
  socket.emit('messageHistory', messages);

  socket.on('userJoin', name => {
    if ([...io.sockets.sockets.values()].some(s => s.username === name)) {
      socket.emit('usernameTaken');
      return;
    }
    socket.username = name;
    const msg = {type:'system', content:`${name} joined`, timestamp:Date.now()};
    messages.push(msg); saveMessages();
    io.emit('newMessage', msg);
    io.emit('userList', [...new Set(Array.from(io.sockets.sockets.values())
      .map(s => s.username).filter(Boolean))]);
  });

  socket.on('sendMessage', text => {
    const now = Date.now();
    const sent = recent.get(socket.id) || [];
    if (sent.filter(t => now - t < 5000).length >= 10) return;
    sent.push(now); recent.set(socket.id, sent);

    const msg = {type:'message', username:socket.username||'Guest', content:text, timestamp:now};
    messages.push(msg); saveMessages();
    io.emit('newMessage', msg);
  });

  socket.on('fileShared', data => {
    const msg = {type:'file', username:socket.username||'Guest', content:data.originalname,
      filePath:data.filePath, fileSize:data.fileSize, timestamp:data.timestamp};
    messages.push(msg); saveMessages();
    io.emit('newMessage', msg);
  });

  socket.on('disconnect', () => {
    if (socket.username) {
      const msg = {type:'system', content:`${socket.username} left`, timestamp:Date.now()};
      messages.push(msg); saveMessages();
      io.emit('newMessage', msg);
      io.emit('userList', [...new Set(Array.from(io.sockets.sockets.values())
        .map(s => s.username).filter(Boolean))]);
    }
  });
});

server.listen(PORT, () => console.log(`College Lab Chat → http://localhost:${PORT}`));