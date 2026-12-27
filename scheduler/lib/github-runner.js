// Publishes Instagram posts described by GitHub issues (see .github/ISSUE_TEMPLATE/instagram-post.yml).
// Runs inside GitHub Actions on a schedule; GitHub's servers do the work, so no host is needed.
//
// Issue lifecycle (labels):
//   instagram        -> queued (added by the issue form)
//   publishing       -> a run is publishing it right now
//   failed           -> publishing failed; remove this label to try again
//   dry-run-ok       -> checked in dry run (no Instagram credentials yet); stays open for when you go live
//   published        -> done; the issue is closed with the Instagram link
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { parseIssueForm, parseWhen, extractUrls, resolveMedia, placementFrom, isValidTimeZone } from './issue-post.js';
import { validatePost } from './validate.js';

const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const L = { queue: 'instagram', publishing: 'publishing', failed: 'failed', dry: 'dry-run-ok', done: 'published' };

export function createGitHubApi({ repo, token, fetchImpl = globalThis.fetch, sleep = delay }) {
  // Retry brief outages, so a GitHub hiccup can't lose the record of a post that went live.
  async function gh(method, path, body) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await ghOnce(method, path, body);
      } catch (err) {
        if (attempt === 4 || (err.status && err.status < 500)) throw err;
        await sleep(1000 * 2 ** attempt);
      }
    }
  }
  async function ghOnce(method, path, body) {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'user-agent': 'biscuit-post-scheduler',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !(method === 'DELETE' && res.status === 404)) throw Object.assign(new Error(`GitHub API ${method} ${path}: ${res.status} ${data.message ?? ''}`), { status: res.status });
    return data;
  }
  return {
    async openQueuedIssues() {
      const out = [];
      for (let page = 1; page <= 10; page++) {
        const batch = await gh('GET', `/issues?state=open&labels=${L.queue}&per_page=100&page=${page}`);
        out.push(...batch.filter((i) => !i.pull_request));
        if (batch.length < 100) break;
      }
      return out;
    },
    issue: (n) => gh('GET', `/issues/${n}`),
    comments: (n) => gh('GET', `/issues/${n}/comments?per_page=100`),
    comment: (n, body) => gh('POST', `/issues/${n}/comments`, { body }),
    addLabels: (n, labels) => gh('POST', `/issues/${n}/labels`, { labels }),
    removeLabel: (n, label) => gh('DELETE', `/issues/${n}/labels/${encodeURIComponent(label)}`),
    close: (n) => gh('PATCH', `/issues/${n}`, { state: 'closed', state_reason: 'completed' }),
    // Queued and finished posts touched since a time, for spotting shop wallpapers already handled.
    async recentPosts(since) {
      const out = [];
      for (let page = 1; page <= 10; page++) {
        const batch = await gh('GET', `/issues?state=all&labels=${L.queue}&since=${since}&per_page=100&page=${page}`);
        out.push(...batch);
        if (batch.length < 100) break;
      }
      return out;
    },
    createIssue: (issue) => gh('POST', '/issues', issue),
    // Puts a file on the public media branch and returns the link Instagram downloads it from.
    async saveMedia(path, bytes) {
      const branch = 'instagram-media';
      try {
        await gh('GET', `/git/ref/heads/${branch}`);
      } catch (err) {
        if (err.status !== 404) throw err;
        const main = await gh('GET', '/git/ref/heads/main');
        await gh('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: main.object.sha });
      }
      const old = await gh('GET', `/contents/${path}?ref=${branch}`).catch((err) => { if (err.status !== 404) throw err; });
      const saved = await gh('PUT', `/contents/${path}`, { message: `Add ${path}`, branch, sha: old?.sha, content: Buffer.from(bytes).toString('base64') });
      return `https://raw.githubusercontent.com/${repo}/${saved.commit.sha}/${path}`;
    },
    // Start a fresh run of this workflow (GitHub ends any single job after 6 hours).
    dispatch: (workflow, ref) => gh('POST', `/actions/workflows/${workflow}/dispatches`, { ref }),
    // GitHub switches off scheduled workflows after 60 quiet days; re-enabling resets that.
    keepAlive: (workflow) => gh('PUT', `/actions/workflows/${workflow}/enable`),
  };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const hash = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 12);
const marker = (kind, h) => `<!-- biscuit:${kind}:${h} -->`;

function fmtTime(ts, timeZone) {
  const local = new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));
  return `${local} (${timeZone})`;
}

// Build a validated post from an issue, without touching the network.
export function postFromIssue(issue, { defaultTimeZone = 'UTC', now = Date.now() } = {}) {
  const f = parseIssueForm(issue.body);
  const errors = [];
  const timeZone = f.timezone?.trim() || defaultTimeZone;
  if (!isValidTimeZone(timeZone)) errors.push(`"${timeZone}" isn’t a time zone I know. Use a name like Asia/Kolkata or Europe/London.`);
  const when = parseWhen(f.when, isValidTimeZone(timeZone) ? timeZone : 'UTC', now);
  if (when.error) errors.push(when.error);
  const urls = extractUrls(f.media);
  if (!urls.length) errors.push('Add at least one photo or video: drag it into the “Photos or videos” box.');
  const placement = placementFrom(f.placement);
  const draft = {
    placement,
    media: urls.map((url) => ({ url })),
    caption: f.caption ?? '',
    publishAt: new Date(when.ts ?? now).toISOString(),
  };
  // Due posts are in the past by definition; validate limits, not "is it in the future".
  const v = validatePost(draft, { now: when.ts ?? now });
  if (urls.length) errors.push(...v.errors.filter((e) => !/publishAt/.test(e)));
  return { ok: errors.length === 0, errors, post: v.value, ts: when.ts ?? null, timeZone };
}

export async function runQueue({ github, client, dryRun, defaultTimeZone = 'UTC', now = () => Date.now(), fetchImpl = globalThis.fetch, log = console, issues, onError = () => {} }) {
  const summary = { published: 0, failed: 0, waiting: 0, invalid: 0, skipped: 0, dry: 0 };
  for (const issue of issues ?? await github.openQueuedIssues()) {
    try {
      await handleIssue(issue, { github, client, dryRun, defaultTimeZone, now, fetchImpl, log, summary });
    } catch (err) { // one bad issue must not hold up the others
      summary.failed++;
      log.warn?.(`#${issue.number}: ${err.message}`);
      onError(err);
    }
  }
  return summary;
}

// The owner and collaborators, plus this repository's own workflow (which queues shop wallpapers).
const trusted = (issue) => TRUSTED.has(issue.author_association) || (issue.user?.type === 'Bot' && issue.user.login === 'github-actions[bot]');
const labelsOf = (issue) => new Set(issue.labels.map((l) => (typeof l === 'string' ? l : l.name)));

async function handleIssue(issue, { github, client, dryRun, defaultTimeZone, now, fetchImpl, log, summary }) {
  const n = issue.number;
  let labels = labelsOf(issue);

  if (!trusted(issue)) {
    summary.skipped++;
    log.info?.(`#${n}: skipped, opened by @${issue.user?.login} (${issue.author_association}), who isn’t the owner or a collaborator`);
    return;
  }

  // About to act: the list can lag behind, so look at the issue as it is right now.
  const due = () => (postFromIssue(issue, { defaultTimeZone, now: now() }).ts ?? Infinity) <= now();
  if (labels.has(L.publishing) || due()) {
    issue = await github.issue(n);
    labels = labelsOf(issue);
    if (issue.state === 'closed' || !labels.has(L.queue)) { summary.skipped++; return; }
  }
  // Already live (for example, a reopened issue) or waiting for the owner: never post again.
  if (labels.has(L.done) || labels.has(L.failed)) { summary.skipped++; return; }

  if (labels.has(L.publishing)) {
    // A previous run stopped mid-publish. It may already be live: don't retry blindly.
    await github.addLabels(n, [L.failed]);
    await github.removeLabel(n, L.publishing);
    await github.comment(n, '⚠️ The last run stopped while publishing this post, so it may or may not be on Instagram. Check your profile. If it isn’t there, remove the **failed** label to try again.');
    summary.failed++;
    return;
  }

  const bodyHash = hash(issue.body);
  const parsed = postFromIssue(issue, { defaultTimeZone, now: now() });
  const comments = await github.comments(n);
  const said = (kind) => comments.some((c) => c.body?.includes(marker(kind, bodyHash)));

  if (!parsed.ok) {
    summary.invalid++;
    if (!said('invalid')) {
      await github.comment(n, `${marker('invalid', bodyHash)}❌ I can’t schedule this yet:\n\n${parsed.errors.map((e) => `- ${e}`).join('\n')}\n\nEdit the issue to fix it and I’ll check again.`);
    }
    return;
  }

  if (parsed.ts > now()) {
    summary.waiting++;
    if (!said('scheduled')) {
      const type = { IMAGE: 'Photo post', REELS: 'Reel', CAROUSEL: `Carousel (${parsed.post.media.length})`, STORIES: 'Story' }[parsed.post.mediaType];
      await github.comment(n, `${marker('scheduled', bodyHash)}📅 Scheduled: **${type}** for **${fmtTime(parsed.ts, parsed.timeZone)}**.${dryRun ? '\n\n🧪 Instagram isn’t connected yet (dry run), so I’ll only check it at that time. Add the `IG_ACCESS_TOKEN` secret to publish for real.' : '\n\nIt normally goes out within a minute or two of that time.'}\n\nEdit this issue to change it, or close it to cancel.`);
    }
    return;
  }

  if (dryRun && labels.has(L.dry)) { summary.dry++; return; }

  // Due: resolve and check every file first.
  const media = [];
  const problems = [];
  for (const [i, m] of parsed.post.media.entries()) {
    const r = await resolveMedia(m.url, fetchImpl);
    if (r.error) problems.push(`Item ${i + 1} ${r.error}`);
    else media.push(r);
  }
  const post = { ...parsed.post, media };
  if (!problems.length) {
    const v = validatePost({ ...post, publishAt: new Date(now()).toISOString() }, { now: now() });
    problems.push(...v.errors);
    post.mediaType = v.value.mediaType;
  }
  if (problems.length) {
    summary.invalid++;
    if (!said('media')) await github.comment(n, `${marker('media', bodyHash)}❌ I couldn’t use the media:\n\n${problems.map((e) => `- ${e}`).join('\n')}\n\nEdit the issue to fix it and I’ll try again.`);
    return;
  }

  if (dryRun) {
    await github.addLabels(n, [L.dry]);
    await github.comment(n, `🧪 Dry run: this **${post.mediaType.toLowerCase()}** is valid and would have been published now. Add the \`IG_ACCESS_TOKEN\` repository secret to publish for real; it stays open until then.`);
    summary.dry++;
    return;
  }

  await github.addLabels(n, [L.publishing]);
  let result;
  try {
    result = await client.publish(post);
  } catch (err) {
    await github.addLabels(n, [L.failed]);
    await github.removeLabel(n, L.publishing);
    const why = String(err.message).slice(0, 500);
    await github.comment(n, err.uncertain
      ? `⚠️ ${why}\n\nIf it isn’t on your profile, remove the **failed** label to try again.`
      : `❌ Instagram refused this post: ${why}\n\nFix the problem (edit the issue if needed), then remove the **failed** label to try again.`);
    summary.failed++;
    log.warn?.(`#${n}: failed: ${err.message}`);
    return;
  }
  // It's live. Mark that first; if anything below fails, the label still prevents a repeat.
  summary.published++;
  log.info?.(`#${n}: published ${result.id ?? '(id unknown)'}`);
  await github.addLabels(n, [L.done]);
  await github.comment(n, `✅ Published to Instagram${result.permalink ? `: ${result.permalink}` : result.id ? ` (media id ${result.id})` : ''}`);
  await github.removeLabel(n, L.publishing);
  await github.close(n);
}

// GitHub's cron can fire many hours late, so it can't be trusted to hit a post's time.
// Instead, a run that finds a post coming up stays awake and publishes it on the minute,
// also picking up new and edited issues while it waits.
// Returns { summary, again }: `again` means posts are still coming up but this job is out of time.
export async function watchQueue({
  github, defaultTimeZone = 'UTC', now = () => Date.now(), log = console, sleep = delay,
  budgetMs = 5.5 * HOUR, lookaheadMs = 30 * HOUR, pollMs = MINUTE, ...rest
}) {
  const deadline = now() + budgetMs;
  const total = {};
  let last = null;
  let errors = 0;
  for (;;) {
    let next = Infinity;
    try {
      const issues = await github.openQueuedIssues();
      const state = issues.map((i) => {
        const labels = labelsOf(i);
        const active = trusted(i) && !labels.has(L.failed) && !labels.has(L.done);
        const p = active ? postFromIssue(i, { defaultTimeZone, now: now() }) : null;
        const waiting = Boolean(p?.ok && p.ts > now());
        if (waiting) next = Math.min(next, p.ts);
        return [i.number, i.updated_at, waiting];
      });
      const key = JSON.stringify(state);
      if (key !== last) { // something is new, edited or now due
        let broken = null;
        const s = await runQueue({ github, defaultTimeZone, now, log, issues, ...rest, onError: (err) => { broken = err; } });
        for (const [k, v] of Object.entries(s)) total[k] = ['published', 'failed'].includes(k) ? (total[k] ?? 0) + v : v;
        if (broken) throw broken; // look at everything again after a pause
        last = key;
      }
      errors = 0;
    } catch (err) {
      if (++errors === 5) throw err;
      last = null;
      log.warn?.(`GitHub trouble, trying again: ${err.message}`);
      next = now(); // unknown; look again after one poll
    }
    if (next - now() > lookaheadMs) return { summary: total, again: false };
    if (now() >= deadline) return { summary: total, again: true };
    await sleep(Math.max(1000, Math.min(pollMs, next > now() ? next - now() : pollMs, deadline - now())));
  }
}
