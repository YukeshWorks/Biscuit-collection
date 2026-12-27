// Posts new wallpapers from the Carrot shop to Instagram. It only reads the shop's public list and
// its public, watermarked previews; the paid files are never touched.
// Each new wallpaper becomes a queued issue, so it is published, logged and retried like any other post.
import { LABELS } from './issue-post.js';

const DAY = 86_400_000;
const mark = (id) => `<!-- shop:${id} -->`;
const host = (url) => new URL(url).host;

export function captionFor(p, shopUrl) {
  const device = { pc: 'PC', mobile: 'phone' }[p.device] ?? 'phone and PC';
  const lines = [p.title, p.description, `${p.price > 0 ? 'Get it' : 'Free'} for your ${device} at ${host(shopUrl)}`];
  const tags = ['#wallpaper', { pc: '#desktopwallpaper', mobile: '#phonewallpaper' }[p.device], '#digitalart', '#wallpapers'];
  return `${lines.map((l) => String(l ?? '').trim()).filter(Boolean).join('\n\n').slice(0, 2000)}\n\n${tags.filter(Boolean).join(' ')}`;
}

export function issueFor(p, imageUrl, shopUrl) {
  const field = (label, value) => `### ${label}\n\n${value}`;
  return {
    title: `Shop: ${p.title}`.slice(0, 200),
    labels: ['instagram'],
    body: [mark(p.id), field(LABELS.placement, 'Feed (photo, Reel or carousel)'), field(LABELS.when, 'now'), field(LABELS.timezone, '_No response_'), field(LABELS.media, imageUrl), field(LABELS.caption, captionFor(p, shopUrl))].join('\n\n'),
  };
}

// config: { url, since }. Only wallpapers added after `since`, and in the last 3 days, are queued, so
// switching this on (or connecting Instagram late) never floods the account with old ones.
export async function queueNewWallpapers({ github, config, toJpeg, fetchImpl = globalThis.fetch, now = Date.now(), log = console, max = 5 }) {
  const get = async (path) => {
    const res = await fetchImpl(new URL(path, config.url), { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`the shop answered ${res.status}`);
    return res;
  };
  const list = await (await get('/api/products?sort=new')).json();
  if (!Array.isArray(list)) throw new Error('the shop list has a new format');
  const from = Math.max(Date.parse(config.since), now - 3 * DAY);
  const fresh = list
    .filter((p) => /^\w+$/.test(p.id) && p.title && p.createdAt > from && p.hasFile !== false && /^\/images\/img_\w+\.(webp|png|jpg)$/.test(p.imageUrl))
    .sort((a, b) => a.createdAt - b.createdAt);
  if (!fresh.length) return 0;
  const known = (await github.recentPosts(new Date(from).toISOString())).map((i) => i.body ?? '').join('\n');
  let queued = 0;
  for (const p of fresh.filter((x) => !known.includes(mark(x.id))).slice(0, max)) {
    try {
      const jpeg = await toJpeg(Buffer.from(await (await get(p.imageUrl)).arrayBuffer()));
      const url = await github.saveMedia(`shop/${p.id}.jpg`, jpeg);
      await github.createIssue(issueFor(p, url, config.url));
      queued++;
      log.info?.(`Shop: queued "${p.title}"`);
    } catch (err) { // try this one again next run
      log.warn?.(`Shop: couldn’t queue "${p.title}": ${err.message}`);
    }
  }
  return queued;
}

// Instagram takes JPEG only, in shapes from 4:5 to 1.91:1. Taller or wider pictures are shown whole
// on a blurred copy of themselves.
export async function toInstagramJpeg(sharp, input) {
  const { width, height } = await sharp(input).metadata();
  const ratio = width / height;
  const jpeg = (s) => s.flatten({ background: '#000' }).jpeg({ quality: 92 }).toBuffer();
  if (ratio >= 0.8 && ratio <= 1.91) return jpeg(sharp(input).resize({ width: 1440, withoutEnlargement: true }));
  const [w, h] = ratio < 0.8 ? [1080, 1350] : [1080, 566];
  const front = await sharp(input).resize(w, h, { fit: 'inside' }).toBuffer();
  return jpeg(sharp(await sharp(input).resize(w, h, { fit: 'cover' }).blur(30).modulate({ brightness: 0.6 }).toBuffer()).composite([{ input: front }]));
}
