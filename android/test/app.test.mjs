// Runs the app's interface in Chromium against a fake GitHub, and feeds what it
// creates to the real scheduler code. Needs playwright: node --test test/app.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { postFromIssue } from '../../scheduler/lib/github-runner.js';
import { sniffKind } from '../../scheduler/lib/issue-post.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const nacl = require('../app/assets/nacl-fast.min.js');
const blake2b = new Function(`${readFileSync(new URL('../app/assets/blake2b.js', import.meta.url))}; return blake2b;`)();

const out = join(mkdtempSync(join(tmpdir(), 'app-')), 'index.html');
execFileSync(process.execPath, [fileURLToPath(new URL('../bundle.mjs', import.meta.url)), out]);
const html = readFileSync(out, 'utf8');
let browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser.close());

async function open({ key = true, secrets = ['IG_ACCESS_TOKEN'], issues = [], comments = {} } = {}) {
  const hub = { box: nacl.box.keyPair(), secrets: {}, names: [...secrets], files: {}, issues, comments, branch: false, calls: [], fail: null };
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, timezoneId: 'Asia/Kolkata', locale: 'en-IN' });
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.route('**/*', async (route) => {
    const r = route.request();
    const url = new URL(r.url());
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': '*' };
    const json = (data, status = 200) => route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(data) });
    if (url.host === 'biscuit-poster.app') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.host === 'raw.githubusercontent.com') { const f = hub.files[url.pathname.split('/instagram-media/')[1]]; return f ? route.fulfill({ contentType: 'image/jpeg', body: f }) : route.fulfill({ status: 404 }); }
    assert.equal(url.host, 'api.github.com');
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const path = url.pathname.replace('/repos/YukeshWorks/Biscuit-collection', '');
    const call = `${r.method()} ${path}`;
    hub.calls.push(call);
    if (r.headers().authorization !== 'Bearer good') return json({ message: 'Bad credentials' }, 401);
    if (hub.fail && hub.fail.test(call)) { const after = hub.after; hub.fail = null; if (after) after(r.postDataJSON()); return route.abort(); }
    const body = r.method() === 'GET' ? null : r.postDataJSON();
    const n = Number((/^\/issues\/(\d+)/.exec(path) || [])[1]);
    const one = hub.issues.find((i) => i.number === n);
    if (call === 'GET /actions/secrets') return json({ secrets: hub.names.map((name) => ({ name })) });
    if (call === 'GET /actions/secrets/public-key') return json({ key_id: 'K', key: Buffer.from(hub.box.publicKey).toString('base64') });
    if (call.startsWith('PUT /actions/secrets/')) { const name = path.split('/').pop(); hub.names.push(name); hub.secrets[name] = body; return json(null, 201); }
    if (call.startsWith('GET /git/ref/heads/instagram-media')) return hub.branch ? json({}) : json({ message: 'Not Found' }, 404);
    if (call === 'GET /git/ref/heads/main') return json({ object: { sha: 'abc' } });
    if (call === 'POST /git/refs') { assert.equal(body.ref, 'refs/heads/instagram-media'); hub.branch = true; return json({}, 201); }
    if (call.startsWith('PUT /contents/')) { assert.ok(hub.branch); assert.equal(body.branch, 'instagram-media'); hub.files[path.slice('/contents/'.length)] = Buffer.from(body.content, 'base64'); return json({}, 201); }
    if (call === 'POST /issues') return json(hub.create(body), 201);
    if (call === 'GET /issues') return json(hub.issues);
    if (path.endsWith('/comments')) return json((hub.comments[n] || []).map((b) => ({ body: b, user: { login: 'github-actions[bot]' } })));
    if (call.startsWith('DELETE')) { one.labels = one.labels.filter((l) => l.name !== path.split('/').pop()); one.updated_at += '1'; return json([]); }
    if (r.method() === 'PATCH') { Object.assign(one, body); one.updated_at += '1'; return json(one); }
    return json({ message: `unexpected ${call}` }, 500);
  });
  hub.create = (b) => { const i = { ...b, number: 100 + hub.issues.length, state: 'open', comments: 0, created_at: new Date().toISOString(), updated_at: '1', author_association: 'OWNER', labels: b.labels.map((name) => ({ name })) }; hub.issues.unshift(i); return i; };
  await page.addInitScript(({ key }) => {
    if (key) localStorage.setItem('gh-key', 'good');
    window.Native = { checkInstagram: (t) => setTimeout(() => window.onInstagram(t === 'IGgood' ? '{"user_id":"178","username":"biscuit"}' : '{"error":{"message":"Invalid OAuth access token"}}')) };
  }, { key });
  await page.goto('https://biscuit-poster.app/');
  return { page, hub };
}
// A real picture made in the page, so any format and shape can be tested.
async function picture(page, w, h, type = 'image/png') {
  const data = await page.evaluate(([w, h, type]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#c2408f'; g.fillRect(0, 0, w, h); g.fillStyle = '#40c2b0'; g.fillRect(w / 4, h / 4, w / 2, h / 2); return c.toDataURL(type); }, [w, h, type]);
  return { name: `a.${type.split('/')[1]}`, mimeType: type, buffer: Buffer.from(data.split(',')[1], 'base64') };
}
function jpegSize(b) { for (let i = 2; i < b.length;) { if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); } return null; }
const sent = (page) => page.waitForFunction(() => document.querySelector('#msg.ok:not([hidden])'));

test('first run: wrong key explained, then both accounts connect and secrets decrypt', async () => {
  const { page, hub } = await open({ key: false, secrets: [] });
  await page.fill('#gh-key', 'nope');
  await page.click('#gh-save');
  await page.waitForSelector('#setup-msg:not([hidden])');
  assert.match(await page.textContent('#setup-msg'), /doesn’t know this key/);
  await page.fill('#gh-key', ' good ');
  await page.click('#gh-save');
  await page.waitForSelector('#step2:not([hidden])');
  await page.fill('#ig-key', 'bad');
  await page.click('#ig-save');
  await page.waitForFunction(() => /Invalid OAuth/.test(document.getElementById('setup-msg').textContent));
  await page.fill('#ig-key', 'IGgood');
  await page.click('#ig-save');
  await sent(page);
  const open1 = ({ encrypted_value, key_id }) => {
    assert.equal(key_id, 'K');
    const raw = new Uint8Array(Buffer.from(encrypted_value, 'base64'));
    const epk = raw.slice(0, 32);
    const nonce = blake2b(new Uint8Array([...epk, ...hub.box.publicKey]), null, 24);
    return Buffer.from(nacl.box.open(raw.slice(32), nonce, epk, hub.box.secretKey)).toString();
  };
  assert.equal(open1(hub.secrets.IG_ACCESS_TOKEN), 'IGgood');
  assert.equal(open1(hub.secrets.IG_USER_ID), '178');
  assert.ok(await page.isHidden('#dry'));
  assert.deepEqual(page.errors, []);
});

test('schedules a carousel: PNGs become JPEGs in one allowed shape, and the scheduler accepts the post', async () => {
  const { page, hub } = await open();
  await page.setInputFiles('#files', [await picture(page, 600, 1200), await picture(page, 1000, 500, 'image/webp')]);
  await page.fill('#caption', 'Night sky\n### not a heading\n#biscuitart');
  await page.click('#at-later');
  await page.fill('#when', '2099-01-02T18:30');
  await page.click('#send');
  await sent(page);
  const files = Object.values(hub.files);
  assert.equal(files.length, 2);
  for (const f of files) { assert.equal(sniffKind(f).kind, 'image'); const [w, h] = jpegSize(f); assert.ok(Math.abs(w / h - 0.8) < 0.01, `${w}x${h}`); }
  const p = postFromIssue(hub.issues[0]);
  assert.ok(p.ok, p.errors.join());
  assert.equal(new Date(p.ts).toISOString(), '2099-01-02T13:00:00.000Z');
  assert.equal(p.post.mediaType, 'CAROUSEL');
  assert.equal(p.post.caption, 'Night sky\n### not a heading\n#biscuitart');
  assert.deepEqual(hub.issues[0].labels, [{ name: 'instagram' }]);
  assert.match(await page.textContent('#list .state'), /Scheduled for/);
  assert.equal(await page.inputValue('#caption'), '');
  assert.deepEqual(page.errors, []);
});

test('Story and video now', async () => {
  const { page, hub } = await open();
  await page.click('#to-story');
  assert.ok(await page.isHidden('#caption-box'));
  await page.setInputFiles('#files', { name: 'v.mp4', mimeType: 'video/mp4', buffer: Buffer.from('\0\0\0\x18ftypisom1234') });
  await page.click('#send');
  await sent(page);
  const p = postFromIssue(hub.issues[0]);
  assert.ok(p.ok, p.errors.join());
  assert.equal(p.post.mediaType, 'STORIES');
  assert.match(p.post.media[0].url, /\.mp4$/);
  assert.deepEqual(Object.values(hub.files)[0].toString(), '\0\0\0\x18ftypisom1234');
});

test('connection lost after sending: retry does not queue it twice', async () => {
  const { page, hub } = await open();
  await page.setInputFiles('#files', await picture(page, 500, 500));
  hub.fail = /^POST \/issues$/;
  hub.after = (b) => hub.create(b); // GitHub got it, the phone never heard back
  await page.click('#send');
  await page.waitForFunction(() => /No connection/.test(document.getElementById('msg').textContent));
  assert.equal(await page.textContent('#send'), 'Post now');
  await page.click('#send');
  await sent(page);
  assert.equal(hub.issues.length, 1);
  assert.equal(Object.keys(hub.files).length, 1, 'photo not uploaded again');
});

test('mistakes are caught before anything is sent', async () => {
  const { page, hub } = await open();
  const says = async (re) => { await page.click('#send'); await page.waitForFunction((s) => new RegExp(s).test(document.getElementById('msg').textContent), re.source); };
  await says(/Add a photo/);
  await page.setInputFiles('#files', [await picture(page, 50, 50), await picture(page, 50, 50)]);
  await page.fill('#caption', '#a '.repeat(31));
  await says(/too many hashtags/);
  await page.fill('#caption', '');
  await page.click('#to-story');
  await says(/A Story takes one/);
  await page.click('#to-feed');
  await page.click('#at-later');
  await page.fill('#when', '2020-01-01T10:00');
  await says(/still ahead/);
  assert.ok(!hub.calls.some((c) => /^(POST|PUT)/.test(c)));
});

test('post list: states, reasons, retry, cancel', async () => {
  const mk = (number, labels, extra = {}) => ({ number, title: `Instagram: p${number}`, body: `### When should it go live?\n\n2099-01-01 10:00 +05:30\n\n### Time zone\n\n_No response_\n\n### Caption\n\np${number}`, state: 'open', comments: 1, created_at: '2026-01-01T00:00:00Z', updated_at: '1', labels: ['instagram', ...labels].map((name) => ({ name })), ...extra });
  const { page, hub } = await open({
    issues: [mk(1, []), mk(2, ['failed']), mk(3, ['published'], { state: 'closed', closed_at: '2026-01-02T00:00:00Z' }), mk(4, [], { state: 'closed' }), mk(5, [])],
    comments: { 5: ['<!-- biscuit:media:abc -->❌ I couldn’t use the media:\n\n- Item 1 is a PNG.\n\nEdit the issue to fix it'], 2: ['❌ Instagram refused this post: Bad ratio\n\nFix the problem'], 3: ['✅ Published to Instagram: https://www.instagram.com/p/x/'] },
  });
  await page.waitForFunction(() => document.querySelectorAll('#list li').length === 4);
  const text = await page.innerText('#list');
  assert.match(text, /Instagram refused this post: Bad ratio/);
  assert.match(text, /Item 1 is a PNG/);
  assert.doesNotMatch(text, /biscuit:|Edit the issue/);
  assert.equal(await page.getAttribute('#list a', 'href'), 'https://www.instagram.com/p/x/');
  await page.click('text=Try again');
  await page.waitForFunction(() => !/refused/.test(document.getElementById('list').innerText));
  await page.locator('#list li', { hasText: 'p1' }).getByText('Cancel post').click();
  assert.equal(hub.issues[0].state, 'open', 'needs a second tap');
  await page.getByText('Tap again to cancel').click();
  await page.waitForFunction(() => document.querySelectorAll('#list li').length === 3);
  assert.equal(hub.issues[0].state, 'closed');
  assert.deepEqual(page.errors, []);
});

test('no sideways scrolling and big enough buttons on a small phone', async () => {
  for (const key of [true, false]) {
    const { page } = await open({ key });
    await page.setViewportSize({ width: 320, height: 640 });
    if (process.env.SHOTS) {
      await page.setViewportSize({ width: 390, height: 844 });
      if (key) { await page.setInputFiles('#files', [await picture(page, 900, 900), await picture(page, 600, 900)]); await page.fill('#caption', 'Night sky over the hills #biscuitart'); await page.click('#at-later'); await page.click('#send'); await sent(page); await page.setInputFiles('#files', [await picture(page, 900, 900)]); await page.fill('#caption', 'Golden hour'); }
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${process.env.SHOTS}/${key ? 'home' : 'setup'}.png`, fullPage: true });
      await page.setViewportSize({ width: 320, height: 640 });
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const small = await page.$$eval('button, a.btn, input:not([type=file])', (all) => all.filter((e) => e.offsetParent && !e.classList.contains('link') && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML));
    assert.deepEqual(small, []);
  }
});
