// carrot shop. Bindings: CARROT_DB (D1), CARROT_KV (profile, images, paid files).
// Secrets: ADMIN_PASSWORD, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET
import { PAGE } from './page.js';

const enc = new TextEncoder();
const IMAGES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MB = 1024 * 1024;
const json = (d, status = 200, h = {}) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...h } });
const fail = (error, status = 400) => json({ error }, status);
const html = s => new Response(s, { headers: { 'Content-Type': 'text/html;charset=UTF-8', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' } });
const newId = p => p + '_' + crypto.randomUUID().replace(/-/g, '');
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function hmac(secret, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
async function isAdmin(req, env) {
  const m = (req.headers.get('Cookie') || '').match(/(?:^|; )carrot_session=(\d+)\.([0-9a-f]+)/);
  return !!(m && env.ADMIN_PASSWORD && +m[1] > Date.now() && same(m[2], await hmac(env.ADMIN_PASSWORD, 'session:' + m[1])));
}
const cookie = (v, age) => ({ 'Set-Cookie': `carrot_session=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}` });
const downloadToken = (env, orderId) => hmac(env.RAZORPAY_KEY_SECRET + env.ADMIN_PASSWORD, 'download:' + orderId);

async function profile(env) {
  const s = JSON.parse((await env.CARROT_KV.get('profile')) || '{}');
  const c = await env.CARROT_DB.prepare("SELECT COUNT(*) AS c FROM orders WHERE status = 'paid'").first();
  return { name: s.name || 'carrot', bio: s.bio ?? 'Welcome! Support my work below.', contact: s.contact || '', bannerUrl: s.bannerUrl || '', avatarUrl: s.avatarUrl || '', supporters: c?.c || 0 };
}
const product = r => ({ id: r.id, title: r.title, description: r.description, price: r.price_paise / 100, imageUrl: r.image_key ? '/images/' + r.image_key : '', hasFile: !!r.file_key });

async function saveProduct(env, body, old) {
  const title = String(body.title ?? old?.title ?? '').trim().slice(0, 120);
  const price = Number(body.price ?? old?.price_paise / 100);
  if (!title) return fail('Title is required');
  if (!Number.isFinite(price) || price < 1 || price > 100000) return fail('Price must be between 1 and 100000');
  const description = String(body.description ?? old?.description ?? '').slice(0, 2000);
  const image = body.imageKey ?? old?.image_key ?? null;
  const file = body.fileKey ?? old?.file_key ?? null;
  const fileName = body.fileName ? String(body.fileName).slice(0, 150) : old?.file_name ?? null;
  if (image && !/^img_\w+\.(png|jpg|webp)$/.test(image)) return fail('Bad image');
  if (file && !/^file_\w+$/.test(file)) return fail('Bad file');
  const id = old?.id || newId('prod'), now = Date.now(), paise = Math.round(price * 100);
  if (old) await env.CARROT_DB.prepare('UPDATE products SET title=?, description=?, price_paise=?, image_key=?, file_key=?, file_name=?, updated_at=? WHERE id=?').bind(title, description, paise, image, file, fileName, now, id).run();
  else await env.CARROT_DB.prepare('INSERT INTO products (id,title,description,price_paise,image_key,file_key,file_name,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(id, title, description, paise, image, file, fileName, now, now).run();
  return json({ id });
}

// Only a pending or failed order can become paid.
const markPaid = (env, id, paymentId) => env.CARROT_DB.prepare("UPDATE orders SET status='paid', razorpay_payment_id=?, updated_at=? WHERE id=? AND status IN ('pending','failed')").bind(paymentId, Date.now(), id).run();
const logEvent = (env, orderId, type, raw) => env.CARROT_DB.prepare('INSERT INTO payment_events (id,order_id,event_type,raw_payload,received_at) VALUES (?,?,?,?,?)').bind(newId('pe'), orderId, type, raw.slice(0, 8000), Date.now()).run();

async function route(req, env) {
  const url = new URL(req.url), p = url.pathname, m = req.method, db = env.CARROT_DB;
  const payReady = !!(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.ADMIN_PASSWORD);

  if (m === 'GET' && p === '/') return html(PAGE);
  if (m === 'GET' && p === '/policies') {
    const s = await profile(env);
    return html(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Policies</title><body style="font:16px/1.6 system-ui;max-width:640px;margin:auto;padding:20px"><h1>${esc(s.name)}: terms and refunds</h1><p>Products are digital downloads for personal use. Do not resell or redistribute them.</p><p>Tips are voluntary and non-refundable. If a paid file is missing, broken or charged twice, contact us within 7 days for a replacement or refund.</p><p>Payments are processed by Razorpay. We store order and payment records, not card or UPI details.</p><p>Contact: ${esc(s.contact || 'not yet provided')}</p><p><a href="/">Back to shop</a></p>`);
  }
  const img = p.match(/^\/images\/(img_\w+\.(?:png|jpg|webp))$/);
  if (m === 'GET' && img) {
    const { value, metadata } = await env.CARROT_KV.getWithMetadata(img[1], 'arrayBuffer');
    if (!value) return new Response('Not found', { status: 404 });
    return new Response(value, { headers: { 'Content-Type': metadata.type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable' } });
  }
  const dl = p.match(/^\/download\/(ord_\w+)$/);
  if (m === 'GET' && dl) {
    if (!payReady || !same(url.searchParams.get('t'), await downloadToken(env, dl[1]))) return fail('Invalid link', 403);
    const o = await db.prepare("SELECT file_key, file_name FROM orders WHERE id=? AND status='paid'").bind(dl[1]).first();
    const value = o?.file_key && await env.CARROT_KV.get(o.file_key, 'arrayBuffer');
    if (!value) return fail('File not available', 404);
    return new Response(value, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(o.file_name || 'download')}` } });
  }

  if (m === 'POST' && p === '/api/payments/webhook') {
    if (!env.RAZORPAY_WEBHOOK_SECRET) return fail('Webhook not configured', 503);
    const raw = await req.text();
    if (!same(req.headers.get('X-Razorpay-Signature'), await hmac(env.RAZORPAY_WEBHOOK_SECRET, raw))) return fail('Invalid signature');
    const body = JSON.parse(raw), e = body.payload?.payment?.entity || {};
    const o = e.order_id && await db.prepare('SELECT * FROM orders WHERE razorpay_order_id=?').bind(e.order_id).first();
    if (o && body.event === 'payment.captured' && e.amount === o.amount_paise) await markPaid(env, o.id, e.id);
    if (o && body.event === 'payment.failed') await db.prepare("UPDATE orders SET status='failed', updated_at=? WHERE id=? AND status='pending'").bind(Date.now(), o.id).run();
    await logEvent(env, o?.id || '', String(body.event || 'unknown'), raw);
    return json({ ok: true });
  }

  // Every other state change must come from this site.
  if (m !== 'GET' && req.headers.get('Origin') !== url.origin) return fail('Bad origin', 403);
  const admin = await isAdmin(req, env);

  if (m === 'POST' && p === '/api/login') {
    const ip = await hmac('login', req.headers.get('CF-Connecting-IP') || 'unknown');
    const n = await db.prepare('SELECT COUNT(*) AS c FROM login_attempts WHERE ip_bucket=? AND attempted_at>?').bind(ip, Date.now() - 900000).first();
    if (n.c >= 5) return fail('Too many attempts. Try again in 15 minutes.', 429);
    const { password } = await req.json();
    if (!env.ADMIN_PASSWORD || !same(password, env.ADMIN_PASSWORD)) {
      await db.prepare('INSERT INTO login_attempts (id,ip_bucket,attempted_at) VALUES (?,?,?)').bind(newId('la'), ip, Date.now()).run();
      return fail('Wrong password', 401);
    }
    const exp = Date.now() + 7 * 86400000;
    return json({ ok: true }, 200, cookie(exp + '.' + await hmac(env.ADMIN_PASSWORD, 'session:' + exp), 604800));
  }
  if (m === 'POST' && p === '/api/logout') return json({ ok: true }, 200, cookie('', 0));
  if (m === 'GET' && p === '/api/me') return json({ isAdmin: admin });
  if (m === 'GET' && p === '/api/profile') return json(await profile(env));
  if (m === 'GET' && p === '/api/products') return json((await db.prepare('SELECT * FROM products ORDER BY created_at DESC').all()).results.map(product));

  if (m === 'POST' && p === '/api/orders') {
    if (!payReady) return fail('Payments are not set up yet.', 503);
    const b = await req.json();
    let amount, item = null;
    if (b.kind === 'item') {
      item = await db.prepare('SELECT * FROM products WHERE id=?').bind(String(b.productId)).first();
      if (!item) return fail('Product not found');
      if (!item.file_key) return fail('This item is not ready for sale yet.');
      amount = item.price_paise;
    } else amount = Math.round(Number(b.amount) * 100);
    if (!(amount >= 100 && amount <= 10000000)) return fail('Invalid amount');
    const id = newId('ord');
    const r = await fetch('https://api.razorpay.com/v1/orders', { method: 'POST', headers: { Authorization: 'Basic ' + btoa(env.RAZORPAY_KEY_ID + ':' + env.RAZORPAY_KEY_SECRET), 'Content-Type': 'application/json' }, body: JSON.stringify({ amount, currency: 'INR', receipt: id.slice(0, 40) }) });
    if (!r.ok) return fail('Could not start payment. Try again shortly.', 502);
    const rp = await r.json(), now = Date.now();
    await db.prepare("INSERT INTO orders (id,kind,product_id,product_title_snapshot,amount_paise,currency,status,razorpay_order_id,file_key,file_name,created_at,updated_at) VALUES (?,?,?,?,?,'INR','pending',?,?,?,?,?)")
      .bind(id, item ? 'item' : 'tip', item?.id ?? null, item?.title ?? null, amount, rp.id, item?.file_key ?? null, item?.file_name ?? null, now, now).run();
    return json({ orderId: id, razorpayOrderId: rp.id, amountPaise: amount, keyId: env.RAZORPAY_KEY_ID });
  }
  if (m === 'POST' && p === '/api/payments/verify') {
    if (!payReady) return fail('Payments are not set up yet.', 503);
    const b = await req.json();
    const o = await db.prepare('SELECT * FROM orders WHERE id=?').bind(String(b.orderId)).first();
    if (!o) return fail('Order not found', 404);
    // Signature is checked against the Razorpay order stored for THIS order, never the one sent by the browser.
    if (!same(b.razorpay_signature, await hmac(env.RAZORPAY_KEY_SECRET, o.razorpay_order_id + '|' + b.razorpay_payment_id))) return fail('Signature mismatch');
    await markPaid(env, o.id, String(b.razorpay_payment_id));
    const now = await db.prepare('SELECT status FROM orders WHERE id=?').bind(o.id).first();
    if (now.status !== 'paid') return fail('Order is not payable');
    await logEvent(env, o.id, 'client_verified', JSON.stringify(b));
    return json({ ok: true, downloadUrl: o.file_key ? `/download/${o.id}?t=${await downloadToken(env, o.id)}` : null });
  }

  if (!admin) return fail('Forbidden', 403);
  if (m === 'GET' && p === '/api/orders') return json((await db.prepare('SELECT * FROM orders ORDER BY created_at DESC LIMIT 100').all()).results.map(r => ({ title: r.product_title_snapshot, amount: r.amount_paise / 100, status: r.status, createdAt: r.created_at })));
  if (m === 'PUT' && p === '/api/profile') {
    const b = await req.json(), s = await profile(env); delete s.supporters;
    for (const [k, max] of [['name', 60], ['bio', 1000], ['contact', 120], ['bannerUrl', 200], ['avatarUrl', 200]]) if (typeof b[k] === 'string') s[k] = b[k].slice(0, max);
    await env.CARROT_KV.put('profile', JSON.stringify(s)); return json({ ok: true });
  }
  if (m === 'POST' && p === '/api/upload') {
    const isPublic = url.searchParams.get('kind') === 'public', type = req.headers.get('Content-Type');
    const limit = (isPublic ? 5 : 20) * MB;
    if (isPublic && !IMAGES[type]) return fail('Use a PNG, JPG or WebP image');
    if (+req.headers.get('Content-Length') > limit) return fail('File too large');
    const bytes = await req.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > limit) return fail('File empty or too large');
    const key = isPublic ? newId('img') + '.' + IMAGES[type] : newId('file');
    await env.CARROT_KV.put(key, bytes, { metadata: { type: isPublic ? type : 'application/octet-stream' } });
    return json({ key, url: isPublic ? '/images/' + key : null });
  }
  if (m === 'POST' && p === '/api/products') return saveProduct(env, await req.json());
  const pm = p.match(/^\/api\/products\/(\w+)$/);
  if (pm && (m === 'PUT' || m === 'DELETE')) {
    const old = await db.prepare('SELECT * FROM products WHERE id=?').bind(pm[1]).first();
    if (!old) return fail('Not found', 404);
    if (m === 'PUT') return saveProduct(env, await req.json(), old);
    await db.prepare('DELETE FROM products WHERE id=?').bind(old.id).run(); // files stay for past buyers
    return json({ ok: true });
  }
  return fail('Not found', 404);
}

export default {
  async fetch(req, env) {
    try { return await route(req, env); }
    catch (e) { console.error(e); return fail('Server error', 500); }
  }
};
