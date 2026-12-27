import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseIssueForm, parseWhen, zonedTimeToUtc, extractUrls, sniffKind, resolveMedia, LABELS } from '../lib/issue-post.js';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInstagramClient } from '../lib/instagram.js';
import { postFromIssue, runQueue, watchQueue, createGitHubApi } from '../lib/github-runner.js';

const body = ({ placement = 'Feed (photo, Reel or carousel)', when = '2026-11-20 18:30', tz = '_No response_', media, caption = 'Night sky ✨ #biscuitart' } = {}) => `### Where should it go?

${placement}

### When should it go live?

${when}

### Time zone

${tz}

### Photos or videos

${media ?? '![sky](https://github.com/user-attachments/assets/aaa)\r\n\r\nhttps://github.com/user-attachments/assets/bbb'}

### Caption

${caption}`;

test('issue form labels match the template file', async () => {
  const yml = await readFile(new URL('../../.github/ISSUE_TEMPLATE/instagram-post.yml', import.meta.url), 'utf8');
  for (const label of Object.values(LABELS)) assert.ok(yml.includes(`label: ${label}`), `template has "${label}"`);
});

test('parseIssueForm reads every field and treats _No response_ as empty', () => {
  const f = parseIssueForm(body());
  assert.equal(f.placement, 'Feed (photo, Reel or carousel)');
  assert.equal(f.when, '2026-11-20 18:30');
  assert.equal(f.timezone, '');
  assert.equal(f.caption, 'Night sky ✨ #biscuitart');
  assert.deepEqual(extractUrls(f.media), ['https://github.com/user-attachments/assets/aaa', 'https://github.com/user-attachments/assets/bbb']);
});

test('times: zones, DST, offsets, now, bad input', () => {
  assert.equal(new Date(zonedTimeToUtc(2026, 11, 20, 18, 30, 'Asia/Kolkata')).toISOString(), '2026-11-20T13:00:00.000Z');
  assert.equal(new Date(zonedTimeToUtc(2026, 7, 1, 9, 0, 'Europe/London')).toISOString(), '2026-07-01T08:00:00.000Z', 'BST');
  assert.equal(new Date(zonedTimeToUtc(2026, 1, 1, 9, 0, 'Europe/London')).toISOString(), '2026-01-01T09:00:00.000Z', 'GMT');
  assert.equal(new Date(zonedTimeToUtc(2026, 3, 8, 12, 0, 'America/New_York')).toISOString(), '2026-03-08T16:00:00.000Z', 'after DST starts');
  assert.equal(new Date(parseWhen('2026-11-20 18:30 +05:30', 'UTC').ts).toISOString(), '2026-11-20T13:00:00.000Z');
  assert.equal(new Date(parseWhen('2026-11-20T18:30Z', 'Asia/Kolkata').ts).toISOString(), '2026-11-20T18:30:00.000Z');
  assert.equal(parseWhen('NOW', 'UTC', 123).ts, 123);
  assert.ok(parseWhen('tomorrow', 'UTC').error);
  assert.ok(parseWhen('2026-13-01 10:00', 'UTC').error);
});

test('sniffKind recognises JPEG/MP4 and explains PNG/HEIC/WebP', () => {
  assert.equal(sniffKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0])).kind, 'image');
  assert.equal(sniffKind(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom')])).kind, 'video');
  assert.match(sniffKind(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypheic')])).error, /HEIC/);
  assert.match(sniffKind(Buffer.from([0x89, 0x50, 0x4e, 0x47])).error, /PNG/);
  assert.match(sniffKind(Buffer.from('RIFF0000WEBP')).error, /WebP/);
});

test('resolveMedia follows redirects and returns the final URL', async () => {
  const fetchImpl = async () => ({ ok: true, status: 206, url: 'https://objects.example/signed.jpg?sig=1', arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xdb]).buffer });
  assert.deepEqual(await resolveMedia('https://github.com/user-attachments/assets/aaa', fetchImpl), { kind: 'image', url: 'https://objects.example/signed.jpg?sig=1' });
  const missing = await resolveMedia('https://x', async () => ({ ok: false, status: 404 }));
  assert.match(missing.error, /404/);
});

test('postFromIssue derives type and validates', () => {
  const p = postFromIssue({ body: body({ tz: 'Asia/Kolkata' }) });
  assert.ok(p.ok, p.errors.join());
  assert.equal(p.post.mediaType, 'CAROUSEL');
  assert.equal(new Date(p.ts).toISOString(), '2026-11-20T13:00:00.000Z');
  const story = postFromIssue({ body: body({ placement: 'Story', media: 'https://a.example/1.jpg' }) });
  assert.equal(story.post.mediaType, 'STORIES');
  assert.equal(story.post.caption, '');
  const bad = postFromIssue({ body: body({ when: 'soon', tz: 'Mars/Base', media: '' }) });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 3);
});

// ---- runQueue with fake GitHub + Instagram ----
function fakeGitHub(issues) {
  const log = [];
  const comments = new Map();
  return {
    log,
    async openQueuedIssues() { return issues.filter((i) => i.state !== 'closed'); },
    async issue(n) { return structuredClone(issues.find((i) => i.number === n)); },
    async comments(n) { return comments.get(n) ?? []; },
    async comment(n, b) { log.push(['comment', n, b]); comments.set(n, [...(comments.get(n) ?? []), { body: b }]); },
    async addLabels(n, l) { log.push(['add', n, ...l]); const i = issues.find((x) => x.number === n); i.labels.push(...l.map((name) => ({ name }))); },
    async removeLabel(n, l) { log.push(['remove', n, l]); const i = issues.find((x) => x.number === n); i.labels = i.labels.filter((x) => x.name !== l); },
    async close(n) { log.push(['close', n]); issues.find((x) => x.number === n).state = 'closed'; },
  };
}
const issue = (number, b, extra = {}) => ({ number, body: b, author_association: 'OWNER', user: { login: 'owner' }, labels: [{ name: 'instagram' }], state: 'open', ...extra });
const jpegFetch = async (url) => ({ ok: true, status: 206, url: `${url}?signed`, arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer });
const quiet = { info() {}, warn() {} };

test('runQueue: publishes due posts, waits for future ones, ignores strangers', async () => {
  const now = Date.parse('2026-11-20T14:00:00Z');
  const issues = [
    issue(1, body({ tz: 'Asia/Kolkata' })), // 13:00Z, due
    issue(2, body({ when: '2026-11-21 09:00', tz: 'UTC' })), // future
    issue(3, body({ when: 'now' }), { author_association: 'NONE', user: { login: 'stranger' } }),
  ];
  const gh = fakeGitHub(issues);
  const published = [];
  const client = { async publish(p) { published.push(p); return { id: 'M1', permalink: 'https://www.instagram.com/p/M1/' }; } };
  const s = await runQueue({ github: gh, client, dryRun: false, now: () => now, fetchImpl: jpegFetch, log: quiet });
  assert.deepEqual(s, { published: 1, failed: 0, waiting: 1, invalid: 0, skipped: 1, dry: 0 });
  assert.equal(published.length, 1);
  assert.equal(published[0].mediaType, 'CAROUSEL');
  assert.ok(published[0].media.every((m) => m.url.endsWith('?signed') && m.kind === 'image'));
  assert.equal(issues[0].state, 'closed');
  assert.ok(gh.log.some(([t, n, b]) => t === 'comment' && n === 1 && b.includes('https://www.instagram.com/p/M1/')));
  assert.ok(gh.log.some(([t, n, b]) => t === 'comment' && n === 2 && b.includes('📅 Scheduled')));
  assert.ok(!gh.log.some(([, n]) => n === 3), 'stranger issue untouched');

  // Second run: no duplicate "scheduled" comment.
  const before = gh.log.length;
  await runQueue({ github: gh, client, dryRun: false, now: () => now, fetchImpl: jpegFetch, log: quiet });
  assert.equal(gh.log.length, before);
});

test('runQueue: failure labels the issue and is not retried until the label is removed', async () => {
  const issues = [issue(5, body({ when: 'now', media: 'https://a.example/x.jpg' }))];
  const gh = fakeGitHub(issues);
  let calls = 0;
  const client = { async publish() { calls++; throw new Error('Invalid OAuth access token'); } };
  const s = await runQueue({ github: gh, client, dryRun: false, fetchImpl: jpegFetch, log: quiet });
  assert.equal(s.failed, 1);
  assert.ok(issues[0].labels.some((l) => l.name === 'failed'));
  assert.ok(!issues[0].labels.some((l) => l.name === 'publishing'));
  await runQueue({ github: gh, client, dryRun: false, fetchImpl: jpegFetch, log: quiet });
  assert.equal(calls, 1, 'not retried while labelled failed');
});

test('runQueue: interrupted publish is flagged, not repeated', async () => {
  const issues = [issue(6, body({ when: 'now' }), { labels: [{ name: 'instagram' }, { name: 'publishing' }] })];
  const gh = fakeGitHub(issues);
  const client = { async publish() { throw new Error('should not be called'); } };
  await runQueue({ github: gh, client, dryRun: false, fetchImpl: jpegFetch, log: quiet });
  assert.ok(issues[0].labels.some((l) => l.name === 'failed'));
  assert.ok(gh.log.some(([t, , b]) => t === 'comment' && /may or may not be on Instagram/.test(b)));
});

test('runQueue: dry run checks once and keeps the issue open; bad media gets one clear comment', async () => {
  const pngFetch = async (url) => ({ ok: true, status: 200, url, arrayBuffer: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer });
  const issues = [issue(7, body({ when: 'now', media: 'https://a.example/x.jpg' })), issue(8, body({ when: 'now', media: 'https://a.example/y.png' }))];
  const gh = fakeGitHub(issues);
  const fetchImpl = (u) => (u.endsWith('.png') ? pngFetch(u) : jpegFetch(u));
  const s1 = await runQueue({ github: gh, client: null, dryRun: true, fetchImpl, log: quiet });
  assert.equal(s1.dry, 1);
  assert.equal(s1.invalid, 1);
  assert.equal(issues[0].state, 'open');
  assert.ok(gh.log.some(([t, n, b]) => t === 'comment' && n === 8 && /PNG/.test(b)));
  const count = gh.log.length;
  await runQueue({ github: gh, client: null, dryRun: true, fetchImpl, log: quiet });
  assert.equal(gh.log.length, count, 'no repeated comments');
});

test('parsing: captions may contain ### lines; impossible dates are refused', () => {
  assert.equal(parseIssueForm(body({ caption: 'One\n### Two\nThree' })).caption, 'One\n### Two\nThree');
  assert.ok(parseWhen('2026-02-31 10:00', 'UTC').error);
  assert.ok(parseWhen('2028-02-29 10:00', 'UTC').ts);
});

test('resolveMedia: refuses photos over 8 MB and retries brief outages', async () => {
  const bytes = async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer;
  const big = await resolveMedia('https://x/a.jpg', async () => ({ ok: true, status: 206, headers: new Headers({ 'content-range': 'bytes 0-31/9437184' }), arrayBuffer: bytes }));
  assert.match(big.error, /9\.0 MB/);
  let n = 0;
  const ok = await resolveMedia('https://x/a.jpg', async () => (++n < 3 ? { ok: false, status: 503 } : { ok: true, status: 206, url: 'https://x/a.jpg', arrayBuffer: bytes }), async () => {});
  assert.equal(ok.kind, 'image');
});

const ok = { async publish() { ok.calls++; return { id: 'M', permalink: 'https://www.instagram.com/p/M/' }; }, calls: 0 };
const one = (extra) => [issue(1, body({ when: 'now', media: 'https://a.example/x.jpg' }), extra)];
const run = (gh, client, extra = {}) => runQueue({ github: gh, client, dryRun: false, fetchImpl: jpegFetch, log: quiet, ...extra });

test('never twice: reopened, or live but GitHub failed afterwards, or a stale issue list', async () => {
  ok.calls = 0;
  await run(fakeGitHub(one({ labels: [{ name: 'instagram' }, { name: 'published' }] })), ok);
  assert.equal(ok.calls, 0, 'reopened issue');

  const issues = one();
  const stale = structuredClone(issues);
  const gh = fakeGitHub(issues);
  const comment = gh.comment;
  gh.comment = async () => { throw new Error('GitHub is down'); };
  await run(gh, ok);
  gh.comment = comment;
  assert.equal(ok.calls, 1);
  assert.ok(!issues[0].labels.some((l) => l.name === 'failed'), 'a live post is never called failed');
  await run(gh, ok);
  await run(gh, ok, { issues: stale });
  assert.equal(ok.calls, 1);
});

test('one broken issue does not hold up the others', async () => {
  ok.calls = 0;
  const gh = fakeGitHub([issue(1, body({ when: 'now' })), issue(2, body({ when: 'now' }))]);
  const comments = gh.comments;
  gh.comments = async (n) => { if (n === 1) throw new Error('boom'); return comments(n); };
  const s = await run(gh, ok);
  assert.deepEqual([s.published, s.failed], [1, 1]);
});

test('lost publish reply: asks Instagram, never resends', async () => {
  for (const [status, live] of [['PUBLISHED', true], ['FINISHED', false]]) {
    let sent = 0;
    const client = createInstagramClient({
      userId: 'me', accessToken: 'T', sleep: async () => {},
      fetchImpl: async (url, init) => {
        const json = (o) => ({ ok: true, status: 200, json: async () => o });
        if (url.pathname.endsWith('/media_publish')) { sent++; throw new Error('socket hang up'); }
        if (init.method === 'POST') return json({ id: 'C' });
        return json({ status_code: sent ? status : 'FINISHED' });
      },
    });
    const issues = one();
    const gh = fakeGitHub(issues);
    await run(gh, client);
    assert.equal(sent, 1);
    assert.equal(issues[0].state, live ? 'closed' : 'open');
    if (!live) assert.ok(gh.log.some(([t, , b]) => t === 'comment' && /may already be live/.test(b)));
  }
});

// A clock that only moves when the watcher sleeps.
function clock(iso) {
  let t = Date.parse(iso);
  return { now: () => t, sleep: async (ms) => { t += ms; }, set onSleep(f) { const s = this.sleep; this.sleep = async (ms) => { await s(ms); await f(t); }; } };
}
const watch = (gh, client, c, extra = {}) => watchQueue({ github: gh, client, dryRun: false, now: c.now, sleep: (ms) => c.sleep(ms), fetchImpl: jpegFetch, log: quiet, ...extra });

test('watchQueue: waits and publishes on the minute, including posts added while waiting', async () => {
  const c = clock('2026-11-20T10:00:00Z');
  const issues = [issue(1, body({ when: '2026-11-20 13:00', tz: 'UTC' }))];
  const gh = fakeGitHub(issues);
  const at = [];
  const client = { async publish() { at.push(new Date(c.now()).toISOString()); return { id: 'M' }; } };
  c.onSleep = (t) => { if (issues.length === 1 && t > Date.parse('2026-11-20T11:00:00Z')) issues.push(issue(2, body({ when: 'now' }))); };
  const r = await watch(gh, client, c);
  assert.deepEqual(at, ['2026-11-20T11:01:00.000Z', '2026-11-20T13:00:00.000Z']);
  assert.equal(r.again, false);
  assert.equal(r.summary.published, 2);
});

test('watchQueue: hands over when out of time, stops when nothing is near, survives GitHub outages', async () => {
  const far = await watch(fakeGitHub([issue(1, body({ when: '2026-11-25 10:00', tz: 'UTC' }))]), ok, clock('2026-11-20T10:00:00Z'));
  assert.equal(far.again, false);
  const c = clock('2026-11-20T10:00:00Z');
  const near = await watch(fakeGitHub([issue(1, body({ when: '2026-11-21 10:00', tz: 'UTC' }))]), ok, c);
  assert.equal(near.again, true);
  assert.equal(new Date(c.now()).toISOString(), '2026-11-20T15:30:00.000Z');

  ok.calls = 0;
  const gh = fakeGitHub(one());
  const addLabels = gh.addLabels;
  let n = 0;
  gh.addLabels = async (...a) => { if (++n === 1) throw new Error('502'); return addLabels(...a); };
  const s = await watch(gh, ok, clock('2026-11-20T10:00:00Z'));
  assert.equal(ok.calls, 1);
  assert.equal(s.summary.published, 1);
});

test('GitHub API: retries outages, not refusals', async () => {
  let n = 0;
  const api = (status) => createGitHubApi({ repo: 'a/b', token: 't', sleep: async () => {}, fetchImpl: async () => { n++; return { ok: false, status, json: async () => ({}) }; } });
  await assert.rejects(api(502).issue(1));
  assert.equal(n, 4);
  n = 0;
  await assert.rejects(api(403).issue(1));
  assert.equal(n, 1);
});

test('workflow entry point: publishes end to end, and dry run sends nothing', async () => {
  for (const token of ['SECRET', '']) {
    const r = spawnSync(process.execPath, ['--import', new URL('./fake-internet.js', import.meta.url).href, fileURLToPath(new URL('../github/run.mjs', import.meta.url))], {
      encoding: 'utf8', timeout: 20_000,
      env: { PATH: process.env.PATH, GITHUB_REPOSITORY: 'a/b', GITHUB_TOKEN: 'gh', GITHUB_EVENT_NAME: 'workflow_dispatch', IG_ACCESS_TOKEN: token, STATE_DIR: await mkdtemp(join(tmpdir(), 'ig-')), BODY: body({ when: 'now' }) },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(!r.stdout.includes('SECRET'));
    assert.match(r.stdout, /PUT .*instagram-scheduler\.yml\/enable/);
    if (token) {
      assert.match(r.stdout, /Connected to Instagram as @biscuit/);
      assert.equal(r.stdout.match(/media_publish/g).length, 1);
      assert.match(r.stdout, /"published":1/);
    } else {
      assert.ok(!r.stdout.includes('graph.instagram.com'));
      assert.match(r.stdout, /"dry":1/);
    }
  }
});
