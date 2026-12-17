/* Coop Connect - browser client */
(() => {
  const $ = (sel) => document.querySelector(sel);
  const socket = io({ autoConnect: false });

  const state = {
    me: null,
    users: new Map(),
    chats: new Map(),
    current: null, // chat summary of the open chat
    messages: [], // messages of the open chat
    typing: new Map(), // chatId -> Map(userId -> timeout)
    replyTo: null,
    filter: 'all', // chat list filter: all | unread | groups
    unreadTitle: 0,
  };

  const EMOJIS = ('😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😋 😛 😜 🤪 😎 🤩 🥳 😏 😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🤭 🤫 🤥 😶 😐 😑 😬 🙄 😯 😦 😧 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕 🤑 🤠 😈 👿 👻 💀 👽 🤖 💩 😺 😸 😹 😻 ' +
    '👋 🤚 ✋ 🖖 👌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💪 ' +
    '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💯 💢 💥 💫 💦 💨 🔥 ⭐ 🌟 ✨ ⚡ ' +
    '🎉 🎊 🎈 🎁 🏆 🥇 ⚽ 🏏 🎵 🎶 📷 📱 💻 📞 📎 📌 📝 📅 ✅ ❌ ❓ ❗ 🌹 🌸 🌻 🍀 🍕 🍔 🍟 🍰 🎂 ☕ 🍵 🚗 ✈️ 🏠 🏦 💰 💵 🇮🇳').split(' ');

  // ---------- Small helpers ----------

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  function initials(name) {
    return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0].toUpperCase()).join('');
  }

  function avatar(name, color, cls = '', showOnline = false) {
    const a = el('div', { class: 'avatar ' + cls }, initials(name));
    a.style.background = color || '#bbb';
    if (showOnline) a.append(el('span', { class: 'dot' }));
    return a;
  }

  function fmtTime(ts) {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function fmtDay(ts) {
    const d = new Date(ts);
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
    if (Date.now() - ts < 6 * 86400000) return d.toLocaleDateString([], { weekday: 'long' });
    return d.toLocaleDateString();
  }

  function fmtListTime(ts) {
    const day = fmtDay(ts);
    return day === 'Today' ? fmtTime(ts) : day;
  }

  function fmtDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }

  function callLabel(m) {
    const kind = m.call.kind === 'video' ? 'video call' : 'voice call';
    const mine = state.me && m.from === state.me.id;
    if (m.call.status === 'completed') return (mine ? 'Outgoing ' : 'Incoming ') + kind;
    if (m.call.status === 'declined') return mine ? `${kind[0].toUpperCase() + kind.slice(1)} · declined` : `Declined ${kind}`;
    return mine ? `${kind[0].toUpperCase() + kind.slice(1)} · no answer` : `Missed ${kind}`;
  }

  function fmtSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 ** 3) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
    return (bytes / 1024 ** 3).toFixed(2) + ' GB';
  }

  function lastSeen(u) {
    if (u.bot) return 'AI assistant · replies any time';
    if (u.online) return 'online';
    if (!u.lastSeen) return '';
    const day = fmtDay(u.lastSeen);
    return `last seen ${day === 'Today' ? 'today' : day.toLowerCase()} at ${fmtTime(u.lastSeen)}`;
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.add('hidden'), 3000);
  }

  function linkify(text) {
    const parts = [];
    const re = /\bhttps?:\/\/[^\s<]+/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      parts.push(text.slice(last, m.index));
      parts.push(el('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0]));
      last = m.index + m[0].length;
    }
    parts.push(text.slice(last));
    return parts;
  }

  function userName(id) {
    if (state.me && id === state.me.id) return 'You';
    return (state.users.get(id) || {}).name || 'Unknown';
  }

  function chatTitle(chat) {
    if (chat.type === 'group') return chat.name;
    const u = state.users.get(chat.peer);
    return u ? (u.id === state.me.id ? u.name + ' (You)' : u.name) : 'Unknown';
  }

  function chatAvatar(chat, cls) {
    if (chat.type === 'group') return avatar(chat.name, chat.color, cls);
    const u = state.users.get(chat.peer) || {};
    return avatar(u.name, u.color, cls, u.online && u.id !== state.me.id);
  }

  const TICK_SINGLE = '<svg viewBox="0 0 12 11"><path d="M11.1 1.1 10.4.5a.4.4 0 0 0-.6.1L4.6 7.2 2.2 4.9a.4.4 0 0 0-.6 0l-.6.6a.4.4 0 0 0 0 .6l3.3 3.2a.4.4 0 0 0 .6 0l6.2-7.6a.4.4 0 0 0 0-.6z"/></svg>';
  const TICK_DOUBLE = '<svg viewBox="0 0 16 11"><path d="M11.1 1.1 10.4.5a.4.4 0 0 0-.6.1L4.6 7.2 2.2 4.9a.4.4 0 0 0-.6 0l-.6.6a.4.4 0 0 0 0 .6l3.3 3.2a.4.4 0 0 0 .6 0l6.2-7.6a.4.4 0 0 0 0-.6zm4 0-.7-.6a.4.4 0 0 0-.6.1L8.6 7.2l-.8-.8-.9 1.1 1.4 1.4a.4.4 0 0 0 .6 0l6.2-7.6a.4.4 0 0 0 0-.6z"/></svg>';

  function tick(status) {
    const t = el('span', { class: 'tick ' + (status === 'read' ? 'read' : '') });
    t.innerHTML = status === 'sent' ? TICK_SINGLE : TICK_DOUBLE;
    t.title = status;
    return t;
  }

  function previewText(m) {
    if (!m) return '';
    if (m.deleted) return '🚫 This message was deleted';
    if (m.call) return callLabel(m);
    if (m.websnap && m.file) return `📸 WebSnap${m.text ? ': ' + m.text : ''}`;
    if (m.location) return m.location.live ? '📡 Live location' : '📍 Location';
    if (m.file) {
      const icon = m.file.mime.startsWith('image/') ? '📷' : m.file.mime.startsWith('video/') ? '🎥' : m.file.mime.startsWith('audio/') ? '🎵' : '📄';
      return `${icon} ${m.text || m.file.name}`;
    }
    return m.text;
  }

  // ---------- Notifications ----------

  let audioCtx;
  function beep() {
    try {
      audioCtx = audioCtx || new AudioContext();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.08, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.25);
      o.connect(g).connect(audioCtx.destination);
      o.start();
      o.stop(audioCtx.currentTime + 0.25);
    } catch { /* sound is optional */ }
  }

  function notify(chatId, m) {
    beep();
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const chat = state.chats.get(chatId);
    const title = chat ? chatTitle(chat) : 'New message';
    const body = (chat && chat.type === 'group' ? userName(m.from) + ': ' : '') + previewText(m);
    const n = new Notification(title, { body, tag: chatId, icon: 'img/icon-192.png' });
    n.onclick = () => { window.focus(); openChat({ chatId }); n.close(); };
  }

  function updateTitle() {
    let total = 0;
    for (const c of state.chats.values()) total += c.unread;
    document.title = total ? `(${total}) Coop Connect` : 'Coop Connect';
  }

  // ---------- Auth ----------

  async function api(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body || {}),
    });
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) throw new Error(data.error || 'Something went wrong, please try again');
    return data;
  }

  function showAuthForm(which) {
    const login = which === 'login';
    $('#tab-login').classList.toggle('active', login);
    $('#tab-register').classList.toggle('active', !login);
    $('#login-form').classList.toggle('hidden', !login);
    $('#register-form').classList.toggle('hidden', login);
    for (const err of document.querySelectorAll('[data-error]')) err.textContent = '';
    $('#login-title').textContent = login ? 'Welcome back' : 'Create your account';
    $('#login-subtitle').textContent = login ? 'Sign in to continue to Coop Connect.' : 'It only takes a minute. Use your real name so colleagues recognise you.';
    (login ? $('#login-username') : $('#reg-name')).focus();
  }
  $('#tab-login').addEventListener('click', () => showAuthForm('login'));
  $('#tab-register').addEventListener('click', () => showAuthForm('register'));
  for (const a of document.querySelectorAll('[data-switch]')) {
    a.addEventListener('click', (e) => { e.preventDefault(); showAuthForm(a.dataset.switch); });
  }

  function showLogin() {
    state.me = null;
    $('#app').classList.add('hidden');
    $('#login').classList.remove('hidden');
    $('#login-username').focus();
  }

  function startApp(data) {
    state.me = data.me;
    state.users = new Map(data.users.map((u) => [u.id, u]));
    state.chats = new Map(data.chats.map((c) => [c.id, c]));
    state.iceServers = data.iceServers || [];
    state.myReport = data.myReport || { items: [], visibleTo: [] };
    state.reportOptions = data.reportOptions || [];
    state.maxReports = data.maxReports || 3;
    state.reports = new Map(Object.entries(data.reports || {}));
    for (const l of data.myLiveLocations || []) startLiveWatch(l.chatId, l.messageId, l.expiresAt);
    $('#login').classList.add('hidden');
    const myAv = $('#my-avatar');
    myAv.textContent = initials(state.me.name);
    myAv.style.background = state.me.color;
    myAv.title = `${state.me.name} (@${state.me.username}) — profile`;
    renderChatList();
    if (state.current) openChat({ chatId: state.current.id });
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    // Reveal the app, unless the device's app lock is on (then show the lock screen).
    updateLockButton();
    if (lockEnabled()) showLock();
    else $('#app').classList.remove('hidden');
  }

  async function submitAuth(form, path, body) {
    const btn = form.querySelector('button[type=submit]');
    const err = form.querySelector('[data-error]');
    err.textContent = '';
    btn.disabled = true;
    try {
      await api(path, body);
      for (const input of form.querySelectorAll('input[type=password]')) input.value = '';
      socket.connect();
    } catch (e) {
      err.textContent = e.message;
    } finally {
      btn.disabled = false;
    }
  }

  $('#login-form').addEventListener('submit', (e) => {
    e.preventDefault();
    submitAuth(e.target, '/api/login', { username: $('#login-username').value, password: $('#login-pass').value });
  });

  $('#register-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if ($('#reg-pass').value !== $('#reg-pass2').value) {
      e.target.querySelector('[data-error]').textContent = 'Passwords do not match';
      return;
    }
    submitAuth(e.target, '/api/register', {
      name: $('#reg-name').value,
      username: $('#reg-username').value,
      password: $('#reg-pass').value,
    });
  });

  $('#btn-logout').addEventListener('click', async () => {
    if (!confirm('Log out of Coop Connect on this device?')) return;
    for (const id of [...loc.watchers.keys()]) stopLiveWatch(id);
    socket.disconnect();
    await api('/api/logout').catch(() => {});
    state.current = null;
    closeChatView();
    closePanel();
    showLogin();
  });

  socket.on('bootstrap', startApp);

  socket.on('connect_error', (err) => {
    if (err.message === 'unauthorized') showLogin();
    else if (state.me) toast('Cannot reach Coop Connect — retrying…');
  });

  socket.on('disconnect', (reason) => {
    // The server ends the connection when this session is logged out elsewhere.
    if (reason === 'io server disconnect') {
      state.current = null;
      closeChatView();
      showLogin();
    } else if (reason !== 'io client disconnect') {
      toast('Connection lost — reconnecting…');
    }
  });

  // ---------- Chat list ----------

  function renderChatList() {
    const q = $('#search').value.trim().toLowerCase();
    const list = $('#chat-list');
    list.replaceChildren();
    const chats = [...state.chats.values()]
      .filter((c) => c.last || c.kept || c.type === 'group')
      .sort((a, b) => ((b.last && b.last.time) || 0) - ((a.last && a.last.time) || 0));

    const byFilter = (c) => state.filter === 'unread' ? c.unread > 0 : state.filter === 'groups' ? c.type === 'group' : true;
    const matching = chats.filter((c) => byFilter(c) && (!q || chatTitle(c).toLowerCase().includes(q)));
    // Until someone has chatted with the Bank Assistant, show it at the top so it is easy to find.
    const bot = [...state.users.values()].find((u) => u.bot);
    if (bot && !q && state.filter === 'all' && !chats.some((c) => c.type === 'dm' && c.peer === bot.id)) {
      list.append(el('div', { class: 'section-label' }, 'Ask questions or book a branch visit'));
      list.append(personItem(bot, () => openChat({ peerId: bot.id })));
    }
    for (const c of matching) list.append(chatItem(c));

    // When searching, also offer people you haven't chatted with yet.
    if (q) {
      const known = new Set(chats.filter((c) => c.type === 'dm').map((c) => c.peer));
      const people = [...state.users.values()].filter((u) => !known.has(u.id) && (u.name.toLowerCase().includes(q) || u.username.includes(q)));
      if (people.length) {
        list.append(el('div', { class: 'section-label' }, 'Contacts'));
        for (const u of people) list.append(personItem(u, () => openChat({ peerId: u.id })));
      }
    }
    if (!list.children.length) {
      const emptyText = q ? 'No chats or contacts found'
        : state.filter === 'unread' ? 'You\'re all caught up — no unread messages.'
        : state.filter === 'groups' ? 'No groups yet. Use the 👥 button above to create one.'
        : 'No chats yet. Click the 💬 button above to start one.';
      list.append(el('div', { class: 'empty-list' }, emptyText));
    }
    updateTitle();
  }

  function chatItem(c) {
    const typingUsers = state.typing.get(c.id);
    const isTyping = typingUsers && typingUsers.size;
    let preview;
    if (isTyping) {
      preview = el('span', { class: 'typing' }, c.type === 'group' ? `${userName([...typingUsers.keys()][0])} is typing…` : 'typing…');
    } else if (c.last) {
      const mine = c.last.from === state.me.id;
      preview = [
        mine && !c.last.system && !c.last.deleted ? tick(c.last.status) : null,
        el('span', {}, (c.type === 'group' && c.last.from && !mine && !c.last.system ? userName(c.last.from) + ': ' : '') + previewText(c.last)),
      ];
    }
    return el('div', {
      class: 'chat-item' + (state.current && state.current.id === c.id ? ' active' : '') + (c.unread ? ' unread' : ''),
      onclick: () => openChat({ chatId: c.id }),
    },
      chatAvatar(c, 'lg'),
      el('div', { class: 'body' },
        el('div', { class: 'row' }, el('span', { class: 'name' }, chatTitle(c)), el('span', { class: 'time' }, c.last ? fmtListTime(c.last.time) : '')),
        el('div', { class: 'row' }, el('span', { class: 'preview' }, preview), c.unread ? el('span', { class: 'badge' }, c.unread) : null),
      ),
    );
  }

  function personItem(u, onclick, extra) {
    return el('div', { class: 'pick', onclick },
      avatar(u.name, u.color, 'lg', u.online && u.id !== state.me.id),
      el('div', { class: 'body' },
        el('span', { class: 'name' }, u.id === state.me.id ? u.name + ' (You)' : u.name),
        el('span', { class: 'sub' }, '@' + u.username + (u.about ? ' · ' + u.about : '')),
      ),
      extra,
    );
  }

  $('#search').addEventListener('input', renderChatList);
  for (const chip of document.querySelectorAll('.filters .chip')) {
    chip.addEventListener('click', () => {
      state.filter = chip.dataset.filter;
      for (const c of document.querySelectorAll('.filters .chip')) c.classList.toggle('active', c === chip);
      renderChatList();
    });
  }

  // ---------- Side panel (new chat / group / profile) ----------

  function openPanel(title, content) {
    $('#panel-title').textContent = title;
    $('#panel-body').replaceChildren(...[content].flat(Infinity).filter(Boolean));
    $('#panel').classList.add('open');
    $('#app').classList.add('show-panel');
  }
  const closePanel = () => {
    $('#panel').classList.remove('open');
    $('#app').classList.remove('show-panel');
  };
  $('#panel-back').addEventListener('click', closePanel);

  function sortedUsers() {
    return [...state.users.values()].sort((a, b) => {
      if (a.id === state.me.id) return -1;
      if (b.id === state.me.id) return 1;
      if (a.bot !== b.bot) return a.bot ? -1 : 1;
      return (b.online - a.online) || a.name.localeCompare(b.name);
    });
  }

  $('#btn-new-chat').addEventListener('click', () => {
    const users = sortedUsers();
    openPanel('New chat', [
      el('div', { class: 'pick', onclick: showNewGroup },
        el('div', { class: 'avatar lg', style: 'background: var(--accent)' }, '👥'),
        el('div', { class: 'body' }, el('span', { class: 'name' }, 'New group')),
      ),
      el('div', { class: 'section-label' }, 'People on Coop Connect'),
      users.length > 1 ? users.map((u) => personItem(u, () => { closePanel(); openChat({ peerId: u.id }); }))
        : el('div', { class: 'empty-list' }, 'Nobody else has joined yet. Ask colleagues to open this app\'s address in their browser.'),
    ]);
  });

  function showNewGroup() {
    const nameInput = el('input', { placeholder: 'Group subject', maxlength: 48 });
    const checks = new Map();
    const others = sortedUsers().filter((u) => u.id !== state.me.id && !u.bot);
    const create = el('button', { class: 'btn-primary', onclick: () => {
      const members = [...checks].filter(([, cb]) => cb.checked).map(([id]) => id);
      socket.emit('group:create', { name: nameInput.value, members }, (res) => {
        if (res.error) return toast(res.error);
        closePanel();
        openChat({ chatId: res.chatId });
      });
    } }, 'Create group');
    openPanel('New group', [
      el('div', { class: 'field' }, el('label', {}, 'Group name'), nameInput),
      el('div', { class: 'section-label' }, 'Add members'),
      others.length ? others.map((u) => {
        const cb = el('input', { type: 'checkbox' });
        checks.set(u.id, cb);
        const row = personItem(u, (e) => { if (e.target !== cb) cb.checked = !cb.checked; }, cb);
        return row;
      }) : el('div', { class: 'empty-list' }, 'Nobody else has joined yet.'),
      el('div', { class: 'actions' }, create),
    ]);
    nameInput.focus();
  }
  $('#btn-new-group').addEventListener('click', showNewGroup);

  // WhatsApp-style "About" presets, tuned for co-op staff.
  const ABOUT_PRESETS = [
    '🟢 Available', '🔴 Busy', '🏦 At the branch', '🤝 In a meeting', '🚜 On field visit',
    '📞 Urgent calls only', '🍽️ At lunch', '🏖️ On leave', '😴 Sleeping',
    '🔋 Battery about to die', '💬 Can\'t talk, Coop Connect only',
  ];
  const ABOUT_EMOJIS = ['😊', '🙏', '👍', '🏦', '🌾', '🚜', '📞', '💼', '📚', '🏠', '✈️', '🎉', '❤️', '🔥', '⏳', '🤒'];

  function saveAbout(text, done) {
    text = text.trim();
    if (!text) return toast('About can\'t be empty');
    socket.emit('profile:update', { about: text }, () => {
      state.me.about = text;
      toast('About updated');
      if (done) done();
    });
  }

  function aboutEditor() {
    const box = el('div', { class: 'about-editor' });
    const render = () => {
      const input = el('input', { value: state.me.about || '', maxlength: 140, placeholder: 'Write your own…' });
      const count = el('span', { class: 'about-count' }, `${140 - input.value.length}`);
      input.addEventListener('input', () => { count.textContent = `${140 - input.value.length}`; });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveAbout(input.value, render); });
      const emojiRow = el('div', { class: 'about-emojis' }, ABOUT_EMOJIS.map((em) => el('button', {
        type: 'button',
        title: 'Add ' + em,
        onclick: () => {
          const { selectionStart: s, selectionEnd: e } = input;
          input.value = (input.value.slice(0, s) + em + input.value.slice(e)).slice(0, 140);
          input.selectionStart = input.selectionEnd = s + em.length;
          input.focus();
          count.textContent = `${140 - input.value.length}`;
        },
      }, em)));
      box.replaceChildren(
        el('div', { class: 'field' },
          el('label', {}, 'About'),
          el('div', { class: 'about-input' }, input, count),
          emojiRow,
        ),
        el('div', { class: 'actions' }, el('button', { class: 'btn-primary', onclick: () => saveAbout(input.value, render) }, 'Save About')),
        el('div', { class: 'section-label' }, 'Select About'),
        ...ABOUT_PRESETS.map((p) => el('div', {
          class: 'about-preset' + (p === state.me.about ? ' selected' : ''),
          onclick: () => saveAbout(p, render),
        }, el('span', {}, p), p === state.me.about ? el('span', { class: 'check' }, '✓') : null)),
      );
    };
    render();
    return box;
  }

  // Report status: pick up to maxReports options and choose exactly who may see them.
  function reportEditor() {
    const chosen = new Set(state.myReport.items);
    const viewers = new Set(state.myReport.visibleTo);
    const optionsBox = el('div', { class: 'report-options' });
    const count = el('span', { class: 'report-count' });
    const peopleBox = el('div', { class: 'report-people' });
    const whoSummary = el('div', { class: 'report-who muted small' });
    const search = el('input', { class: 'report-search', placeholder: 'Search people…', autocomplete: 'off' });
    const people = () => [...state.users.values()].filter((u) => u.id !== state.me.id && !u.bot).sort((a, b) => a.name.localeCompare(b.name));

    const renderOptions = () => {
      const full = chosen.size >= state.maxReports;
      count.textContent = `${chosen.size}/${state.maxReports} selected`;
      count.classList.toggle('full', full);
      optionsBox.replaceChildren(...state.reportOptions.map((opt) => {
        const on = chosen.has(opt);
        return el('button', {
          type: 'button',
          class: 'report-option' + (on ? ' selected' : ''),
          'aria-pressed': on ? 'true' : 'false',
          disabled: !on && full ? 'disabled' : null,
          title: !on && full ? `You can select at most ${state.maxReports}` : null,
          onclick: () => { if (on) chosen.delete(opt); else chosen.add(opt); renderOptions(); },
        }, el('span', { class: 'report-check' }, on ? '✓' : ''), el('span', {}, opt));
      }));
    };

    const renderPeople = () => {
      const q = search.value.trim().toLowerCase();
      const list = people().filter((u) => !q || u.name.toLowerCase().includes(q) || u.username.includes(q));
      peopleBox.replaceChildren(...(list.length ? list.map((u) => {
        const cb = el('input', { type: 'checkbox' });
        cb.checked = viewers.has(u.id);
        cb.addEventListener('change', () => { if (cb.checked) viewers.add(u.id); else viewers.delete(u.id); renderWho(); });
        return el('label', { class: 'report-person' }, cb, avatar(u.name, u.color), el('span', { class: 'rp-name' }, u.name, el('small', {}, '@' + u.username)));
      }) : [el('div', { class: 'empty-list' }, q ? 'Nobody matches your search' : 'Nobody else has joined yet.')]));
    };

    const renderWho = () => {
      const names = people().filter((u) => viewers.has(u.id)).map((u) => u.name);
      whoSummary.textContent = names.length
        ? `Visible only to: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` +${names.length - 4} more` : ''}`
        : 'Not visible to anyone yet — tick the people below.';
    };

    search.addEventListener('input', renderPeople);
    renderOptions();
    renderPeople();
    renderWho();

    const save = el('button', { class: 'btn-primary', onclick: () => {
      save.disabled = true;
      socket.emit('report:update', { items: [...chosen], visibleTo: [...viewers] }, (res) => {
        save.disabled = false;
        if (res.error) return toast(res.error);
        state.myReport = res.report;
        if (!res.report.items.length) toast('Report status cleared');
        else if (!res.report.visibleTo.length) toast('Saved — but nobody is selected to see it yet');
        else toast(`Report status saved — visible to ${res.report.visibleTo.length} ${res.report.visibleTo.length === 1 ? 'person' : 'people'} only`);
      });
    } }, 'Save report status');

    return el('div', { class: 'report-editor' },
      el('div', { class: 'field' },
        el('div', { class: 'report-head' }, el('label', {}, 'Report status'), count),
        el('div', { class: 'muted small report-hint' }, `Choose up to ${state.maxReports}. Only the people you tick below can see it.`),
        optionsBox,
      ),
      el('div', { class: 'field' },
        el('label', {}, 'Show to'),
        whoSummary,
        el('div', { class: 'report-tools' },
          search,
          el('button', { type: 'button', class: 'chip', onclick: () => { for (const u of people()) viewers.add(u.id); renderPeople(); renderWho(); } }, 'All'),
          el('button', { type: 'button', class: 'chip', onclick: () => { viewers.clear(); renderPeople(); renderWho(); } }, 'None'),
        ),
        peopleBox,
      ),
      el('div', { class: 'actions' }, save),
    );
  }

  function reportBadges(items) {
    return el('div', { class: 'report-badges' }, items.map((i) => el('span', { class: 'report-badge' }, i)));
  }

  // ---------- App lock: a neutral password screen that hides the whole app ----------
  // Device-local privacy screen. The unlock password is stored only as a PBKDF2 hash
  // in this browser (never sent anywhere). Forgotten it? Clearing the site's data in
  // the browser removes the lock (and signs this device out).

  const LOCK_KEY = 'cc-applock';
  const LOCK_ITERATIONS = 150000;
  const applock = { locked: false, fails: 0, titleBefore: null };

  function lockConfig() {
    try { return JSON.parse(localStorage.getItem(LOCK_KEY) || 'null'); } catch { return null; }
  }
  const lockEnabled = () => !!lockConfig();

  function lockSupported() {
    return !!(window.crypto && crypto.subtle && window.isSecureContext);
  }

  const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const fromHex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));

  async function hashLockPassword(password, saltHex, iterations) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: fromHex(saltHex), iterations, hash: 'SHA-256' }, key, 256);
    return toHex(bits);
  }

  async function setLockPassword(password) {
    const saltHex = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const hash = await hashLockPassword(password, saltHex, LOCK_ITERATIONS);
    localStorage.setItem(LOCK_KEY, JSON.stringify({ salt: saltHex, hash, iterations: LOCK_ITERATIONS }));
  }

  async function checkLockPassword(password) {
    const cfg = lockConfig();
    if (!cfg) return false;
    const hash = await hashLockPassword(password, cfg.salt, cfg.iterations || LOCK_ITERATIONS);
    return hash === cfg.hash;
  }

  function updateLockButton() {
    $('#btn-lock').classList.toggle('hidden', !lockEnabled() || applock.locked);
  }

  // Neutral tab title/icon while locked, so even the browser tab doesn't reveal the app.
  const LOCK_FAVICON = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path fill='%235b6670' d='M12 1a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2h-1V6a5 5 0 0 0-5-5zm3 8H9V6a3 3 0 0 1 6 0v3z'/></svg>";

  function showLock() {
    if (!state.me || !lockEnabled() || applock.locked) return;
    applock.locked = true;
    applock.fails = 0;
    // Hide everything that could reveal the app.
    $('#app').classList.add('hidden');
    $('#login').classList.add('hidden');
    closePanel();
    $('#lock-error').textContent = '';
    $('#lock-pass').value = '';
    $('#lock').classList.remove('hidden');
    $('#lock-pass').focus();
    applock.titleBefore = document.title;
    document.title = 'Secure Login';
    const fav = document.querySelector('link[rel=icon]');
    if (fav) { applock.favBefore = fav.href; fav.href = LOCK_FAVICON; }
  }

  function hideLock() {
    applock.locked = false;
    $('#lock').classList.add('hidden');
    $('#lock-pass').value = '';
    if (state.me) $('#app').classList.remove('hidden');
    if (applock.titleBefore) document.title = applock.titleBefore;
    const fav = document.querySelector('link[rel=icon]');
    if (fav && applock.favBefore) fav.href = applock.favBefore;
    updateLockButton();
  }

  $('#lock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#lock-form button');
    const err = $('#lock-error');
    const pass = $('#lock-pass').value;
    if (!pass) return;
    btn.disabled = true;
    // Slow down repeated wrong guesses on this device.
    if (applock.fails >= 5) await new Promise((r) => setTimeout(r, Math.min(applock.fails - 4, 10) * 1000));
    let good = false;
    try { good = await checkLockPassword(pass); } catch { /* treated as wrong */ }
    btn.disabled = false;
    if (good) {
      hideLock();
    } else {
      applock.fails++;
      err.textContent = 'Incorrect password';
      $('#lock-pass').value = '';
      $('#lock-pass').focus();
    }
  });

  $('#btn-lock').addEventListener('click', showLock);

  $('#lock-eye').addEventListener('click', () => {
    const inp = $('#lock-pass');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('#lock-eye').classList.toggle('on', show);
    $('#lock-eye').title = show ? 'Hide password' : 'Show password';
    inp.focus();
  });

  // Lock when switching back to the tab after a while (startApp locks on first open).
  let hiddenSince = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenSince = Date.now(); return; }
    if (lockEnabled() && !applock.locked && hiddenSince && Date.now() - hiddenSince > 60000) showLock();
  });

  // Profile section to turn the app lock on/off.
  function appLockEditor() {
    const box = el('div', { class: 'field applock-field' });
    const render = () => {
      if (!lockSupported()) {
        box.replaceChildren(
          el('label', {}, 'App lock'),
          el('div', { class: 'muted small' }, 'App lock needs the secure https:// link (or http://localhost on the server PC).'),
        );
        return;
      }
      if (lockEnabled()) {
        box.replaceChildren(
          el('label', {}, 'App lock'),
          el('div', { class: 'muted small' }, 'On. The app shows a plain password screen when you open or lock it.'),
          el('div', { class: 'applock-buttons' },
            el('button', { class: 'btn-primary', onclick: () => { closePanel(); showLock(); } }, 'Lock now'),
            el('button', { class: 'dialog-btn', onclick: async () => {
              const cur = prompt('Enter your app lock password to turn it off:');
              if (cur == null) return;
              if (!(await checkLockPassword(cur))) return toast('Incorrect password');
              localStorage.removeItem(LOCK_KEY);
              toast('App lock turned off');
              updateLockButton();
              render();
            } }, 'Turn off'),
          ),
        );
        return;
      }
      const p1 = el('input', { type: 'password', placeholder: 'New lock password (min 4)', autocomplete: 'new-password' });
      const p2 = el('input', { type: 'password', placeholder: 'Confirm lock password', autocomplete: 'new-password' });
      box.replaceChildren(
        el('label', {}, 'App lock'),
        el('div', { class: 'muted small' }, 'Hide the app behind a plain password screen that doesn\'t look like a chat. Set a lock password for this device:'),
        el('div', { class: 'pw-form' }, p1, p2),
        el('div', { class: 'applock-buttons' },
          el('button', { class: 'btn-primary', onclick: async () => {
            if (p1.value.length < 4) return toast('Lock password must be at least 4 characters');
            if (p1.value !== p2.value) return toast('Passwords do not match');
            await setLockPassword(p1.value);
            toast('App lock turned on for this device');
            updateLockButton();
            render();
          } }, 'Turn on app lock'),
        ),
      );
    };
    render();
    return box;
  }

  $('#my-avatar').addEventListener('click', () => {
    const current = el('input', { type: 'password', placeholder: 'Current password', autocomplete: 'current-password' });
    const next = el('input', { type: 'password', placeholder: 'New password (min 6 characters)', autocomplete: 'new-password' });
    const next2 = el('input', { type: 'password', placeholder: 'Confirm new password', autocomplete: 'new-password' });
    openPanel('Profile', [
      avatar(state.me.name, state.me.color, 'xl'),
      el('div', { class: 'field' }, el('label', {}, 'Your name'),
        el('div', { style: 'font-size:17px' }, state.me.name),
        el('div', { class: 'username' }, '@' + state.me.username)),
      aboutEditor(),
      reportEditor(),
      appLockEditor(),
      el('div', { class: 'field pw-form' }, el('label', {}, 'Change password'), current, next, next2),
      el('div', { class: 'actions' }, el('button', { class: 'btn-primary', onclick: async () => {
        if (next.value !== next2.value) return toast('New passwords do not match');
        try {
          await api('/api/password', { current: current.value, next: next.value });
          toast('Password changed. Other devices were logged out.');
          closePanel();
        } catch (e) {
          toast(e.message);
        }
      } }, 'Change password')),
    ]);
  });

  // Contact / group info, opened by clicking the chat header.
  function showChatInfo() {
    const c = state.current;
    if (!c) return;
    if (c.type === 'group') {
      openPanel('Group info', [
        avatar(c.name, c.color, 'xl'),
        el('div', { class: 'info-name' }, c.name),
        el('div', { class: 'info-sub' }, `Group · ${c.members.length} members`),
        el('div', { class: 'section-label' }, `${c.members.length} members`),
        c.members.map((id) => state.users.get(id)).filter(Boolean).map((u) => personItem(u, () => {
          if (u.id === state.me.id) return;
          closePanel();
          openChat({ peerId: u.id });
        })),
      ]);
      return;
    }
    const u = state.users.get(c.peer);
    if (!u) return;
    openPanel('Contact info', [
      avatar(u.name, u.color, 'xl'),
      el('div', { class: 'info-name' }, u.name),
      el('div', { class: 'info-sub' }, '@' + u.username + (u.id !== state.me.id ? ' · ' + lastSeen(u) : '')),
      el('div', { class: 'field' }, el('label', {}, 'About'), el('div', { class: 'info-about' }, u.about || '—')),
      (() => {
        const items = u.id === state.me.id ? state.myReport.items : state.reports.get(u.id) || [];
        return items.length ? el('div', { class: 'field' }, el('label', {}, 'Report status'), reportBadges(items)) : null;
      })(),
    ]);
  }
  $('.conv-header').addEventListener('click', (e) => {
    if (!e.target.closest('button')) showChatInfo();
  });

  // ---------- Conversation ----------

  function openChat({ chatId, peerId }) {
    socket.emit('chat:open', { chatId, peerId }, (res) => {
      if (res.error) return toast(res.error);
      if (!state.current || state.current.id !== res.chat.id) {
        cancelReply();
        $('#msg-input').value = loadDraft(res.chat.id);
      }
      state.current = res.chat;
      state.chats.set(res.chat.id, { ...state.chats.get(res.chat.id), ...res.chat });
      state.messages = res.messages;
      $('#welcome').classList.add('hidden');
      $('#conversation').classList.remove('hidden');
      $('#app').classList.add('in-chat');
      autoGrow();
      renderHeader();
      renderMessages();
      renderChatList();
      markRead();
      $('#msg-input').focus();
    });
  }

  function closeChatView() {
    state.current = null;
    $('#conversation').classList.add('hidden');
    $('#welcome').classList.remove('hidden');
    $('#app').classList.remove('in-chat');
  }
  $('#conv-back').addEventListener('click', () => { closeChatView(); renderChatList(); });

  function renderHeader() {
    const c = state.current;
    if (!c) return;
    $('#conv-avatar').replaceWith(Object.assign(chatAvatar(c), { id: 'conv-avatar' }));
    $('#conv-name').textContent = chatTitle(c);
    const status = $('#conv-status');
    const typingUsers = state.typing.get(c.id);
    status.classList.toggle('typing', !!(typingUsers && typingUsers.size));
    if (typingUsers && typingUsers.size) {
      status.textContent = c.type === 'group' ? `${[...typingUsers.keys()].map(userName).join(', ')} typing…` : 'typing…';
    } else if (c.type === 'group') {
      status.textContent = c.members.map(userName).join(', ');
    } else {
      const u = state.users.get(c.peer);
      status.textContent = u && u.id !== state.me.id ? lastSeen(u) : 'Message yourself';
    }
    const peer = c.type === 'dm' ? state.users.get(c.peer) : null;
    const canCall = c.type === 'dm' && c.peer !== state.me.id && !(peer && peer.bot);
    $('#btn-voice-call').classList.toggle('hidden', !canCall);
    $('#btn-video-call').classList.toggle('hidden', !canCall);
  }


  function renderMessages() {
    const box = $('#messages');
    box.replaceChildren();
    let prev = null;
    for (const m of state.messages) {
      if (!prev || fmtDay(prev.time) !== fmtDay(m.time) || new Date(prev.time).toDateString() !== new Date(m.time).toDateString()) {
        box.append(el('div', { class: 'day-sep' }, fmtDay(m.time)));
        prev = null;
      }
      box.append(messageNode(m, prev));
      prev = m;
    }
    box.scrollTop = box.scrollHeight;
  }

  function messageNode(m, prev) {
    if (m.system) return el('div', { class: 'sys-msg', 'data-id': m.id }, m.text);
    const mine = m.from === state.me.id;
    const first = !prev || prev.system || prev.from !== m.from;
    const node = el('div', { class: `msg ${mine ? 'out' : 'in'}${first ? ' first' : ''}`, 'data-id': m.id });

    if (first && !mine && state.current && state.current.type === 'group') {
      const u = state.users.get(m.from) || {};
      node.append(el('div', { class: 'sender', style: `color:${u.color || 'var(--accent)'}` }, u.name || 'Unknown'));
    }

    if (m.call && !m.deleted) {
      node.classList.add('call-msg');
      node.append(el('div', {
        class: 'call-log' + (m.call.status === 'missed' && !mine ? ' missed' : ''),
        title: 'Call back',
        onclick: () => startCall(m.call.kind),
      },
        el('span', { class: 'call-icon' }, m.call.kind === 'video' ? '🎥' : '📞'),
        el('div', {},
          el('div', { class: 'call-title' }, callLabel(m)),
          el('div', { class: 'call-sub' }, m.call.status === 'completed' ? fmtDuration(m.call.duration) : 'Tap to call back'),
        ),
      ));
    } else if (m.deleted) {
      node.append(el('span', { class: 'text deleted' }, mine ? '🚫 You deleted this message' : '🚫 This message was deleted'));
    } else {
      if (m.reply) {
        node.append(el('div', { class: 'quote', onclick: () => jumpTo(m.reply.id) },
          el('div', { class: 'q-name' }, userName(m.reply.from)),
          el('div', { class: 'q-text' }, m.reply.text || (m.reply.fileName ? (/^📍/.test(m.reply.fileName) ? '' : '📎 ') + m.reply.fileName : '')),
        ));
      }
      if (m.websnap && m.file) node.append(el('div', { class: 'websnap-tag', title: 'Photo taken live with WebSnap' }, '📸 WebSnap'));
      if (m.location) { node.classList.add('loc-msg'); node.append(locationNode(m)); }
      if (m.file) node.append(fileNode(m.file));
      if (m.text) node.append(el('span', { class: 'text' }, linkify(m.text)));
    }
    node.append(el('button', { class: 'menu-btn', title: 'Message options', onclick: (e) => showMsgMenu(e, m) }, '▼'));

    node.append(el('span', { class: 'meta' }, fmtTime(m.time), mine && !m.deleted ? tick(m.status) : null));
    node.addEventListener('dblclick', () => !m.deleted && startReply(m));
    return node;
  }

  function fileNode(f) {
    const url = f.url;
    if (f.mime.startsWith('image/')) {
      return el('img', { class: 'media', src: url, alt: f.name, loading: 'lazy', onclick: () => openViewer(f) });
    }
    if (f.mime.startsWith('video/')) {
      return el('video', { class: 'media', src: url, controls: true, preload: 'metadata' });
    }
    if (f.mime.startsWith('audio/')) {
      return el('audio', { src: url, controls: true, preload: 'metadata' });
    }
    const ext = (f.name.split('.').pop() || 'file').slice(0, 4);
    const colors = { pdf: '#e2574c', doc: '#2a5699', docx: '#2a5699', xls: '#1d6f42', xlsx: '#1d6f42', csv: '#1d6f42', ppt: '#d24726', pptx: '#d24726', zip: '#8e6c3a', rar: '#8e6c3a' };
    const badge = el('div', { class: 'ext' }, ext);
    badge.style.background = colors[ext.toLowerCase()] || '#7f8c8d';
    return el('a', { class: 'file-card', href: url + '?download=1', download: f.name, title: 'Download ' + f.name },
      badge,
      el('div', { style: 'min-width:0' }, el('div', { class: 'fname' }, f.name), el('div', { class: 'fsize' }, fmtSize(f.size) + ' · ' + ext.toUpperCase())),
      el('span', { class: 'dl' }, '⬇'),
    );
  }

  function jumpTo(id) {
    const node = $(`#messages [data-id="${CSS.escape(id)}"]`);
    if (!node) return;
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    node.classList.remove('highlight');
    void node.offsetWidth;
    node.classList.add('highlight');
  }

  // Message context menu
  let openMenu = null;
  function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
  document.addEventListener('click', (e) => { if (openMenu && !openMenu.contains(e.target)) closeMenu(); });

  function popupMenu(anchor, items) {
    closeMenu();
    openMenu = el('div', { class: 'msg-menu' }, items.filter(Boolean).map(([label, action, cls]) =>
      el('button', { class: cls, onclick: () => { closeMenu(); action(); } }, label)));
    document.body.append(openMenu);
    const r = anchor.getBoundingClientRect();
    const w = openMenu.offsetWidth;
    const h = openMenu.offsetHeight;
    openMenu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    openMenu.style.top = (r.bottom + h > window.innerHeight ? r.top - h : r.bottom) + 'px';
  }

  function showMsgMenu(e, m) {
    e.stopPropagation();
    popupMenu(e.currentTarget, [
      !m.deleted && ['Reply', () => startReply(m)],
      !m.deleted && m.text && ['Copy text', () => navigator.clipboard.writeText(m.text).then(() => toast('Copied'))],
      !m.deleted && m.file && ['Download', () => window.open(m.file.url + '?download=1')],
      ['Delete', () => confirmDeleteMessage(m), 'danger'],
    ]);
  }

  // WhatsApp-style "Delete message?" choice.
  function confirmDeleteMessage(m) {
    const mine = m.from === state.me.id && !m.deleted;
    showDialog({
      title: 'Delete message?',
      text: mine ? 'You can delete this message for everyone or just for yourself.' : 'This message will be removed from this device and your other devices only.',
      buttons: [
        mine && ['Delete for everyone', () => socket.emit('message:delete', { chatId: m.chatId, messageId: m.id }, (r) => r.error && toast(r.error)), 'primary'],
        ['Delete for me', () => socket.emit('message:hide', { chatId: m.chatId, messageIds: [m.id] }, (r) => r.error && toast(r.error)), mine ? '' : 'primary'],
        ['Cancel', () => {}],
      ],
    });
  }

  function showDialog({ title, text, buttons }) {
    $('#dialog-title').textContent = title;
    $('#dialog-text').textContent = text || '';
    $('#dialog-buttons').replaceChildren(...buttons.filter(Boolean).map(([label, action, cls]) =>
      el('button', { class: 'dialog-btn ' + (cls || ''), onclick: () => { closeDialog(); action(); } }, label)));
    $('#dialog').classList.remove('hidden');
    $('#dialog-buttons button').focus();
  }
  const closeDialog = () => $('#dialog').classList.add('hidden');
  $('#dialog').addEventListener('click', (e) => { if (e.target.id === 'dialog') closeDialog(); });

  // Chat menu (⋮): info, clear chat, delete chat / exit group.
  $('#btn-chat-menu').addEventListener('click', (e) => {
    e.stopPropagation();
    const c = state.current;
    if (!c) return;
    const name = chatTitle(c);
    const clear = (after, remove = false) => socket.emit('chat:clear', { chatId: c.id, remove }, (r) => {
      if (r.error) return toast(r.error);
      if (after) after();
    });
    popupMenu(e.currentTarget, [
      [c.type === 'group' ? 'Group info' : 'Contact info', showChatInfo],
      ['Clear chat', () => showDialog({
        title: `Clear this chat?`,
        text: `All messages in "${name}" will be removed for you only. Others still see them.`,
        buttons: [['Clear chat', () => clear(() => toast('Chat cleared')), 'primary'], ['Cancel', () => {}]],
      })],
      c.type === 'group'
        ? ['Exit group', () => showDialog({
          title: `Exit "${c.name}"?`,
          text: 'You will stop getting messages from this group, and it will be removed from your chats.',
          buttons: [['Exit group', () => clear(() => socket.emit('group:leave', { chatId: c.id }, (r) => r.error && toast(r.error))), 'primary'], ['Cancel', () => {}]],
        }), 'danger']
        : ['Delete chat', () => showDialog({
          title: `Delete chat with ${name}?`,
          text: 'Messages will be removed for you only. The chat comes back if a new message arrives.',
          buttons: [['Delete chat', () => clear(() => { closeChatView(); renderChatList(); toast('Chat deleted'); }, true), 'primary'], ['Cancel', () => {}]],
        }), 'danger'],
    ]);
  });

  // ---------- Reply ----------

  function startReply(m) {
    state.replyTo = m;
    $('#reply-name').textContent = userName(m.from);
    $('#reply-text').textContent = previewText(m);
    $('#reply-bar').classList.remove('hidden');
    $('#msg-input').focus();
  }
  function cancelReply() {
    state.replyTo = null;
    $('#reply-bar').classList.add('hidden');
  }
  $('#reply-cancel').addEventListener('click', cancelReply);

  // ---------- Composer ----------

  const input = $('#msg-input');

  function loadDraft(chatId) { return sessionStorage.getItem('draft:' + chatId) || ''; }
  function saveDraft() { if (state.current) sessionStorage.setItem('draft:' + state.current.id, input.value); }

  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 140) + 'px';
  }

  let typingTimer = null;
  let isTyping = false;
  function setTyping(on) {
    if (!state.current || isTyping === on) return;
    isTyping = on;
    socket.emit('typing', { chatId: state.current.id, typing: on });
  }

  input.addEventListener('input', () => {
    autoGrow();
    saveDraft();
    setTyping(input.value.length > 0);
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => setTyping(false), 2500);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendText();
    } else if (e.key === 'Escape') {
      cancelReply();
      $('#emoji-picker').classList.add('hidden');
    }
  });

  $('#btn-send').addEventListener('click', sendText);

  function sendText() {
    const text = input.value.trim();
    if (!text || !state.current) return;
    sendMessage({ text });
    input.value = '';
    saveDraft();
    autoGrow();
    setTyping(false);
  }

  function sendMessage({ text = '', file = null }) {
    socket.emit('message:send', {
      chatId: state.current.id,
      text,
      file,
      replyTo: state.replyTo && state.replyTo.id,
    }, (res) => res.error && toast(res.error));
    cancelReply();
  }

  // Emoji picker
  const picker = $('#emoji-picker');
  picker.append(...EMOJIS.map((em) => el('button', { type: 'button', onclick: () => {
    const { selectionStart: s, selectionEnd: e } = input;
    input.value = input.value.slice(0, s) + em + input.value.slice(e);
    input.selectionStart = input.selectionEnd = s + em.length;
    input.focus();
    saveDraft();
  } }, em)));
  $('#btn-emoji').addEventListener('click', (e) => { e.stopPropagation(); picker.classList.toggle('hidden'); });
  document.addEventListener('click', (e) => {
    if (!picker.contains(e.target) && e.target !== $('#btn-emoji')) picker.classList.add('hidden');
  });

  // ---------- File sharing ----------

  $('#file-input').addEventListener('change', (e) => {
    uploadFiles([...e.target.files]);
    e.target.value = '';
  });

  // Paste images/files straight from the clipboard.
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData && e.clipboardData.files || [])];
    if (files.length) {
      e.preventDefault();
      uploadFiles(files);
    }
  });

  // Drag & drop onto the conversation.
  const conv = $('#conversation');
  let dragDepth = 0;
  conv.addEventListener('dragenter', (e) => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    $('#drop-overlay').classList.remove('hidden');
  });
  conv.addEventListener('dragover', (e) => e.preventDefault());
  conv.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop-overlay').classList.add('hidden'); } });
  conv.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('#drop-overlay').classList.add('hidden');
    uploadFiles([...e.dataTransfer.files]);
  });

  async function uploadFiles(files) {
    if (!state.current) return;
    const chatId = state.current.id;
    const caption = input.value.trim();
    for (const [i, file] of files.entries()) {
      try {
        const info = await uploadOne(file);
        const text = i === files.length - 1 ? caption : '';
        socket.emit('message:send', { chatId, text, file: { id: info.id }, replyTo: i === 0 && state.replyTo ? state.replyTo.id : null },
          (res) => res.error && toast(res.error));
        if (text) { input.value = ''; saveDraft(); autoGrow(); }
      } catch (err) {
        toast(`Could not send ${file.name}: ${err.message}`);
      }
    }
    cancelReply();
  }

  function uploadOne(file) {
    return new Promise((resolve, reject) => {
      const bar = $('#upload-progress');
      const fill = bar.firstElementChild;
      const xhr = new XMLHttpRequest();
      const form = new FormData();
      form.append('file', file);
      xhr.open('POST', '/api/upload');
      bar.classList.remove('hidden');
      fill.style.width = '0';
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) fill.style.width = (e.loaded / e.total) * 100 + '%'; };
      xhr.onload = () => {
        bar.classList.add('hidden');
        let body = {};
        try { body = JSON.parse(xhr.responseText); } catch { /* handled below */ }
        if (xhr.status === 200) resolve(body);
        else reject(new Error(body.error || 'upload failed'));
      };
      xhr.onerror = () => { bar.classList.add('hidden'); reject(new Error('network error')); };
      xhr.send(form);
    });
  }

  // ---------- Viewer ----------

  function openViewer(f) {
    $('#viewer-content').replaceChildren(el('img', { src: f.url, alt: f.name }));
    const dl = $('#viewer-download');
    dl.href = f.url + '?download=1';
    dl.setAttribute('download', f.name);
    $('#viewer').classList.remove('hidden');
  }
  const closeViewer = () => { $('#viewer').classList.add('hidden'); $('#viewer-content').replaceChildren(); };
  $('#viewer-close').addEventListener('click', closeViewer);
  $('#viewer').addEventListener('click', (e) => { if (e.target.id === 'viewer') closeViewer(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeViewer(); closePanel(); closeMenu(); closeDialog(); } });

  // ---------- Voice & video calls (WebRTC, one-to-one) ----------

  const call = {
    id: null, peer: null, kind: null, role: null, // role: 'caller' | 'callee'
    pc: null, local: null, pending: [], candidates: [],
    ring: null, timer: null, connectedAt: null, muted: false, cameraOff: false,
    remoteStream: null, screen: null, // screen: { track, previous, sender } while sharing
  };

  // Screen sharing works in desktop browsers; phones can still watch a shared screen.
  const canShareScreen = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)
    && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  function callsSupported() {
    if (!window.isSecureContext || !navigator.mediaDevices || !window.RTCPeerConnection) {
      toast('Calls need the secure https:// link (or http://localhost on the server PC).');
      return false;
    }
    return true;
  }

  // Simple ring tones made with the Web Audio API (no sound files needed).
  function startRing(incoming) {
    stopRing();
    const play = () => {
      try {
        audioCtx = audioCtx || new AudioContext();
        const pattern = incoming ? [0, 0.25] : [0];
        for (const offset of pattern) {
          const o = audioCtx.createOscillator();
          const g = audioCtx.createGain();
          o.frequency.value = incoming ? 660 : 440;
          const t = audioCtx.currentTime + offset;
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
          o.connect(g).connect(audioCtx.destination);
          o.start(t);
          o.stop(t + 0.25);
        }
      } catch { /* sound is optional */ }
    };
    play();
    call.ring = setInterval(play, incoming ? 1500 : 3000);
  }
  function stopRing() { clearInterval(call.ring); call.ring = null; }

  async function getMedia(kind) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: true, video: kind === 'video' ? { width: 1280, height: 720 } : false });
    } catch (err) {
      if (kind === 'video') {
        // No camera (or it's busy): fall back to a voice call.
        try {
          const s = await navigator.mediaDevices.getUserMedia({ audio: true });
          toast('Camera not available — continuing with voice only');
          return s;
        } catch { /* fall through */ }
      }
      toast(err && err.name === 'NotAllowedError'
        ? 'Allow microphone/camera access in your browser to make calls'
        : 'Could not use your microphone/camera');
      return null;
    }
  }

  function showCallScreen({ status, incoming }) {
    const u = state.users.get(call.peer) || {};
    const av = $('#call-avatar');
    av.textContent = initials(u.name);
    av.style.background = u.color || '#bbb';
    $('#call-name').textContent = u.name || 'Unknown';
    $('#call-kind').textContent = call.kind === 'video' ? '🎥 Coop Connect video call' : '📞 Coop Connect voice call';
    $('#call-status').textContent = status;
    $('#call-controls').classList.toggle('hidden', !!incoming);
    $('#call-incoming').classList.toggle('hidden', !incoming);
    $('#call-camera').classList.toggle('hidden', call.kind !== 'video');
    $('#call-screen').classList.toggle('hidden', !!incoming || !canShareScreen());
    $('#call').classList.toggle('video', call.kind === 'video');
    $('#call').classList.remove('hidden');
    updateCallButtons();
  }

  function setLocalStream(stream) {
    call.local = stream;
    const v = $('#call-local');
    v.srcObject = stream;
    v.classList.toggle('hidden', !stream || !stream.getVideoTracks().length);
    if (!stream.getVideoTracks().length) call.kind = 'voice';
  }

  function updateCallButtons() {
    $('#call-mute').classList.toggle('off', call.muted);
    $('#call-mute').title = call.muted ? 'Unmute microphone' : 'Mute microphone';
    $('#call-camera').classList.toggle('off', call.cameraOff);
    $('#call-camera').title = call.cameraOff ? 'Turn camera on' : 'Turn camera off';
    $('#call-local').classList.toggle('cam-off', call.cameraOff && !call.screen);
    $('#call-screen').classList.toggle('on', !!call.screen);
    $('#call-screen').title = call.screen ? 'Stop sharing your screen' : 'Share your screen';
    $('#call-camera').disabled = !!call.screen;
  }

  function sendSignal(data) { socket.emit('call:signal', { callId: call.id, data }); }

  function createPeer() {
    const pc = new RTCPeerConnection({ iceServers: state.iceServers });
    call.pc = pc;
    for (const track of call.local.getTracks()) pc.addTrack(track, call.local);
    // Voice calls still get a video slot, so either person can share their screen later
    // without having to reconnect the call.
    if (call.role === 'caller' && !call.local.getVideoTracks().length) pc.addTransceiver('video', { direction: 'sendrecv' });
    call.remoteStream = new MediaStream();
    pc.onicecandidate = (e) => { if (e.candidate) sendSignal({ candidate: e.candidate.toJSON() }); };
    pc.ontrack = (e) => {
      const v = $('#call-remote');
      // Collect tracks ourselves: the screen-share video slot has no stream of its own.
      if (!call.remoteStream.getTracks().includes(e.track)) call.remoteStream.addTrack(e.track);
      if (v.srcObject !== call.remoteStream) {
        v.srcObject = call.remoteStream;
        v.play().catch(() => {});
      }
      if (e.track.kind === 'video') $('#call').classList.add('has-remote-video');
    };
    pc.onconnectionstatechange = () => {
      if (pc !== call.pc) return;
      if (pc.connectionState === 'connected') {
        if (!call.connectedAt) {
          call.connectedAt = Date.now();
          call.timer = setInterval(showDuration, 1000);
        }
        showDuration();
      } else if (pc.connectionState === 'disconnected') {
        $('#call-status').textContent = 'Reconnecting…';
      } else if (pc.connectionState === 'failed') {
        toast('The call could not connect on this network. Ask your admin to set up a TURN server (see README).');
        hangUp();
      }
    };
    for (const data of call.pending.splice(0)) handleSignal(data);
    return pc;
  }

  function showDuration() {
    if (!call.connectedAt) return;
    const s = Math.floor((Date.now() - call.connectedAt) / 1000);
    $('#call-status').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  async function handleSignal(data) {
    const pc = call.pc;
    if (!pc) { call.pending.push(data); return; }
    try {
      if (data.sdp) {
        await pc.setRemoteDescription(data.sdp);
        for (const c of call.candidates.splice(0)) await pc.addIceCandidate(c);
        if (data.sdp.type === 'offer') {
          // Let this side send video too (for screen sharing), even without a camera.
          for (const t of pc.getTransceivers()) {
            if (t.receiver.track && t.receiver.track.kind === 'video' && t.direction === 'recvonly') t.direction = 'sendrecv';
          }
          await pc.setLocalDescription(await pc.createAnswer());
          sendSignal({ sdp: pc.localDescription.toJSON() });
        }
      } else if (data.candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(data.candidate);
        else call.candidates.push(data.candidate);
      } else if ('cameraOff' in data) {
        $('#call').classList.toggle('remote-cam-off', !!data.cameraOff);
      } else if ('screen' in data) {
        $('#call').classList.toggle('remote-screen', !!data.screen);
        $('#call-sharing').textContent = data.screen ? `🖥 ${userName(call.peer)} is sharing their screen` : '';
        $('#call-sharing').classList.toggle('hidden', !data.screen);
        if (data.screen) $('#call-remote').play().catch(() => {});
      }
    } catch (err) {
      console.error('call signal', err);
    }
  }

  async function startCall(kind) {
    const c = state.current;
    if (!c || c.type !== 'dm' || c.peer === state.me.id) return;
    if (call.id || call.role) return toast('You are already in a call');
    if (!callsSupported()) return;
    call.role = 'caller';
    call.peer = c.peer;
    call.kind = kind;
    showCallScreen({ status: 'Starting…' });
    const stream = await getMedia(kind);
    if (!stream) return cleanupCall();
    setLocalStream(stream);
    showCallScreen({ status: 'Calling…' });
    socket.emit('call:start', { peerId: call.peer, kind: call.kind }, (res) => {
      if (res.error) {
        toast(res.error);
        return cleanupCall();
      }
      call.id = res.callId;
      $('#call-status').textContent = 'Ringing…';
      startRing(false);
    });
  }

  $('#btn-voice-call').addEventListener('click', () => startCall('voice'));
  $('#btn-video-call').addEventListener('click', () => startCall('video'));

  socket.on('call:accepted', async ({ callId }) => {
    if (callId !== call.id) return;
    stopRing();
    $('#call-status').textContent = 'Connecting…';
    const pc = createPeer();
    await pc.setLocalDescription(await pc.createOffer());
    sendSignal({ sdp: pc.localDescription.toJSON() });
  });

  socket.on('call:incoming', ({ callId, from, kind }) => {
    if (call.id || call.role) return; // already busy on this device
    call.id = callId;
    call.role = 'callee';
    call.peer = from;
    call.kind = kind;
    showCallScreen({ status: kind === 'video' ? 'Incoming video call…' : 'Incoming voice call…', incoming: true });
    startRing(true);
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      const n = new Notification(`${userName(from)} is calling`, { body: kind === 'video' ? 'Video call' : 'Voice call', tag: 'call-' + callId, requireInteraction: true, icon: 'img/icon-192.png' });
      n.onclick = () => { window.focus(); n.close(); };
    }
  });

  $('#call-accept').addEventListener('click', async () => {
    if (!call.id || call.role !== 'callee' || !callsSupported()) return;
    stopRing();
    $('#call-status').textContent = 'Connecting…';
    const stream = await getMedia(call.kind);
    if (!stream) {
      socket.emit('call:decline', { callId: call.id });
      return cleanupCall();
    }
    setLocalStream(stream);
    showCallScreen({ status: 'Connecting…' });
    socket.emit('call:accept', { callId: call.id }, (res) => {
      if (res.error) {
        toast(res.error);
        return cleanupCall();
      }
      createPeer(); // the caller now sends its offer
    });
  });

  $('#call-decline').addEventListener('click', () => {
    if (call.id) socket.emit('call:decline', { callId: call.id });
    cleanupCall();
  });

  function hangUp() {
    if (call.id) socket.emit('call:end', { callId: call.id });
    cleanupCall();
  }
  $('#call-hangup').addEventListener('click', hangUp);

  $('#call-mute').addEventListener('click', () => {
    if (!call.local) return;
    call.muted = !call.muted;
    for (const t of call.local.getAudioTracks()) t.enabled = !call.muted;
    updateCallButtons();
  });

  $('#call-camera').addEventListener('click', () => {
    if (!call.local) return;
    call.cameraOff = !call.cameraOff;
    for (const t of call.local.getVideoTracks()) t.enabled = !call.cameraOff;
    sendSignal({ cameraOff: call.cameraOff });
    updateCallButtons();
  });

  // ---------- Screen sharing (during a call) ----------

  function videoSender() {
    const t = call.pc && call.pc.getTransceivers().find((x) => x.receiver.track && x.receiver.track.kind === 'video');
    return t ? t.sender : null;
  }

  async function startScreenShare() {
    if (!call.pc || call.screen) return;
    if (!call.connectedAt) return toast('Wait until the call is connected');
    const sender = videoSender();
    if (!sender) return toast('Screen sharing is not available in this call');
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
    } catch (err) {
      if (!err || err.name !== 'NotAllowedError') toast('Could not share your screen');
      return; // NotAllowedError = the person pressed Cancel
    }
    if (!call.pc) { for (const t of stream.getTracks()) t.stop(); return; }
    const track = stream.getVideoTracks()[0];
    call.screen = { track, previous: sender.track, sender };
    await sender.replaceTrack(track);
    track.onended = stopScreenShare; // the browser's own "Stop sharing" button
    const lv = $('#call-local');
    lv.srcObject = stream;
    lv.classList.remove('hidden');
    lv.classList.add('screen');
    $('#call').classList.add('sharing');
    sendSignal({ screen: true });
    toast('You are sharing your screen');
    updateCallButtons();
  }

  async function stopScreenShare() {
    const sh = call.screen;
    if (!sh) return;
    call.screen = null;
    sh.track.onended = null;
    sh.track.stop();
    try { await sh.sender.replaceTrack(sh.previous || null); } catch { /* call may have ended */ }
    const lv = $('#call-local');
    lv.classList.remove('screen');
    lv.srcObject = call.local;
    lv.classList.toggle('hidden', !call.local || !call.local.getVideoTracks().length);
    $('#call').classList.remove('sharing');
    if (call.id) sendSignal({ screen: false });
    updateCallButtons();
  }

  $('#call-screen').addEventListener('click', () => (call.screen ? stopScreenShare() : startScreenShare()));

  socket.on('call:signal', ({ callId, data }) => { if (callId === call.id) handleSignal(data); });

  socket.on('call:ended', ({ callId, status }) => {
    if (callId !== call.id) return;
    const msg = {
      declined: 'Call declined',
      missed: call.connectedAt ? 'Call ended' : call.role === 'caller' ? 'No answer' : 'Missed call',
      completed: 'Call ended',
      'answered-elsewhere': '',
    }[status];
    if (msg) toast(msg);
    cleanupCall();
  });

  function cleanupCall() {
    stopRing();
    if (call.screen) { call.screen.track.onended = null; call.screen.track.stop(); }
    $('#call-sharing').classList.add('hidden');
    clearInterval(call.timer);
    if (call.pc) call.pc.close();
    if (call.local) for (const t of call.local.getTracks()) t.stop();
    $('#call-remote').srcObject = null;
    $('#call-local').srcObject = null;
    $('#call').className = 'call hidden';
    Object.assign(call, {
      id: null, peer: null, kind: null, role: null, pc: null, local: null, pending: [], candidates: [],
      timer: null, connectedAt: null, muted: false, cameraOff: false, remoteStream: null, screen: null,
    });
  }

  // Leaving or reloading the page ends the call cleanly.
  window.addEventListener('beforeunload', () => { if (call.id) socket.emit('call:end', { callId: call.id }); });

  // ---------- WebSnap: take a live photo with the PC camera and send it ----------

  const snap = { stream: null, chatId: null, deviceIds: [], deviceIndex: 0, blob: null, timer: false, busy: false };

  async function startSnapCamera() {
    stopSnapCamera();
    const msg = $('#ws-message');
    msg.classList.add('hidden');
    const deviceId = snap.deviceIds[snap.deviceIndex];
    try {
      snap.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: deviceId ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 } },
      });
    } catch (err) {
      msg.textContent = err && err.name === 'NotAllowedError'
        ? 'Camera access was blocked. Click the camera icon in the address bar to allow it, then try again.'
        : 'No camera found, or it is being used by another app.';
      msg.classList.remove('hidden');
      $('#ws-shutter').disabled = true;
      return;
    }
    $('#ws-shutter').disabled = false;
    const v = $('#ws-video');
    v.srcObject = snap.stream;
    v.play().catch(() => {});
    // Mirror the preview for front/web cameras, like a mirror.
    const facing = snap.stream.getVideoTracks()[0].getSettings().facingMode;
    v.classList.toggle('mirror', facing !== 'environment');
    // Now that permission is granted, device labels/ids are available.
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    snap.deviceIds = cams.map((d) => d.deviceId);
    const current = snap.stream.getVideoTracks()[0].getSettings().deviceId;
    if (current && snap.deviceIds.includes(current)) snap.deviceIndex = snap.deviceIds.indexOf(current);
    $('#ws-switch').classList.toggle('hidden', cams.length < 2);
  }

  function stopSnapCamera() {
    if (snap.stream) for (const t of snap.stream.getTracks()) t.stop();
    snap.stream = null;
    $('#ws-video').srcObject = null;
  }

  function showSnapLive() {
    snap.blob = null;
    $('#ws-photo').classList.add('hidden');
    $('#ws-video').classList.remove('hidden');
    $('#ws-live').classList.remove('hidden');
    $('#ws-review').classList.add('hidden');
  }

  async function openWebSnap() {
    if (!state.current) return;
    if (call.id || call.role) return toast('Finish your call first');
    if (!window.isSecureContext || !navigator.mediaDevices) {
      return toast('WebSnap needs the secure https:// link (or http://localhost on the server PC).');
    }
    snap.chatId = state.current.id;
    $('#ws-to').textContent = 'to ' + chatTitle(state.current);
    $('#ws-caption').value = '';
    showSnapLive();
    $('#websnap').classList.remove('hidden');
    await startSnapCamera();
  }

  function closeWebSnap() {
    stopSnapCamera();
    clearInterval(snap.countdown);
    $('#ws-countdown').classList.add('hidden');
    $('#websnap').classList.add('hidden');
    snap.blob = null;
    snap.busy = false;
  }

  function takeSnap() {
    const v = $('#ws-video');
    if (!snap.stream || !v.videoWidth || snap.busy) return;
    if (snap.timer) {
      snap.busy = true;
      let n = 3;
      const cd = $('#ws-countdown');
      cd.textContent = n;
      cd.classList.remove('hidden');
      snap.countdown = setInterval(() => {
        n -= 1;
        if (n > 0) { cd.textContent = n; return; }
        clearInterval(snap.countdown);
        cd.classList.add('hidden');
        snap.busy = false;
        captureFrame();
      }, 1000);
    } else {
      captureFrame();
    }
  }

  function captureFrame() {
    const v = $('#ws-video');
    if (!snap.stream || !v.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    // The preview is mirrored like a mirror, but the photo is saved the right way
    // round so text on documents, notices and registers stays readable.
    canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
    const flash = $('#ws-flash');
    flash.classList.remove('go');
    void flash.offsetWidth;
    flash.classList.add('go');
    beep();
    canvas.toBlob((blob) => {
      if (!blob) return toast('Could not take the photo, please try again');
      snap.blob = blob;
      const img = $('#ws-photo');
      if (img.src) URL.revokeObjectURL(img.src);
      img.src = URL.createObjectURL(blob);
      img.classList.remove('hidden');
      $('#ws-video').classList.add('hidden');
      $('#ws-live').classList.add('hidden');
      $('#ws-review').classList.remove('hidden');
      $('#ws-caption').focus();
    }, 'image/jpeg', 0.9);
  }

  async function sendSnap() {
    if (!snap.blob || snap.busy) return;
    snap.busy = true;
    const btn = $('#ws-send');
    btn.disabled = true;
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const name = `WebSnap-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.jpg`;
    const file = new File([snap.blob], name, { type: 'image/jpeg' });
    const chatId = snap.chatId;
    const caption = $('#ws-caption').value.trim();
    try {
      const info = await uploadOne(file);
      socket.emit('message:send', { chatId, text: caption, file: { id: info.id }, websnap: true }, (res) => {
        if (res.error) toast(res.error);
      });
      closeWebSnap();
    } catch (err) {
      toast('Could not send WebSnap: ' + err.message);
    } finally {
      snap.busy = false;
      btn.disabled = false;
    }
  }

  $('#btn-websnap').addEventListener('click', openWebSnap);
  $('#ws-close').addEventListener('click', closeWebSnap);
  $('#ws-shutter').addEventListener('click', takeSnap);
  $('#ws-retake').addEventListener('click', showSnapLive);
  $('#ws-send').addEventListener('click', sendSnap);
  $('#ws-timer').addEventListener('click', () => {
    snap.timer = !snap.timer;
    $('#ws-timer').textContent = snap.timer ? '⏱ 3s' : '⏱ Off';
    $('#ws-timer').classList.toggle('on', snap.timer);
  });
  $('#ws-switch').addEventListener('click', async () => {
    if (snap.deviceIds.length < 2) return;
    snap.deviceIndex = (snap.deviceIndex + 1) % snap.deviceIds.length;
    await startSnapCamera();
  });
  $('#ws-caption').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); sendSnap(); }
  });
  document.addEventListener('keydown', (e) => {
    if ($('#websnap').classList.contains('hidden')) return;
    if (e.key === 'Escape') closeWebSnap();
    else if (e.key === ' ' && !$('#ws-live').classList.contains('hidden')) { e.preventDefault(); takeSnap(); }
  });

  // ---------- Location sharing (current or live) ----------

  const loc = { chatId: null, pos: null, minutes: 60, seq: 0, watchers: new Map() }; // watchers: messageId -> live share from this device

  function fmtMeters(m) { return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`; }
  function ago(ts) {
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    return 'at ' + fmtTime(ts);
  }
  function mapsUrl(l) { return `https://www.google.com/maps?q=${l.lat},${l.lng}`; }
  function distanceM(a, b) {
    const R = 6371000, rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  // A small map built from OpenStreetMap tiles, centred on the position (no map library needed).
  function mapNode(lat, lng, live) {
    const z = 16, n = 2 ** z, size = 256;
    const latR = lat * Math.PI / 180;
    const px = ((lng + 180) / 360) * n * size;
    const py = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n * size;
    const halfW = 220, halfH = 110; // covers maps up to 440 x 220 px
    const tiles = [];
    for (let tx = Math.floor((px - halfW) / size); tx <= Math.floor((px + halfW) / size); tx++) {
      for (let ty = Math.floor((py - halfH) / size); ty <= Math.floor((py + halfH) / size); ty++) {
        if (ty < 0 || ty >= n) continue;
        tiles.push(el('img', {
          class: 'tile',
          alt: '',
          src: `https://tile.openstreetmap.org/${z}/${((tx % n) + n) % n}/${ty}.png`,
          style: `left:calc(50% + ${Math.round(tx * size - px)}px);top:calc(50% + ${Math.round(ty * size - py)}px)`,
        }));
      }
    }
    return el('div', { class: 'loc-map' + (live ? ' live' : '') }, tiles, el('span', { class: 'loc-pin' }), el('span', { class: 'loc-attr' }, '© OpenStreetMap'));
  }

  function openLocation() {
    if (!state.current) return;
    if (!window.isSecureContext || !navigator.geolocation) {
      return toast('Location sharing needs the secure https:// link (or http://localhost on the server PC).');
    }
    const seq = ++loc.seq;
    loc.chatId = state.current.id;
    loc.pos = null;
    $('#loc-to').textContent = 'Share with ' + chatTitle(state.current);
    $('#loc-map').replaceChildren(el('div', { class: 'loc-finding' }, el('span', { class: 'loc-spinner' }), 'Finding your location…'));
    $('#loc-status').textContent = 'Allow location access if your browser asks.';
    $('#loc-status').classList.remove('error');
    $('#loc-live').disabled = true;
    $('#loc-once').disabled = true;
    $('#loc-dialog').classList.remove('hidden');
    navigator.geolocation.getCurrentPosition((p) => {
      if (seq !== loc.seq || $('#loc-dialog').classList.contains('hidden')) return;
      loc.pos = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
      $('#loc-map').replaceChildren(mapNode(loc.pos.lat, loc.pos.lng));
      $('#loc-status').textContent = `📍 Found you — accurate to about ${fmtMeters(loc.pos.accuracy || 0)}`;
      $('#loc-live').disabled = false;
      $('#loc-once').disabled = false;
    }, (err) => {
      if (seq !== loc.seq) return;
      $('#loc-map').replaceChildren();
      $('#loc-status').textContent = err.code === 1
        ? 'Location access is blocked. Click the 🔒 icon in the address bar, allow Location, and try again.'
        : 'Could not find your location. Turn on location (GPS) and try again.';
      $('#loc-status').classList.add('error');
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
  }
  const closeLocation = () => { loc.seq++; $('#loc-dialog').classList.add('hidden'); };

  function sendLocation(live) {
    if (!loc.pos) return;
    const chatId = loc.chatId;
    socket.emit('message:send', { chatId, location: { ...loc.pos, live, minutes: loc.minutes } }, (res) => {
      if (res.error) return toast(res.error);
      closeLocation();
      if (live) {
        startLiveWatch(chatId, res.message.id, res.message.location.expiresAt);
        toast(`Sharing your live location until ${fmtTime(res.message.location.expiresAt)}. Keep Coop Connect open.`);
      }
    });
  }

  // Keeps sending this device's position for a live location until it ends.
  function startLiveWatch(chatId, messageId, expiresAt) {
    if (loc.watchers.has(messageId) || !navigator.geolocation || expiresAt <= Date.now()) return;
    const w = { chatId, lastSent: 0, last: null };
    w.watchId = navigator.geolocation.watchPosition((p) => {
      const pos = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
      const now = Date.now();
      const moved = !w.last || distanceM(w.last, pos) > 15;
      if (now - w.lastSent < 5000 || (!moved && now - w.lastSent < 60000)) return;
      w.lastSent = now;
      w.last = pos;
      socket.emit('location:update', { chatId, messageId, ...pos }, (res) => { if (res.error) stopLiveWatch(messageId); });
    }, () => { /* keep trying; the bubble shows when it was last updated */ }, { enableHighAccuracy: true, maximumAge: 10000 });
    w.timer = setTimeout(() => stopLiveWatch(messageId), expiresAt - Date.now());
    loc.watchers.set(messageId, w);
  }

  function stopLiveWatch(messageId) {
    const w = loc.watchers.get(messageId);
    if (!w) return;
    navigator.geolocation.clearWatch(w.watchId);
    clearTimeout(w.timer);
    loc.watchers.delete(messageId);
  }

  function stopLiveShare(chatId, messageId) {
    stopLiveWatch(messageId);
    socket.emit('location:stop', { chatId, messageId }, () => toast('Stopped sharing your live location'));
  }

  // The location card shown inside a chat bubble.
  function locationNode(m) {
    const l = m.location;
    const mine = m.from === state.me.id;
    const active = l.live && !l.ended && Date.now() < l.expiresAt;
    const title = !l.live ? '📍 Location' : active ? '📡 Live location' : 'Live location ended';
    const sub = !l.live ? (l.acc ? `Accurate to about ${fmtMeters(l.acc)}` : '')
      : active ? `Until ${fmtTime(l.expiresAt)} · updated ${ago(l.updatedAt)}`
      : `Last position ${fmtTime(l.updatedAt)}`;
    return el('div', { class: 'loc-card' + (active ? ' active' : '') + (l.live && !active ? ' ended' : '') },
      el('a', { class: 'loc-map-link', href: mapsUrl(l), target: '_blank', rel: 'noopener noreferrer', title: 'Open in Google Maps' }, mapNode(l.lat, l.lng, active)),
      el('div', { class: 'loc-info' },
        el('div', { class: 'loc-title' }, title),
        sub ? el('div', { class: 'loc-sub' }, sub) : null,
        el('div', { class: 'loc-actions' },
          el('a', { href: mapsUrl(l), target: '_blank', rel: 'noopener noreferrer' }, 'Open in Google Maps ↗'),
          mine && active ? el('button', { type: 'button', class: 'loc-stop', onclick: () => stopLiveShare(m.chatId, m.id) }, 'Stop sharing') : null,
        ),
      ),
    );
  }

  // Re-draw live location cards so "updated … ago" and endings stay correct.
  setInterval(() => {
    if (!state.current) return;
    for (const m of state.messages) {
      if (m.location && m.location.live && !m.location.ended) replaceMessageNode(m);
    }
  }, 30000);

  $('#btn-attach').addEventListener('click', (e) => {
    e.stopPropagation();
    popupMenu(e.currentTarget, [
      ['📄  Photos & files', () => $('#file-input').click()],
      ['📍  Location', openLocation],
    ]);
  });
  $('#loc-close').addEventListener('click', closeLocation);
  $('#loc-dialog').addEventListener('click', (e) => { if (e.target.id === 'loc-dialog') closeLocation(); });
  $('#loc-live').addEventListener('click', () => sendLocation(true));
  $('#loc-once').addEventListener('click', () => sendLocation(false));
  for (const chip of document.querySelectorAll('.loc-durations .chip')) {
    chip.addEventListener('click', () => {
      loc.minutes = Number(chip.dataset.minutes);
      for (const c of document.querySelectorAll('.loc-durations .chip')) c.classList.toggle('active', c === chip);
    });
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#loc-dialog').classList.contains('hidden')) closeLocation(); });

  // ---------- Realtime events ----------

  function markRead() {
    if (!state.current || document.hidden) return;
    const c = state.chats.get(state.current.id);
    if (c && c.unread) socket.emit('chat:read', { chatId: state.current.id });
  }
  document.addEventListener('visibilitychange', markRead);
  window.addEventListener('focus', markRead);

  socket.on('message:new', ({ chatId, message }) => {
    const isOpen = state.current && state.current.id === chatId;
    if (isOpen) {
      const box = $('#messages');
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 150;
      const prev = state.messages[state.messages.length - 1];
      state.messages.push(message);
      if (!prev || new Date(prev.time).toDateString() !== new Date(message.time).toDateString()) {
        box.append(el('div', { class: 'day-sep' }, fmtDay(message.time)));
      }
      box.append(messageNode(message, prev && new Date(prev.time).toDateString() === new Date(message.time).toDateString() ? prev : null));
      if (nearBottom || message.from === state.me.id) box.scrollTop = box.scrollHeight;
    }
    if (message.from && message.from !== state.me.id) {
      clearTyping(chatId, message.from);
      if (!isOpen || document.hidden) notify(chatId, message);
    }
  });

  socket.on('chat:update', (summary) => {
    state.chats.set(summary.id, summary);
    if (state.current && state.current.id === summary.id) {
      state.current = summary;
      renderHeader();
      if (summary.unread) markRead();
    }
    renderChatList();
  });

  socket.on('chat:removed', ({ chatId }) => {
    state.chats.delete(chatId);
    if (state.current && state.current.id === chatId) closeChatView();
    renderChatList();
  });

  socket.on('message:status', ({ chatId, messageId, status }) => {
    const m = state.messages.find((x) => x.id === messageId);
    if (m && state.current && state.current.id === chatId) {
      m.status = status;
      const node = $(`#messages [data-id="${CSS.escape(messageId)}"] .tick`);
      if (node) node.replaceWith(tick(status));
    }
    const c = state.chats.get(chatId);
    if (c && c.last && c.last.id === messageId) {
      c.last.status = status;
      renderChatList();
    }
  });

  function replaceMessageNode(message) {
    const i = state.messages.findIndex((x) => x.id === message.id);
    if (i < 0) return;
    state.messages[i] = message;
    const node = $(`#messages [data-id="${CSS.escape(message.id)}"]`);
    const prev = state.messages[i - 1];
    if (node) node.replaceWith(messageNode(message, prev && !prev.system && fmtDay(prev.time) === fmtDay(message.time) ? prev : null));
  }

  socket.on('message:updated', ({ chatId, message }) => {
    if (state.current && state.current.id === chatId) replaceMessageNode(message);
  });

  socket.on('message:removed', ({ chatId, messageIds }) => {
    if (!state.current || state.current.id !== chatId) return;
    const gone = new Set(messageIds);
    state.messages = state.messages.filter((m) => !gone.has(m.id));
    renderMessagesKeepScroll();
  });

  socket.on('chat:cleared', ({ chatId }) => {
    if (!state.current || state.current.id !== chatId) return;
    state.messages = [];
    renderMessages();
  });

  function renderMessagesKeepScroll() {
    const box = $('#messages');
    const top = box.scrollTop;
    renderMessages();
    box.scrollTop = top;
  }

  function clearTyping(chatId, userId) {
    const map = state.typing.get(chatId);
    if (!map || !map.has(userId)) return;
    clearTimeout(map.get(userId));
    map.delete(userId);
    renderChatList();
    if (state.current && state.current.id === chatId) renderHeader();
  }

  socket.on('typing', ({ chatId, userId, typing }) => {
    if (!state.typing.has(chatId)) state.typing.set(chatId, new Map());
    const map = state.typing.get(chatId);
    clearTimeout(map.get(userId));
    if (typing) map.set(userId, setTimeout(() => clearTyping(chatId, userId), 6000));
    else map.delete(userId);
    renderChatList();
    if (state.current && state.current.id === chatId) renderHeader();
  });

  socket.on('report:status', ({ userId, items }) => {
    if (items.length) state.reports.set(userId, items);
    else state.reports.delete(userId);
    // Refresh Contact info if it's open for this person.
    if ($('#panel').classList.contains('open') && $('#panel-title').textContent === 'Contact info'
      && state.current && state.current.peer === userId) showChatInfo();
  });

  socket.on('presence', (u) => {
    state.users.set(u.id, u);
    if (state.me && u.id === state.me.id) state.me = { ...state.me, ...u };
    renderChatList();
    renderHeader();
  });

  socket.on('user:new', (u) => {
    state.users.set(u.id, u);
    if (state.me) renderChatList();
  });

  // Refresh "last seen" texts every minute.
  setInterval(() => { if (state.me) { renderHeader(); } }, 60000);

  // ---------- Boot ----------
  // The session cookie (if any) is checked when the socket connects.
  socket.connect();
})();
