// Preloaded by the entry-point test: replaces fetch with a tiny GitHub + Instagram.
const issue = { number: 1, state: 'open', updated_at: '1', author_association: 'OWNER', user: { login: 'owner' }, labels: [{ name: 'instagram' }], body: process.env.BODY };
const comments = [];

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  const method = init.method ?? 'GET';
  const path = url.pathname;
  console.log(`${method} ${url.host}${path}`);
  const json = (data, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), { status });

  if (url.host === 'api.github.com') {
    const body = init.body ? JSON.parse(init.body) : null;
    if (path.endsWith('/enable') || path.endsWith('/dispatches')) return json(null, 204);
    if (path.endsWith('/issues')) return json(issue.state === 'open' ? [issue] : []);
    if (path.endsWith('/comments')) { if (body) comments.push(body); return json(comments); }
    if (path.endsWith('/labels')) { issue.labels.push(...body.labels.map((name) => ({ name }))); return json(issue.labels); }
    if (method === 'DELETE') { issue.labels = issue.labels.filter((l) => !path.endsWith(`/${l.name}`)); return json(issue.labels); }
    if (method === 'PATCH') Object.assign(issue, body);
    return json(issue);
  }
  if (url.host === 'graph.instagram.com') {
    if (path.endsWith('/refresh_access_token')) return json({ access_token: 'SECRET2', expires_in: 5184000 });
    if (path.endsWith('/me')) return json({ username: 'biscuit' });
    return json({ id: '99', status_code: 'FINISHED', permalink: 'https://www.instagram.com/p/x/' });
  }
  return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), { status: 206 });
};
