'use strict';
// Posts are GitHub issues in REPO; the scheduler there (../../scheduler) publishes them.
const REPO = 'YukeshWorks/Biscuit-collection';
const MEDIA_BRANCH = 'instagram-media';
const RAW = `https://raw.githubusercontent.com/${REPO}/${MEDIA_BRANCH}/`;
const MAX_VIDEO = 40 * 1024 * 1024;
const $ = (id) => document.getElementById(id);
const KEY = 'gh-key';

// ---- GitHub ----
function github(method, path, body, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, `https://api.github.com/repos/${REPO}${path}`);
    x.setRequestHeader('Authorization', `Bearer ${localStorage.getItem(KEY)}`);
    x.setRequestHeader('Accept', 'application/vnd.github+json');
    if (body) x.setRequestHeader('Content-Type', 'application/json');
    if (onProgress) x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => {
      let data = null;
      try { data = JSON.parse(x.responseText); } catch (e) { /* empty reply */ }
      if (x.status < 400) return resolve(data);
      const err = new Error(friendly(x.status, data && data.message));
      err.status = x.status;
      reject(err);
    };
    x.timeout = onProgress ? 600000 : 20000;
    x.onerror = x.ontimeout = () => reject(new Error('No connection. Check your internet and try again.'));
    x.send(body ? (body instanceof Blob ? body : JSON.stringify(body)) : null);
  });
}
function friendly(status, message) {
  if (status === 401) return 'Your GitHub key has expired or is wrong. Make a new one in Accounts.';
  if (status === 403 && /rate limit/i.test(message)) return 'GitHub is busy. Try again in a few minutes.';
  if (status === 403 || status === 404) return 'This GitHub key can’t do that. Make a new one in Accounts, and choose the Biscuit-collection repository.';
  if (status >= 500) return 'GitHub is having trouble. Try again in a minute.';
  return `GitHub said: ${message || status}`;
}

const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// libsodium "sealed box", the format GitHub requires for secrets.
function seal(text, publicKey) {
  const pk = unb64(publicKey);
  const one = nacl.box.keyPair();
  const both = new Uint8Array(64);
  both.set(one.publicKey);
  both.set(pk, 32);
  const box = nacl.box(new TextEncoder().encode(text), blake2b(both, null, 24), pk, one.secretKey);
  const out = new Uint8Array(32 + box.length);
  out.set(one.publicKey);
  out.set(box, 32);
  return b64(out);
}
async function setSecret(name, value) {
  const { key, key_id } = await github('GET', '/actions/secrets/public-key');
  await github('PUT', `/actions/secrets/${name}`, { encrypted_value: seal(value, key), key_id });
}

// ---- helpers ----
function say(id, text, ok) {
  const el = $(id);
  el.textContent = text || '';
  el.hidden = !text;
  el.classList.toggle('ok', Boolean(ok));
  if (text) el.scrollIntoView({ block: 'nearest' });
}
async function busy(button, label, work, msgId) {
  const before = button.textContent;
  button.disabled = true;
  button.textContent = label;
  say(msgId, '');
  try {
    await work();
  } catch (err) {
    say(msgId, err.message);
  } finally {
    button.disabled = false;
    if (button.textContent === label || button.dataset.progress) button.textContent = before;
    delete button.dataset.progress;
  }
}
// Same as replaceChildren, which WebViews before version 86 don't have.
const fill = (id, nodes) => { const el = $(id); el.textContent = ''; el.append(...nodes); };
const pressed = (id, on) => $(id).setAttribute('aria-pressed', String(on));

// ---- setup ----
let instagramReady = localStorage.getItem('ig-ready') === '1';
function setReady(yes) {
  instagramReady = yes;
  localStorage.setItem('ig-ready', yes ? '1' : '0');
  $('dry').hidden = yes;
}
$('gh-link').href = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
  name: 'BISCUIT Poster app', description: 'Schedules Instagram posts from my phone', target_name: REPO.split('/')[0], expires_in: '365',
  actions: 'write', contents: 'write', issues: 'write', secrets: 'write',
})}`;

function showSetup(step) {
  $('home').hidden = true;
  $('ideas').hidden = true;
  $('setup').hidden = false;
  $('step2').hidden = step < 2;
  $('step1').classList.toggle('done', step === 2);
  $('ig-skip').textContent = instagramReady ? 'Back to posts' : 'Do this later';
  if (step === 2) $('step2').scrollIntoView(); else window.scrollTo(0, 0);
}
function showHome() {
  $('setup').hidden = true;
  $('ideas').hidden = true;
  $('home').hidden = false;
  $('dry').hidden = instagramReady;
  window.scrollTo(0, 0);
  refresh();
}
async function checkSecrets() {
  const { secrets } = await github('GET', '/actions/secrets?per_page=100');
  setReady(secrets.some((s) => s.name === 'IG_ACCESS_TOKEN'));
}

$('gh-save').onclick = () => busy($('gh-save'), 'Checking…', async () => {
  const old = localStorage.getItem(KEY);
  const key = $('gh-key').value.trim();
  if (!key) throw new Error('Paste your GitHub key first.');
  localStorage.setItem(KEY, key);
  try {
    await github('GET', '/issues?per_page=1');
    await checkSecrets();
  } catch (err) {
    if (old) localStorage.setItem(KEY, old); else localStorage.removeItem(KEY);
    throw err.status === 401 ? new Error('GitHub doesn’t know this key. Copy the whole key and paste it again.') : err;
  }
  $('gh-key').value = '';
  if (instagramReady) showHome(); else showSetup(2);
}, 'setup-msg');

let answer = null;
window.onInstagram = (text) => answer && answer(text);
$('ig-save').onclick = () => busy($('ig-save'), 'Checking…', async () => {
  const token = $('ig-key').value.trim();
  if (!token) throw new Error('Paste your Instagram token first.');
  const text = await new Promise((resolve) => { answer = resolve; window.Native.checkInstagram(token); });
  let me = {};
  try { me = JSON.parse(text); } catch (e) { /* handled below */ }
  if (me.offline) throw new Error('No connection. Check your internet and try again.');
  if (!me.username) throw new Error(`Instagram refused this token${me.error && me.error.message ? `: ${me.error.message}` : '.'} Generate a new one and paste all of it.`);
  if (me.user_id) await setSecret('IG_USER_ID', String(me.user_id));
  await setSecret('IG_ACCESS_TOKEN', token);
  $('ig-key').value = '';
  setReady(true);
  showHome();
  say('msg', `Connected as @${me.username}. You’re ready to post.`, true);
}, 'setup-msg');
$('ig-skip').onclick = showHome;
$('open-setup').onclick = () => { say('setup-msg', ''); showSetup(2); };
$('dry-connect').onclick = () => showSetup(2);

// ---- composer ----
let items = []; // { file, video, preview, url? }
let story = false;
let later = false;
let mayExist = false; // a send was cut off, so the post may already be queued

$('add').onclick = () => $('files').click();
$('files').onchange = () => {
  say('msg', '');
  for (const file of $('files').files) {
    const video = file.type.startsWith('video/');
    if (!video && !file.type.startsWith('image/')) { say('msg', `${file.name} isn’t a photo or video.`); continue; }
    if (video && !/mp4|quicktime/.test(file.type)) { say('msg', `${file.name} isn’t an MP4 or MOV video. Instagram only takes those.`); continue; }
    if (video && file.size > MAX_VIDEO) { say('msg', `${file.name} is ${Math.round(file.size / 1048576)} MB. Videos can be up to 40 MB.`); continue; }
    items.push({ file, video, preview: URL.createObjectURL(file) });
  }
  $('files').value = '';
  if (items.length > 10) { items = items.slice(0, 10); say('msg', 'Instagram allows up to 10 photos and videos in one post, so I kept the first 10.'); }
  drawMedia();
};
function drawMedia() {
  mayExist = false;
  fill('media', items.map((it, i) => {
    const box = document.createElement('div');
    box.className = 'item';
    const view = document.createElement(it.video ? 'video' : 'img');
    view.src = it.preview;
    if (it.video) { view.muted = true; view.preload = 'metadata'; } else view.alt = `Photo ${i + 1}`;
    const x = document.createElement('button');
    x.setAttribute('aria-label', `Remove item ${i + 1}`);
    x.append(Object.assign(document.createElement('span'), { textContent: '×' }));
    x.onclick = () => { URL.revokeObjectURL(it.preview); items.splice(i, 1); drawMedia(); };
    box.append(view, x);
    return box;
  }));
  $('add').textContent = items.length ? 'Add more' : 'Add photos or a video';
  $('add').hidden = items.length >= 10 || (story && items.length >= 1);
}

function setStory(on) {
  story = on;
  pressed('to-feed', !on);
  pressed('to-story', on);
  $('caption-box').hidden = on; // Instagram's API has no captions for Stories
  for (const it of items) delete it.url; // the crop differs
  drawMedia();
}
$('to-feed').onclick = () => setStory(false);
$('to-story').onclick = () => setStory(true);

const pad = (n) => String(n).padStart(2, '0');
const localInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
function setLater(on) {
  later = on;
  pressed('at-now', !on);
  pressed('at-later', on);
  $('when-box').hidden = !on;
  $('send').textContent = on ? 'Schedule post' : 'Post now';
  if (on && !(new Date($('when').value) > new Date())) {
    const d = new Date(Date.now() + 3600000);
    d.setMinutes(0);
    d.setHours(d.getHours() + 1);
    $('when').value = localInput(d);
  }
  $('when').min = localInput(new Date());
}
$('at-now').onclick = () => setLater(false);
$('at-later').onclick = () => setLater(true);

const LIMITS = [
  [(c) => c.length, 2200, 'characters'],
  [(c) => (c.match(/#[\p{L}\p{N}_]+/gu) || []).length, 30, 'hashtags'],
  [(c) => (c.match(/(^|\s)@[\w.]+/g) || []).length, 20, '@mentions'],
];
const overLimit = () => LIMITS.find(([count, max]) => count($('caption').value) > max);
function drawCount() {
  const c = $('caption').value;
  localStorage.setItem('draft', c);
  const over = overLimit();
  $('count').textContent = over ? `Too many ${over[2]}: ${over[0](c)} of ${over[1]}` : `${c.length} of 2200`;
  $('count').classList.toggle('over', Boolean(over));
}
$('caption').oninput = drawCount;

// Instagram takes JPEG only, and feed shapes between 4:5 and 1.91:1. Rather than refuse a photo,
// convert it and fill the missing edges with a blurred copy. Carousels follow the first photo.
const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('This phone can’t open one of the photos. Save it as a JPEG and add it again.'));
  img.src = src;
});
async function toJpeg(it, shape) {
  const img = await loadImage(it.preview);
  const own = img.naturalWidth / img.naturalHeight;
  const ratio = shape || own;
  let w = Math.min(1440, Math.max(img.naturalWidth, img.naturalHeight * ratio));
  let h = w / ratio;
  if (h > 1920) { h = 1920; w = h * ratio; }
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  const draw = (k) => { const dw = img.naturalWidth * k; const dh = img.naturalHeight * k; g.drawImage(img, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh); };
  const kx = c.width / img.naturalWidth;
  const ky = c.height / img.naturalHeight;
  if (Math.abs(own / ratio - 1) > 0.01) { g.filter = 'blur(40px)'; draw(Math.max(kx, ky) * 1.15); g.filter = 'none'; }
  draw(Math.min(kx, ky));
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('A photo is too large for this phone to convert.'))), 'image/jpeg', 0.92));
}
async function feedShape() {
  if (story || items[0].video) return null;
  const img = await loadImage(items[0].preview);
  return Math.min(1.91, Math.max(0.8, img.naturalWidth / img.naturalHeight));
}

const readBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = () => reject(new Error('Couldn’t read one of the files. Add it again.'));
  r.readAsDataURL(blob);
});
async function ensureBranch() {
  try {
    await github('GET', `/git/ref/heads/${MEDIA_BRANCH}`);
  } catch (err) {
    if (err.status !== 404) throw err;
    const main = await github('GET', '/git/ref/heads/main');
    await github('POST', '/git/refs', { ref: `refs/heads/${MEDIA_BRANCH}`, sha: main.object.sha });
  }
}
async function upload(it, shape, onProgress) {
  const blob = it.video ? it.file : await toJpeg(it, story ? null : shape || clampOwn(await loadImage(it.preview)));
  const ext = it.video ? (/quicktime/.test(it.file.type) ? 'mov' : 'mp4') : 'jpg';
  const name = `media/${[...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')}.${ext}`;
  // Built as a Blob so a large video isn't copied into yet another string.
  const body = new Blob([`{"message":"Add media","branch":"${MEDIA_BRANCH}","content":"`, await readBase64(blob), '"}'], { type: 'application/json' });
  await github('PUT', `/contents/${name}`, body, onProgress);
  it.url = RAW + name;
}
const clampOwn = (img) => Math.min(1.91, Math.max(0.8, img.naturalWidth / img.naturalHeight));

function whenText() {
  if (!later) return 'now';
  const d = new Date($('when').value);
  const off = -d.getTimezoneOffset();
  return `${localInput(d).replace('T', ' ')} ${off < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}
function issueBody() {
  const field = (label, value) => `### ${label}\n\n${value || '_No response_'}`;
  return [
    field('Where should it go?', story ? 'Story' : 'Feed (photo, Reel or carousel)'),
    field('When should it go live?', whenText()),
    field('Time zone', ''),
    field('Photos or videos', items.map((it) => it.url).join('\n')),
    field('Caption', story ? '' : $('caption').value.trim()),
  ].join('\n\n');
}

$('send').onclick = () => busy($('send'), 'Getting ready…', async () => {
  if (!items.length) throw new Error('Add a photo or video first.');
  if (story && items.length > 1) throw new Error('A Story takes one photo or video. Remove the others.');
  if (!story && overLimit()) throw new Error(`The caption has too many ${overLimit()[2]}.`);
  if (later && !(new Date($('when').value) > new Date())) throw new Error('Pick a time that’s still ahead.');
  $('send').dataset.progress = '1';
  const label = $('send');
  await ensureBranch();
  const shape = await feedShape();
  for (const [i, it] of items.entries()) {
    if (it.url) continue; // uploaded before an interrupted attempt
    const show = (p) => { label.textContent = `Uploading ${items.length > 1 ? `${i + 1} of ${items.length}, ` : ''}${Math.round(p * 100)}%`; };
    show(0);
    await upload(it, shape, show);
  }
  label.textContent = 'Almost done…';
  let post = null;
  if (mayExist) { // never queue the same post twice
    post = (await loadPosts()).find((p) => (p.body || '').includes(items[0].url));
  }
  if (!post) {
    const first = $('caption').value.trim().split('\n')[0].slice(0, 50);
    mayExist = true;
    try {
      post = await github('POST', '/issues', { title: `Instagram: ${(!story && first) || (story ? 'Story' : 'post')}`, body: issueBody(), labels: ['instagram'] });
    } catch (err) {
      if (err.status && err.status < 500) mayExist = false;
      throw err;
    }
  }
  const text = later ? `Scheduled for ${niceTime(new Date($('when').value))}. You can close the app.` : 'Sent. It should be live in a few minutes. You can close the app.';
  posts = [post, ...posts.filter((p) => p.number !== post.number)];
  for (const it of items) URL.revokeObjectURL(it.preview);
  items = [];
  drawMedia();
  $('caption').value = '';
  drawCount();
  setTimeout(() => setLater(later));
  drawPosts();
  say('msg', instagramReady ? text : 'Queued. It will be checked, but not published until you connect Instagram.', true);
}, 'msg');

// ---- your posts ----
let posts = [];
const notes = {}; // latest scheduler comment, by issue number and edit time
const loadPosts = () => github('GET', '/issues?state=all&labels=instagram&per_page=30').then((all) => all.filter((p) => !p.pull_request));

function niceTime(d) {
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const away = Math.round((day(d) - day(new Date())) / 86400000);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const date = { 0: 'today', 1: 'tomorrow', '-1': 'yesterday' }[away] || d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  return `${date}, ${time}`;
}
function read(post) {
  const body = (post.body || '').replace(/\r\n/g, '\n');
  const field = (label, end) => { const m = body.split(`### ${label}\n\n`)[1]; const v = m === undefined ? '' : (end ? m.split(`\n\n### ${end}`)[0] : m).trim(); return v === '_No response_' ? '' : v; };
  const when = field('When should it go live?', 'Time zone');
  const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)\s*([+-]\d\d:\d\d)?$/.exec(when);
  return {
    caption: field('Caption') || (/story/i.test(field('Where should it go?', 'When')) ? 'Story' : post.title.replace(/^Instagram: /, '')),
    at: m ? new Date(`${m[1]}T${m[2]}:00${m[3] || ''}`) : new Date(post.created_at),
    media: (/https:\/\/[^\s)<>"'\]]+/.exec(field('Photos or videos', 'Caption')) || [''])[0],
    labels: post.labels.map((l) => l.name),
  };
}
const noteKey = (p) => `${p.number}:${p.updated_at}`;
function status(post, p) {
  const note = notes[noteKey(post)] || '';
  const plain = note.replace(/<!--.*?-->/g, '').replace(/[*`❌⚠️✅]/gu, '').trim();
  if (p.labels.includes('published')) return { text: `Posted ${niceTime(new Date(post.closed_at || post.updated_at))}`, kind: 'good', link: (/https:\/\/www\.instagram\.com\/\S+/.exec(note) || [])[0] };
  if (p.labels.includes('failed')) return { text: plain ? plain.split('\n\n')[0] : 'Couldn’t post this.', kind: 'bad', retry: true, cancel: true };
  if (p.labels.includes('publishing')) return { text: 'Posting now…' };
  // Only complaints about the post itself; an old "refused" comment is moot once retried.
  if (/biscuit:(invalid|media):/.test(note)) return { text: plain.replace(/\n\n(Edit|Fix)[\s\S]*$/, ''), kind: 'bad', cancel: true };
  if (p.labels.includes('dry-run-ok')) return { text: 'Checked and ready. It posts once you connect Instagram.', cancel: true };
  return { text: p.at > new Date() ? `Scheduled for ${niceTime(p.at)}` : 'Going out in a few minutes', cancel: true };
}
function drawPosts() {
  const shown = posts.filter((p) => p.state === 'open' || p.labels.some((l) => l.name === 'published'));
  $('empty').hidden = shown.length > 0;
  fill('list', shown.map((post) => {
    const p = read(post);
    const s = status(post, p);
    const li = document.createElement('li');
    const video = /\.(mp4|mov)$/i.test(p.media);
    const thumb = document.createElement(video || !p.media.startsWith(RAW) ? 'div' : 'img');
    thumb.className = 'thumb';
    if (thumb.tagName === 'IMG') { thumb.src = p.media; thumb.alt = ''; } else thumb.textContent = video ? 'Video' : 'Post';
    const box = document.createElement('div');
    box.className = 'body';
    const cap = Object.assign(document.createElement('p'), { className: 'cap', textContent: p.caption });
    const state = Object.assign(document.createElement('p'), { className: `state ${s.kind || ''}`, textContent: s.text });
    const acts = Object.assign(document.createElement('div'), { className: 'acts' });
    if (s.link) acts.append(Object.assign(document.createElement('a'), { href: s.link, textContent: 'View on Instagram' }));
    if (s.retry) acts.append(action('Try again', () => github('DELETE', `/issues/${post.number}/labels/failed`)));
    if (s.cancel) acts.append(action('Cancel post', () => github('PATCH', `/issues/${post.number}`, { state: 'closed', state_reason: 'not_planned' }), 'Tap again to cancel'));
    box.append(cap, state, acts);
    li.append(thumb, box);
    return li;
  }));
}
function action(label, run, confirm) {
  const b = Object.assign(document.createElement('button'), { textContent: label });
  let sure = !confirm;
  b.onclick = async () => {
    if (!sure) { sure = true; b.textContent = confirm; return; }
    b.disabled = true;
    try { await run(); } catch (err) { say('msg', err.message); }
    refresh();
  };
  return b;
}

let refreshing = false;
async function refresh() {
  if (refreshing || $('home').hidden || !localStorage.getItem(KEY)) return;
  refreshing = true;
  try {
    const fresh = await loadPosts();
    const needNote = fresh.filter((p) => {
      const l = p.labels.map((x) => x.name);
      return !(noteKey(p) in notes) && p.comments > 0 && (l.includes('failed') || l.includes('published') || (p.state === 'open' && !l.includes('dry-run-ok')));
    });
    await Promise.all(needNote.map(async (p) => {
      const all = await github('GET', `/issues/${p.number}/comments?per_page=100`);
      const bot = all.filter((c) => c.user && c.user.login === 'github-actions[bot]');
      notes[noteKey(p)] = bot.length ? bot[bot.length - 1].body : '';
    }));
    const changed = JSON.stringify(fresh.map(noteKey)) !== JSON.stringify(posts.map(noteKey));
    posts = fresh;
    if (changed || !$('list').querySelector('button:focus')) drawPosts();
  } catch (err) {
    if (err.status === 401) { showSetup(1); say('setup-msg', err.message); }
    else if (!posts.length) say('msg', err.message);
  } finally {
    refreshing = false;
  }
}

// ---- prompt maker (all offline) ----
// It also opens before any account is connected, so "back" goes to wherever you came from.
const leave = () => (localStorage.getItem(KEY) ? showHome() : showSetup(1));
let ref = null; // { src, look, madeAs, place, seen: [{ word, on }] }
for (const [id, all] of [['style', Ideas.STYLES], ['mood', Ideas.MOODS]]) $(id).append(...Object.entries(all).map(([value, x]) => new Option(x.name, value)));
const wish = () => ({ ...ref, labels: ref.seen.filter((x) => x.on).map((x) => x.word), subject: $('subject').value.trim(), style: $('style').value, mood: $('mood').value });
const attempt = (work) => async () => { say('ideas-msg', ''); try { await work(); } catch (err) { say('ideas-msg', err.message); } };

const waiting = {}; // answers still to come, so a slow one never lands on the next picture
let asked = 0;
window.onSeen = (id, text) => { if (waiting[id]) waiting[id](text); delete waiting[id]; };
// Asks the phone's recognition model what is in the picture. Finding nothing is fine.
function recognise(img) {
  const k = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(32, Math.round(img.naturalWidth * k));
  c.height = Math.max(32, Math.round(img.naturalHeight * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((resolve) => {
    const id = ++asked;
    waiting[id] = (text) => resolve(text ? JSON.parse(text) : { things: [] });
    setTimeout(() => window.onSeen(id, ''), 120000); // the first picture also loads the model
    window.Native.describe(id, c.toDataURL('image/jpeg', 0.9).split(',')[1]);
  });
}
// The words it saw, as buttons: tap to use one or leave it out.
function drawSeen() {
  $('seen').textContent = ref.seen.length ? 'What I see. Tap a word to add or remove it.' : 'I can read its colours and light, but not what’s in it. Add a few words below.';
  fill('words', ref.seen.map((x) => {
    const b = document.createElement('button');
    b.textContent = x.word;
    b.setAttribute('aria-pressed', x.on);
    b.onclick = () => { x.on = !x.on; b.setAttribute('aria-pressed', x.on); if (!$('results').hidden) newPrompt(); };
    return b;
  }));
}
async function useImage(src) {
  $('results').hidden = true;
  fill('words', []);
  $('seen').textContent = 'Reading your image…';
  ref = null;
  try {
    const img = await loadImage(src);
    $('ref').src = src;
    $('ref').hidden = false;
    $('ref-pick').textContent = 'Choose another image';
    const turn = (useImage.turn = (useImage.turn || 0) + 1);
    const { things, style, place } = await recognise(img);
    if (turn !== useImage.turn) return; // another picture was chosen meanwhile
    const best = things.length ? things[0][1] : 0;
    ref = { src, look: Ideas.read(img), madeAs: style, place, seen: things.map(([word, score], i) => ({ word, on: i === 0 || (i < 4 && score >= 0.27 && best - score <= 0.04) })) };
    drawSeen();
  } catch (err) {
    $('seen').textContent = '';
    throw err;
  }
}
const openIdeas = attempt(async () => {
  $('home').hidden = true;
  $('setup').hidden = true;
  $('ideas').hidden = false;
  window.scrollTo(0, 0);
  const it = items.find((x) => !x.video); // start from the photo already in the post
  if (it && !ref) await useImage(it.preview);
});
$('ref-pick').onclick = () => $('ref-file').click();
$('ref-file').onchange = attempt(async () => {
  const [file] = $('ref-file').files;
  $('ref-file').value = '';
  if (file) await useImage(URL.createObjectURL(file));
});
const newPrompt = () => { $('out-prompt').textContent = Ideas.prompt(wish()); };
const newCaption = () => { $('out-caption').textContent = Ideas.caption(wish()); };
$('open-ideas').onclick = openIdeas;
$('setup-ideas').onclick = openIdeas;
$('ideas-back').onclick = () => leave();
$('make').onclick = attempt(async () => {
  if (!ref) throw new Error('Choose an image first.');
  newPrompt();
  newCaption();
  $('out-tags').textContent = Ideas.hashtags(wish());
  $('results').hidden = false;
  $('results').scrollIntoView();
});
$('new-caption').onclick = newCaption;
function flash(id, text) {
  const b = $(id);
  const before = b.dataset.label || (b.dataset.label = b.textContent);
  b.textContent = text;
  setTimeout(() => { b.textContent = before; }, 1500);
}
$('copy-prompt').onclick = () => { window.Native.copy($('out-prompt').textContent); flash('copy-prompt', 'Copied'); };
$('use-caption').onclick = () => {
  const old = $('caption').value;
  const tags = (old.match(/(?:#[\p{L}\p{N}_]+\s*)+$/u) || [''])[0].trim(); // keep hashtags already added
  $('caption').value = $('out-caption').textContent + (tags ? `\n\n${tags}` : '');
  drawCount();
  flash('use-caption', 'Added');
};
$('use-tags').onclick = () => {
  const now = $('caption').value.trim();
  const tags = $('out-tags').textContent;
  if (!now.includes(tags)) $('caption').value = now ? `${now}\n\n${tags}` : tags;
  drawCount();
  flash('use-tags', 'Added');
};

$('shop-now').onclick = async () => {
  $('shop-now').disabled = true;
  $('shop-msg').textContent = '';
  try {
    await github('POST', '/actions/workflows/instagram-scheduler.yml/dispatches', { ref: 'main' });
    $('shop-msg').textContent = 'Checking your shop. New wallpapers show up below in a minute or two.';
  } catch (err) {
    $('shop-msg').textContent = err.message;
  } finally {
    $('shop-now').disabled = false;
  }
};
window.onAppResume = refresh;
window.onAppBack = () => {
  if (!$('home').hidden) return false;
  if ($('ideas').hidden && !localStorage.getItem(KEY)) return false;
  leave();
  return true;
};
setInterval(() => { if (!document.hidden) refresh(); }, 30000);

$('caption').value = localStorage.getItem('draft') || '';
drawCount();
if (localStorage.getItem(KEY)) { showHome(); checkSecrets().catch(() => {}); } else showSetup(1);
