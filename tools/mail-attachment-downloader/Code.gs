/**
 * Mail Finder + Attachment Downloader (Gmail, read-only).
 * Deploy with access "Only myself": anyone who can open the app sees YOUR mail.
 */
const CONFIG = {
  TITLE: 'Mail Finder',
  MAX_ACCOUNTS: 5,               // main account + 4 more
  PAGE_SIZE: 25,                 // mails read per server call
  SMALL_INLINE_IMAGE: 50 * 1024, // inline images below this are treated as signature logos
  TYPES: {
    pdf: ['pdf'],
    excel: ['xls', 'xlsx', 'xlsm', 'csv'],
    word: ['doc', 'docx', 'rtf'],
    image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'tif', 'tiff'],
    zip: ['zip', 'rar', '7z']
  }
};

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle(CONFIG.TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/**
 * Connected Gmail accounts, the main one first.
 * Run once from the editor to give permission.
 */
function getAccounts() {
  return {
    main: mainAccount_(),
    extra: Object.keys(savedTokens_()),
    max: CONFIG.MAX_ACCOUNTS,
    ready: !!(prop_('CLIENT_ID') && prop_('CLIENT_SECRET')),
    redirectUri: redirectUri_()
  };
}

/** One page of matching mails in one account. Call again with nextPageToken for more. */
function searchMail(account, filter, pageToken) {
  const f = filter || {};
  const params = { q: buildQuery_(f), maxResults: CONFIG.PAGE_SIZE };
  if (pageToken) params.pageToken = pageToken;
  const token = tokenFor_(account);
  const page = gmail_(token, ['messages?' + toQuery_(params)])[0];
  const paths = (page.messages || []).map(function (m) { return 'messages/' + m.id + '?format=full'; });
  return {
    mails: gmail_(token, paths).map(function (m) { return readMail_(m, f); }),
    nextPageToken: page.nextPageToken || null
  };
}

/**
 * Returns base64 data for the given files: the file itself if there is one,
 * otherwise a ZIP. Files that could not be read are listed in `failed`.
 */
function getFiles(refs) {
  const used = {};
  const blobs = [];
  const failed = [];
  refs.forEach(function (r) {
    try {
      const res = gmail_(tokenFor_(r.account), ['messages/' + r.mailId + '/attachments/' + r.attachmentId])[0];
      const bytes = Utilities.base64DecodeWebSafe(res.data);
      const name = refs.length === 1 ? cleanName_(r.name) : uniqueName_(r, used);
      blobs.push(Utilities.newBlob(bytes, r.mimeType || 'application/octet-stream', name));
    } catch (err) {
      failed.push(r.name + ' (' + err.message + ')');
    }
  });
  if (!blobs.length) return { data: null, failed: failed };
  const out = refs.length === 1 ? blobs[0] : Utilities.zip(blobs, 'attachments.zip');
  return {
    data: Utilities.base64Encode(out.getBytes()),
    name: out.getName(),
    mimeType: out.getContentType(),
    count: blobs.length,
    failed: failed
  };
}

// ---------- extra accounts (Google sign-in) ----------

/** Google sign-in address for connecting one more account. */
function getSignInUrl() {
  const state = ScriptApp.newStateToken().withMethod('authCallback').withTimeout(1200).createToken();
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + toQuery_({
    client_id: prop_('CLIENT_ID'),
    redirect_uri: redirectUri_(),
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/gmail.readonly',
    access_type: 'offline',
    prompt: 'consent select_account',
    state: state
  });
}

/** Google returns here after sign-in. */
function authCallback(e) {
  let msg;
  try {
    if (!e.parameter.code) throw new Error('Permission was not given.');
    const t = tokenRequest_({ grant_type: 'authorization_code', code: e.parameter.code, redirect_uri: redirectUri_() });
    if (!t.refresh_token) throw new Error('Google did not give lasting access. Please try again.');
    const email = gmail_(t.access_token, ['profile'])[0].emailAddress;
    msg = saveAccount_(email, t.refresh_token);
  } catch (err) {
    msg = 'Not connected: ' + err.message;
  }
  return HtmlService.createHtmlOutput('<p style="font:18px sans-serif">' +
    msg.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '<br>You can close this tab and go back to Mail Finder.</p>');
}

/** Disconnects an extra account and cancels its permission at Google. */
function removeAccount(email) {
  const refresh = savedTokens_()[email];
  if (!refresh) return;
  UrlFetchApp.fetch('https://oauth2.googleapis.com/revoke',
    { method: 'post', payload: { token: refresh }, muteHttpExceptions: true });
  PropertiesService.getUserProperties().deleteProperty('acct:' + email);
  CacheService.getUserCache().remove('tok:' + email);
}

function saveAccount_(email, refreshToken) {
  const lock = LockService.getUserLock();
  lock.waitLock(10000);
  try {
    if (email === mainAccount_()) return email + ' is the main account and is already connected.';
    const saved = savedTokens_();
    if (!saved[email] && Object.keys(saved).length + 1 >= CONFIG.MAX_ACCOUNTS) {
      throw new Error('there are already ' + CONFIG.MAX_ACCOUNTS + ' accounts. Remove one first.');
    }
    PropertiesService.getUserProperties().setProperty('acct:' + email, refreshToken);
    CacheService.getUserCache().remove('tok:' + email);
    return email + ' is connected.';
  } finally {
    lock.releaseLock();
  }
}

function savedTokens_() {
  const all = PropertiesService.getUserProperties().getProperties();
  const out = {};
  Object.keys(all).sort().forEach(function (k) { if (k.indexOf('acct:') === 0) out[k.slice(5)] = all[k]; });
  return out;
}

function tokenFor_(account) {
  const refresh = savedTokens_()[account];
  if (!refresh) {
    if (account === mainAccount_()) return ScriptApp.getOAuthToken();
    throw new Error(account + ' is not connected.');
  }
  const cache = CacheService.getUserCache();
  let token = cache.get('tok:' + account);
  if (!token) {
    token = tokenRequest_({ grant_type: 'refresh_token', refresh_token: refresh }).access_token;
    cache.put('tok:' + account, token, 3000);
  }
  return token;
}

function tokenRequest_(payload) {
  payload.client_id = prop_('CLIENT_ID');
  payload.client_secret = prop_('CLIENT_SECRET');
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/token',
    { method: 'post', payload: payload, muteHttpExceptions: true });
  const body = JSON.parse(res.getContentText());
  if (body.error === 'invalid_grant') throw new Error('sign-in has expired. Add this account again.');
  if (body.error) throw new Error(body.error_description || body.error);
  return body;
}

function mainAccount_() {
  const cache = CacheService.getUserCache();
  let email = cache.get('main');
  if (!email) {
    email = gmail_(ScriptApp.getOAuthToken(), ['profile'])[0].emailAddress;
    cache.put('main', email, 21600);
  }
  return email;
}

function prop_(key) {
  return (PropertiesService.getScriptProperties().getProperty(key) || '').trim();
}

function redirectUri_() {
  return 'https://script.google.com/macros/d/' + ScriptApp.getScriptId() + '/usercallback';
}

// ---------- helpers ----------

/** GETs several Gmail API paths together. Busy replies are retried. */
function gmail_(token, paths) {
  const out = [];
  let todo = paths.map(function (_, i) { return i; });
  for (let attempt = 0; todo.length; attempt++) {
    if (attempt) Utilities.sleep(1000 * Math.pow(2, attempt));
    const replies = UrlFetchApp.fetchAll(todo.map(function (i) {
      return {
        url: 'https://gmail.googleapis.com/gmail/v1/users/me/' + paths[i],
        headers: { Authorization: 'Bearer ' + token },
        muteHttpExceptions: true
      };
    }));
    todo = todo.filter(function (i, n) {
      const code = replies[n].getResponseCode();
      const text = replies[n].getContentText();
      if (code === 200) { out[i] = JSON.parse(text); return false; }
      const busy = code === 429 || code >= 500 || (code === 403 && /rateLimitExceeded/i.test(text));
      if (busy && attempt < 3) return true;
      let why = '';
      try { why = JSON.parse(text).error.message; } catch (e) { /* reply was not JSON */ }
      throw new Error('Gmail error ' + code + (why ? ': ' + why : ''));
    });
  }
  return out;
}

function toQuery_(params) {
  return Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
}

function buildQuery_(f) {
  const q = [];
  const clean = function (s) { return String(s || '').replace(/["(){}]/g, ' ').trim(); };
  if (f.text && f.text.trim()) q.push(f.text.trim()); // Gmail search words also work here
  if (clean(f.from)) q.push('from:(' + clean(f.from) + ')');
  if (clean(f.subject)) q.push('subject:(' + clean(f.subject) + ')');
  // Epoch seconds, because Gmail reads plain dates in US Pacific time.
  if (f.after) q.push('after:' + Math.floor(f.after));
  if (f.before) q.push('before:' + Math.floor(f.before));
  if (f.onlyAttachments || f.type) q.push('has:attachment');
  const exts = CONFIG.TYPES[f.type];
  if (exts) q.push('{' + exts.map(function (e) { return 'filename:' + e; }).join(' ') + '}');
  return q.join(' ');
}

function readMail_(msg, f) {
  const headers = headerMap_(msg.payload);
  const exts = CONFIG.TYPES[f.type];
  const files = [];
  let hidden = 0;
  walk_(msg.payload, function (part) {
    if (!part.filename || !part.body || !part.body.attachmentId) return;
    const ext = part.filename.split('.').pop().toLowerCase();
    if (exts && exts.indexOf(ext) < 0) return;
    const size = Number(part.body.size) || 0;
    const inline = /^\s*inline/i.test(headerMap_(part)['content-disposition'] || '');
    if (inline && /^image\//i.test(part.mimeType) && size < CONFIG.SMALL_INLINE_IMAGE) {
      hidden++;
      return;
    }
    files.push({ attachmentId: part.body.attachmentId, name: part.filename, mimeType: part.mimeType, size: size });
  });
  return {
    id: msg.id,
    from: headers.from || '',
    subject: headers.subject || '(no subject)',
    date: Number(msg.internalDate),
    files: files,
    hidden: hidden
  };
}

function walk_(part, fn) {
  if (!part) return;
  fn(part);
  (part.parts || []).forEach(function (p) { walk_(p, fn); });
}

function headerMap_(part) {
  const map = {};
  ((part && part.headers) || []).forEach(function (h) { map[h.name.toLowerCase()] = h.value; });
  return map;
}

/** 2026-12-30_Sender_file.pdf, with (2), (3)... when the same name repeats. */
function uniqueName_(r, used) {
  const day = Utilities.formatDate(new Date(r.date), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const sender = cleanName_(String(r.from).replace(/<.*>/, '').replace(/"/g, '').trim() || r.from).slice(0, 30).trim();
  const folder = r.folder ? cleanName_(r.folder) + '/' : ''; // one ZIP folder per account
  const base = folder + day + '_' + sender + '_' + cleanName_(r.name);
  const dot = base.lastIndexOf('.');
  let name = base;
  for (let n = 2; used[name.toLowerCase()]; n++) {
    name = dot > 0 ? base.slice(0, dot) + ' (' + n + ')' + base.slice(dot) : base + ' (' + n + ')';
  }
  used[name.toLowerCase()] = true;
  return name;
}

function cleanName_(s) {
  return String(s).replace(/[\\\/:*?"<>|\x00-\x1f]/g, '_');
}
