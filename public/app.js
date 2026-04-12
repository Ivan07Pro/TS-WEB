const socket = io();
let me = null;
let mediaRecorder = null;
let voiceChunks = [];
let pc = null;

const $ = (id) => document.getElementById(id);

async function api(path, method = 'GET', body, isForm = false) {
  const res = await fetch(path, {
    method,
    headers: isForm ? {} : { 'Content-Type': 'application/json' },
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined
  });
  return res.json();
}

function show(view) {
  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  $(view).classList.add('active');
  $('viewTitle').textContent = view[0].toUpperCase() + view.slice(1);
}

document.querySelectorAll('[data-view]').forEach((b) => b.onclick = () => show(b.dataset.view));

$('themeToggle').onclick = () => document.body.classList.toggle('light');

$('registerBtn').onclick = async () => {
  const data = await api('/api/register', 'POST', {
    username: $('username').value,
    password: $('password').value,
    role: $('role').value
  });
  if (data.user) startApp(data.user);
  else alert(data.error);
};

$('loginBtn').onclick = async () => {
  const data = await api('/api/login', 'POST', {
    username: $('username').value,
    password: $('password').value
  });
  if (data.user) startApp(data.user);
  else alert(data.error);
};

$('logoutBtn').onclick = async () => {
  await api('/api/logout', 'POST');
  location.reload();
};

async function uploadFile(file) {
  const fd = new FormData();
  fd.append('file', file);
  return api('/api/upload', 'POST', fd, true);
}

$('chatForm').onsubmit = async (e) => {
  e.preventDefault();
  let fileUrl = '';
  if ($('chatFile').files[0]) {
    const up = await uploadFile($('chatFile').files[0]);
    fileUrl = up.url;
  }
  socket.emit('chat:message', { username: me.username, text: $('chatInput').value, fileUrl });
  $('chatInput').value = '';
  $('chatFile').value = '';
};

socket.on('chat:message', ({ username, text, fileUrl, time }) => {
  const div = document.createElement('div');
  div.innerHTML = `<b>${username}</b>: ${text || ''} ${fileUrl ? `<a href="${fileUrl}" target="_blank">file</a>` : ''} <small>${new Date(time).toLocaleTimeString()}</small>`;
  $('messages').prepend(div);
});

socket.on('online', (users) => $('onlineUsers').textContent = `Online: ${users.join(', ')}`);

$('pmSend').onclick = () => {
  socket.emit('private:message', { from: me.username, to: $('pmTo').value, text: $('pmText').value });
  $('pmText').value = '';
};

socket.on('private:message', ({ from, text }) => {
  const div = document.createElement('div');
  div.textContent = `${from}: ${text}`;
  $('pmBox').prepend(div);
});

$('shortForm').onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData();
  fd.append('caption', $('shortCaption').value);
  fd.append('video', $('shortVideo').files[0]);
  const r = await api('/api/shorts', 'POST', fd, true);
  if (r.short) {
    $('shortCaption').value = '';
    $('shortVideo').value = '';
    loadShorts();
  }
};

async function loadShorts() {
  const data = await api('/api/shorts');
  $('shortFeed').innerHTML = '';
  data.shorts.forEach((s) => {
    const card = document.createElement('div');
    card.className = 'short-card';
    card.innerHTML = `
      <b>${s.username}</b>
      <p>${s.caption}</p>
      <video controls src="${s.video}"></video>
      <div class="row">
        <button data-like="${s.id}">Like (${s.likes.length})</button>
        <input placeholder="Comment" data-comment-input="${s.id}" />
        <button data-comment="${s.id}">Post</button>
      </div>
      <small>${s.comments.map((c) => `${c.username}: ${c.text}`).join(' | ')}</small>
    `;
    $('shortFeed').append(card);
  });

  document.querySelectorAll('[data-like]').forEach((b) => b.onclick = async () => {
    await api(`/api/shorts/${b.dataset.like}/like`, 'POST');
    loadShorts();
  });

  document.querySelectorAll('[data-comment]').forEach((b) => b.onclick = async () => {
    const text = document.querySelector(`[data-comment-input="${b.dataset.comment}"]`).value;
    await api(`/api/shorts/${b.dataset.comment}/comment`, 'POST', { text });
    loadShorts();
  });
}

$('createStream').onclick = async () => {
  await api('/api/streams', 'POST', { title: $('streamTitle').value });
  $('streamTitle').value = '';
  loadStreams();
};

$('streamSend').onclick = () => {
  const streamId = $('streamId').value;
  socket.emit('stream:chat', { streamId, username: me.username, text: $('streamMsg').value });
  $('streamMsg').value = '';
};

async function loadStreams() {
  const data = await api('/api/streams');
  $('streamList').innerHTML = data.streams.map((s) => `<div><b>${s.title}</b> by ${s.host} (ID: ${s.id})</div>`).join('');
}

$('streamId').addEventListener('change', () => {
  socket.off(`stream:chat:${$('streamId').value}`);
  socket.on(`stream:chat:${$('streamId').value}`, ({ username, text }) => {
    const div = document.createElement('div');
    div.textContent = `${username}: ${text}`;
    $('streamChat').prepend(div);
  });
});

$('profileForm').onsubmit = async (e) => {
  e.preventDefault();
  const fd = new FormData();
  fd.append('bio', $('bio').value);
  if ($('avatar').files[0]) fd.append('avatar', $('avatar').files[0]);
  await api('/api/profile', 'POST', fd, true);
  loadUsers();
};

async function loadUsers() {
  const data = await api('/api/users');
  $('users').innerHTML = data.users.map((u) => `
    <div class="row">
      <span>${u.avatar ? `<img src="${u.avatar}" width="30" height="30" style="border-radius:50%"/>` : '🙂'} ${u.username} (${u.role})</span>
      <button onclick="followUser('${u.id}')">Follow</button>
    </div>
  `).join('');
}
window.followUser = async (id) => api(`/api/follow/${id}`, 'POST');

$('saveColor').onclick = async () => {
  const color = $('brandColor').value;
  const r = await api('/api/admin/theme', 'POST', { color });
  if (!r.error) document.documentElement.style.setProperty('--brand', color);
};

$('recVoice').onclick = async () => {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  mediaRecorder = new MediaRecorder(stream);
  voiceChunks = [];
  mediaRecorder.ondataavailable = (e) => voiceChunks.push(e.data);
  mediaRecorder.start();
};

$('stopVoice').onclick = async () => {
  if (!mediaRecorder) return;
  mediaRecorder.onstop = async () => {
    const blob = new Blob(voiceChunks, { type: 'audio/webm' });
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = '';
    bytes.forEach((b) => binary += String.fromCharCode(b));
    socket.emit('chat:voice', { username: me.username, audioBase64: btoa(binary) });
  };
  mediaRecorder.stop();
};

socket.on('chat:voice', ({ username, audioBase64 }) => {
  const audio = document.createElement('audio');
  audio.controls = true;
  audio.src = `data:audio/webm;base64,${audioBase64}`;
  const wrap = document.createElement('div');
  wrap.innerHTML = `<b>${username}</b> sent voice:`;
  wrap.append(audio);
  $('messages').prepend(wrap);
});

async function initCall() {
  const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
  $('localVideo').srcObject = stream;
  pc = new RTCPeerConnection();
  stream.getTracks().forEach((track) => pc.addTrack(track, stream));
  pc.ontrack = (e) => $('remoteVideo').srcObject = e.streams[0];
  pc.onicecandidate = ({ candidate }) => {
    if (candidate) socket.emit('webrtc:signal', { from: me.username, to: $('callTo').value, data: { candidate } });
  };
}

$('startCall').onclick = async () => {
  await initCall();
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  socket.emit('webrtc:signal', { from: me.username, to: $('callTo').value, data: { offer } });
};

socket.on('webrtc:signal', async ({ from, data }) => {
  $('callTo').value = from;
  if (!pc) await initCall();

  if (data.offer) {
    await pc.setRemoteDescription(data.offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('webrtc:signal', { from: me.username, to: from, data: { answer } });
  } else if (data.answer) {
    await pc.setRemoteDescription(data.answer);
  } else if (data.candidate) {
    await pc.addIceCandidate(data.candidate);
  }
});

async function startApp(user) {
  me = user;
  $('authView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  $('meBadge').textContent = `${me.username} (${me.role})`;

  if (me.role === 'admin') $('adminTools').classList.remove('hidden');
  if (me.colorTheme) document.documentElement.style.setProperty('--brand', me.colorTheme);

  socket.emit('join', { username: me.username });
  loadShorts();
  loadStreams();
  loadUsers();
}

(async () => {
  const data = await api('/api/me');
  if (data.user) startApp(data.user);
})();
