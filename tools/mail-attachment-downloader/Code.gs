/**
 * Mail Finder + Attachment Downloader (Gmail, read-only).
 * Deploy with access "Only myself": anyone who can open the app sees YOUR mail.
 */
const CONFIG = {
  TITLE: 'Mail Finder',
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

/** The Gmail account this app reads. Run once from the editor to give permission. */
function getAccount() {
  return Gmail.Users.getProfile('me').emailAddress;
}

/** One page of matching mails. Call again with nextPageToken for more. */
function searchMail(filter, pageToken) {
  const f = filter || {};
  const opts = { q: buildQuery_(f), maxResults: CONFIG.PAGE_SIZE };
  if (pageToken) opts.pageToken = pageToken;
  const page = Gmail.Users.Messages.list('me', opts);
  return {
    mails: (page.messages || []).map(function (m) {
      return readMail_(Gmail.Users.Messages.get('me', m.id, { format: 'full' }), f);
    }),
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
      const res = Gmail.Users.Messages.Attachments.get('me', r.mailId, r.attachmentId);
      // Apps Script normally gives bytes here; the raw API gives web-safe base64.
      const bytes = typeof res.data === 'string' ? Utilities.base64DecodeWebSafe(res.data) : res.data;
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

// ---------- helpers ----------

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
  const base = day + '_' + sender + '_' + cleanName_(r.name);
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
