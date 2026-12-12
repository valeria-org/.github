'use strict';

const { readFileSync } = require('node:fs');
const context = 'cla/valeria-research-institute';
const marker = '<!-- valeria-org:exclusive-cla:v2.0 -->';
const shaPattern = /^[0-9a-f]{40}$/;
const statement = sha =>
  'I accept the Valeria Research Institute Exclusive Contributor Licence v2.0 for my contributions at ' + sha + '.';
const confirmation = sha => '/cla-confirm v2.0 ' + sha;
const bot = user => user?.type === 'Bot' || user?.login.endsWith('[bot]');

function client(repo, token) {
  return async (path, method = 'GET', body) => {
    const endpoint = path === 'graphql' ? path : 'repos/' + repo + '/' + path;
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetch('https://api.github.com/' + endpoint, {
          method, redirect: 'error', signal: AbortSignal.timeout(30000),
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: body && JSON.stringify(body),
        });
        if (response.status === 404 && path.startsWith('collaborators/')) return { permission: 'none' };
        if (!response.ok) throw Error(method + ' ' + path + ' returned HTTP ' + response.status);
        const result = await response.json();
        if (result.errors?.length) throw Error('GitHub could not return complete pull request data');
        return result;
      } catch (error) {
        if (attempt === 2 || (method !== 'GET' && path !== 'graphql')) throw error;
        await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
  };
}

async function list(api, path) {
  const values = [];
  for (let page = 1; ; page++) {
    const items = await api(path + (path.includes('?') ? '&' : '?') + 'per_page=100&page=' + page);
    values.push(...items);
    if (items.length < 100) return values;
  }
}

// Include co-authors and paginate beyond the 250-commit REST limit. Avoid collecting emails.
const authorsQuery = `query($repo: String!, $number: Int!, $after: String) {
  repository(owner: "valeria-org", name: $repo) {
    pullRequest(number: $number) {
      headRefOid
      commits(first: 75, after: $after) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes { commit { authors(first: 25) {
          totalCount nodes { user { databaseId login } }
        } } }
      }
    }
  }
}`;

async function contributors(api, repo, pr) {
  const users = new Map();
  let unlinked = false;
  function add(id, login) {
    if (!id || !login) unlinked = true;
    else if (!login.endsWith('[bot]')) users.set(id, login);
  }
  if (!bot(pr.user)) add(pr.user?.id, pr.user?.login);
  let after = null;
  let count = 0;
  while (true) {
    const { data } = await api('graphql', 'POST', {
      query: authorsQuery, variables: { repo, number: pr.number, after },
    });
    const { headRefOid, commits } = data.repository.pullRequest;
    if (headRefOid !== pr.head.sha) throw Error('Pull request head changed');
    for (const { commit: { authors } } of commits.nodes) {
      if (!authors.nodes.length || authors.totalCount !== authors.nodes.length) unlinked = true;
      for (const { user } of authors.nodes) add(user?.databaseId, user?.login);
    }
    count += commits.nodes.length;
    if (!commits.pageInfo.hasNextPage) {
      if (count !== commits.totalCount || !count) throw Error('Incomplete commit list');
      break;
    }
    after = commits.pageInfo.endCursor;
  }
  // The token may see CONTRIBUTOR for an owner with private membership.
  // Only the opener's own work is covered. Ordinary collaborators still sign.
  if (users.has(pr.user?.id) && (['MEMBER', 'OWNER'].includes(pr.author_association) ||
      await isAdministrator(api, pr.user.login))) users.delete(pr.user.id);
  return { users, unlinked };
}

async function isAdministrator(api, login) {
  const { permission } = await api('collaborators/' + encodeURIComponent(login) + '/permission');
  return permission === 'admin';
}

async function evaluate(api, sha, { users, unlinked }, comments) {
  const valid = comments.filter(c => c.user && !bot(c.user) && c.created_at === c.updated_at);
  const receipts = new Map();
  for (const c of valid) {
    if (c.body?.trim() === statement(sha) && users.has(c.user.id))
      receipts.set(c.user.id, c);
  }
  const missing = [...users].filter(([id]) => !receipts.has(id)).map(([, login]) => login);
  const needsReview = unlinked || users.size > 0;
  let approval;
  if (needsReview && !missing.length) {
    for (const c of valid) {
      if (c.body?.trim() !== confirmation(sha) || users.has(c.user.id)) continue;
      if ([...receipts.values()].some(signature => c.id <= signature.id)) continue;
      if (await isAdministrator(api, c.user.login)) {
        approval = c;
        break;
      }
    }
  }
  return { missing, unlinked, receipts, approval, needsReview, ok: !needsReview || !!approval };
}

function message(sha, url, result) {
  const lines = [marker, '### Valeria Research Institute · Contributor licence v2.0', '',
    '[Read the exclusive licence](' + url + ') for revision `' + sha + '`.', ''];
  if (result.missing.length) {
    lines.push('You keep copyright and grant exclusive worldwide rights for the full copyright term, including commercial use and relicensing.', '',
      'Waiting for ' + result.missing.map(login => '`' + login + '`').join(', ') + '. After reading the agreement, each contributor who agrees should post this exact text in a **new comment**.', '',
      '```text', statement(sha), '```', '');
  }
  for (const c of result.receipts.values())
    lines.push('• [' + c.user.login + '](' + c.html_url + ') recorded acceptance on ' + c.created_at + '.');
  if (result.unlinked)
    lines.push('', 'Some authors could not be linked. The administrator must verify their identities and written agreements privately.');
  if (result.approval)
    lines.push('', '[Administrator verification](' + result.approval.html_url + ') recorded for this revision.');
  else if (result.needsReview)
    lines.push('', 'Registration is pending. Please confirm the recipient, authority and any required paperwork privately via [inquiry@valeria.re](mailto:inquiry@valeria.re). Keep documents and personal details off GitHub.',
      '', 'After all acceptances and written records are verified, a repository administrator can post `' + confirmation(sha) + '` in a new comment.');
  else lines.push('No external contribution identified for this revision.');
  return lines.join('\n');
}

async function check(api, repo, pr, url, notify) {
  const people = await contributors(api, repo, pr);
  const path = 'issues/' + pr.number + '/comments';
  const comments = await list(api, path);
  const result = await evaluate(api, pr.head.sha, people, comments);
  const existing = comments.find(c => c.user?.id === 41898282 &&
    c.user.login === 'github-actions[bot]' && c.body?.startsWith(marker));
  if (existing || (notify && result.needsReview)) {
    const body = message(pr.head.sha, url, result);
    if (!existing) await api(path, 'POST', { body });
    else if (existing.body !== body) await api('issues/comments/' + existing.id, 'PATCH', { body });
  }
  console.log('PR #' + pr.number + ': ' + (result.ok ? 'clear' : 'awaiting acceptance or written verification'));
  return result.ok;
}

async function run(api, event, payload, revision) {
  const { repository } = payload;
  if (repository.owner.login !== 'valeria-org' || repository.private !== false || !shaPattern.test(revision))
    throw Error('Expected a public valeria-org repository and a pinned agreement');
  const url = 'https://github.com/valeria-org/.github/blob/' + revision + '/CLA.md';
  // Re-read live data, including for forks whose workflow_run.pull_requests is empty.
  const pulls = await list(api, 'pulls?state=open');
  let sha;
  if (event === 'workflow_run') {
    const source = payload.workflow_run;
    if (source.event !== 'pull_request' || source.path !== '.github/workflows/cla-request.yml') return;
    sha = source.head_sha;
  } else if (event === 'issue_comment' || event === 'workflow_dispatch') {
    if (event === 'issue_comment' && !payload.issue.pull_request) return;
    const number = event === 'issue_comment' ? payload.issue.number : payload.inputs?.pull_number;
    if (number) {
      const match = pulls.find(p => p.number === Number(number));
      if (!match && event === 'issue_comment') return;
      if (!match) throw Error('Select an open pull request');
      sha = match.head.sha;
    }
  } else throw Error('Unexpected event');
  if (sha !== undefined && !shaPattern.test(sha)) throw Error('Invalid pull request head');

  // Status contexts belong to a commit. All open PRs sharing that commit must pass.
  const heads = new Set(pulls.map(p => p.head.sha).filter(head => !sha || head === sha));
  if (!heads.size) console.log('No matching open pull requests.');
  for (const head of heads) {
    if (!shaPattern.test(head)) throw Error('Invalid head');
    const status = (state, description) => api('statuses/' + head, 'POST',
      { context, state, description, target_url: url });
    await status('pending', 'Checking contributor licence v2.0');
    try {
      let ok = true;
      for (const pr of pulls.filter(p => p.head.sha === head)) {
        if (!await check(api, repository.name, pr, url, event !== 'workflow_dispatch')) ok = false;
      }
      if (ok) await status('success', 'Contributor licence check complete');
      else await status('failure', 'Contributor acceptance or written verification needed. See the licence.');
    } catch (error) {
      await status('error', 'Could not verify the contributor licence. Please retry.');
      throw error;
    }
  }
}

if (require.main === module) {
  const env = process.env;
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (!env.GH_TOKEN || event.repository.full_name !== env.GITHUB_REPOSITORY)
    throw Error('Missing token or mismatched repository');
  run(client(env.GITHUB_REPOSITORY, env.GH_TOKEN), env.GITHUB_EVENT_NAME, event, env.AGREEMENT_REF)
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { run, evaluate, statement, confirmation, message, contributors };
