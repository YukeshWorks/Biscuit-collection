// Entry point for .github/workflows/instagram-scheduler.yml.
import { createInstagramClient } from '../lib/instagram.js';
import { createTokenManager } from '../lib/token.js';
import { createGitHubApi, runQueue, watchQueue } from '../lib/github-runner.js';

const env = process.env;
const need = (k) => {
  if (!env[k]) throw new Error(`${k} is not set`);
  return env[k];
};

const github = createGitHubApi({ repo: need('GITHUB_REPOSITORY'), token: need('GITHUB_TOKEN') });
const dryRun = !env.IG_ACCESS_TOKEN;
const workflow = 'instagram-scheduler.yml';

// Stay switched on: GitHub disables scheduled workflows after 60 days without repository activity.
await github.keepAlive(workflow).catch((err) => console.log(`Keep-alive skipped: ${err.message}`));
const host = env.IG_GRAPH_HOST || 'graph.instagram.com';

let client = null;
if (!dryRun) {
  if (!env.IG_USER_ID && host !== 'graph.instagram.com') throw new Error('Add the IG_USER_ID secret (needed with graph.facebook.com).');
  // With an Instagram Login token, "me" is the account the token belongs to.
  client = createInstagramClient({ maxPolls: 120, userId: env.IG_USER_ID || 'me', accessToken: env.IG_ACCESS_TOKEN, host, version: env.IG_API_VERSION || 'v23.0' });
  const tokens = await createTokenManager({
    envToken: env.IG_ACCESS_TOKEN,
    host,
    dataDir: need('STATE_DIR'),
    encrypt: true, // the state branch is public; the renewed token is stored encrypted
    onToken: (t) => client.setAccessToken(t),
  });
  await tokens.check();
  const t = tokens.status();
  console.log(t.autoRenew
    ? `Token: renews automatically${t.expiresAt ? `, valid until ${t.expiresAt}` : ''}${t.lastError ? ` (last renewal failed: ${t.lastError})` : ''}`
    : 'Token: auto-renew is off for this host; use a token that never expires.');
}

console.log(dryRun ? 'Mode: DRY RUN (IG_ACCESS_TOKEN secret not set)' : `Mode: LIVE via ${host}`);
// "Run workflow" in the Actions tab doubles as a connection test.
if (client && env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
  await client.whoami().then(
    (me) => console.log(`Connected to Instagram as @${me.username}`),
    (err) => { console.log(`::error::Instagram connection failed: ${err.message}`); process.exitCode = 1; },
  );
}

const options = { github, client, dryRun, defaultTimeZone: env.IG_TIMEZONE || 'UTC' };
let summary;
if (dryRun) {
  summary = await runQueue(options); // nothing to publish, so no reason to wait around
} else {
  const watched = await watchQueue(options);
  summary = watched.summary;
  if (watched.again) {
    await github.dispatch(workflow, env.GITHUB_REF_NAME || 'main');
    console.log('Posts are coming up; handed over to a fresh run.');
  }
}
console.log('Summary:', JSON.stringify(summary));
if (summary.failed) process.exitCode = 1; // make failures visible in the Actions tab
