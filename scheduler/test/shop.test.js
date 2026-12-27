import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queueNewWallpapers, issueFor, captionFor } from '../lib/shop.js';
import { postFromIssue, runQueue } from '../lib/github-runner.js';

const NOW = Date.parse('2026-12-28T10:00:00Z');
const config = { url: 'https://shop.example', since: '2026-12-27T10:00:00Z' };
const item = (n, extra = {}) => ({ id: `prod_${n}`, title: `Art ${n}`, description: '', price: 29, imageUrl: `/images/img_${n}.webp`, device: 'pc', hasFile: true, createdAt: NOW - 3600_000 + n, ...extra });

function world(list, posts = []) {
  const files = [];
  return {
    files, posts,
    fetchImpl: async (url) => (url.pathname === '/api/products' ? { ok: true, json: async () => list } : { ok: !url.pathname.includes('img_9'), status: 404, arrayBuffer: async () => new ArrayBuffer(4) }),
    github: {
      recentPosts: async () => posts,
      saveMedia: async (path) => { files.push(path); return `https://raw.example/${path}`; },
      createIssue: async (i) => posts.push(i),
    },
  };
}
const run = (w, now = NOW) => queueNewWallpapers({ ...w, config, now, toJpeg: async (b) => b, log: {} });

test('shop: a new wallpaper is queued once, and becomes a valid post', async () => {
  const w = world([item(2), item(1)]);
  assert.equal(await run(w), 2);
  assert.deepEqual(w.posts.map((p) => p.title), ['Shop: Art 1', 'Shop: Art 2'], 'oldest first');
  assert.equal(await run(w), 0, 'never twice');
  const p = postFromIssue(w.posts[0], { now: NOW });
  assert.ok(p.ok, p.errors.join());
  assert.equal(p.post.media[0].url, 'https://raw.example/shop/prod_1.jpg');
  assert.match(p.post.caption, /^Art 1\n\nGet it for your PC at shop\.example\n\n#wallpaper #desktopwallpaper/);
});

test('shop: old, unfinished and odd items are left alone; one bad picture does not stop the rest', async () => {
  const w = world([item(1, { createdAt: Date.parse('2026-12-25T00:00:00Z') }), item(2, { hasFile: false }), item(3, { imageUrl: 'https://evil.example/x.webp' }), item(9), item(5)]);
  assert.equal(await run(w), 1);
  assert.equal(w.posts[0].title, 'Shop: Art 5');
  const late = world([item(1)]);
  assert.equal(await run(late, NOW + 4 * 86_400_000), 0, 'connecting Instagram late does not post old ones');
  await assert.rejects(run({ ...w, fetchImpl: async () => ({ ok: false, status: 503 }) }), /503/);
  assert.match(captionFor(item(1, { price: 0, device: 'both', description: 'Moon.' }), config.url), /Moon\.\n\nFree for your phone and PC/);
});

test('shop: only this repository’s own bot is trusted to queue', async () => {
  const made = { ...issueFor(item(1), 'https://raw.example/a.jpg', config.url), number: 1, state: 'open', labels: [{ name: 'instagram' }], author_association: 'NONE' };
  for (const [user, published] of [[{ login: 'github-actions[bot]', type: 'Bot' }, 1], [{ login: 'other[bot]', type: 'Bot' }, 0], [{ login: 'github-actions[bot]', type: 'User' }, 0]]) {
    const issue = { ...made, user };
    const none = async () => {};
    const github = { issue: async () => issue, comments: async () => [], comment: none, addLabels: none, removeLabel: none, close: none };
    const s = await runQueue({ github, issues: [issue], client: { publish: async () => ({ id: 'x' }) }, now: () => NOW, log: {}, fetchImpl: async () => ({ ok: true, status: 200, url: 'https://raw.example/a.jpg', headers: new Map(), arrayBuffer: async () => new Uint8Array([255, 216, 255, 224]).buffer }) });
    assert.equal(s.published, published, `${user.login} ${user.type}`);
  }
});
