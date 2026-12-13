'use strict';

const { readFileSync } = require('node:fs');
const { ensureLedger, record } = require('./receipts');
const termsUrl = 'https://github.com/valeria-org/.github/blob/5aaf10f9e70461e5d678f9f4024314bf317696ea/CLA.md';
const context = 'cla/valeria-research-institute';
const marker = '<!-- valeria-org:exclusive-cla:v3.0 -->';
const shaPattern = /^[0-9a-f]{40}$/;
const statement = sha =>
  'I have read and accept the Valeria Research Institute Exclusive Contributor Licence v3.0 for my contributions at ' + sha + '.';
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
        if (response.status === 404 && method === 'GET' &&
            (path === 'git/ref/heads/cla-signatures' || path.startsWith('contents/'))) return null;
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

function evaluate(sha, { users, unlinked }, comments) {
  const receipts = new Map();
  for (const c of comments) {
    if (c.user?.type === 'User' && users.has(c.user.id) && c.created_at &&
        c.created_at === c.updated_at && c.body?.trim() === statement(sha) && !receipts.has(c.user.id))
      receipts.set(c.user.id, c);
  }
  const missing = [...users].filter(([id]) => !receipts.has(id)).map(([, login]) => login);
  return { missing, unlinked, receipts, ok: !unlinked && missing.length === 0 };
}

function message(sha, result, links) {
  const lines = [marker, '### Valeria Research Institute · Contributor licence v3.0', ''];
  if (result.missing.length) {
    lines.push('**[Read the agreement](' + termsUrl + ')**. You keep copyright and grant exclusive worldwide rights for the full copyright term, including commercial use and relicensing. Registration is pending.',
      '', result.missing.map(login => '`' + login + '`').join(', ') +
      ' — if you agree, copy this line into a **new comment** on this pull request.',
      '', '```text', statement(sha), '```', '',
      'Your acceptance and receipt are public. Use only the line above. A new commit needs a new acceptance.', '');
  } else if (result.receipts.size) {
    lines.push('Acceptance of [the agreement](' + termsUrl + ') recorded for `' + sha + '`.', '');
  } else if (!result.unlinked) {
    lines.push('No external contribution identified for this revision.');
  }
  for (const [id, c] of result.receipts)
    lines.push('- [' + c.user.login + '](' + c.html_url + ') · [Receipt](' + links.get(id) + ')');
  if (result.unlinked)
    lines.push('', 'Some authors could not be linked to GitHub accounts. Check commit author and co-author attribution, correct the affected commits, then push again. The check cannot pass until every author is identified.');
  return lines.join('\n');
}

async function check(api, repository, pr, notify) {
  const people = await contributors(api, repository.name, pr);
  const path = 'issues/' + pr.number + '/comments';
  const comments = await list(api, path);
  const result = evaluate(pr.head.sha, people, comments);
  // Only live comments can authorize a merge. Archive each acceptance independently.
  const links = new Map();
  for (const [id, c] of result.receipts) {
    const file = await record(api, repository, pr, c, termsUrl, statement(pr.head.sha));
    links.set(id, 'https://github.com/valeria-org/' + repository.name + '/blob/cla-signatures/' + file);
  }
  const existing = comments.find(c => c.user?.id === 41898282 &&
    c.user.login === 'github-actions[bot]' && (c.body?.startsWith(marker) ||
      c.body?.startsWith('<!-- valeria-org:exclusive-cla:v2.0 -->')));
  if (existing || (notify && (people.users.size || people.unlinked))) {
    const body = message(pr.head.sha, result, links);
    if (!existing) await api(path, 'POST', { body });
    else if (existing.body !== body) await api('issues/comments/' + existing.id, 'PATCH', { body });
  }
  console.log('PR #' + pr.number + ': ' + (result.ok ? 'clear' : 'awaiting acceptance or author attribution'));
  return result.ok;
}

async function run(api, event, payload) {
  const { repository } = payload;
  if (repository.owner.login !== 'valeria-org' || repository.private !== false)
    throw Error('Expected a public valeria-org repository');
  if (event === 'workflow_dispatch') await ensureLedger(api);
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
      { context, state, description, target_url: termsUrl });
    await status('pending', 'Checking contributor licence v3.0');
    try {
      let ok = true;
      for (const pr of pulls.filter(p => p.head.sha === head)) {
        if (!await check(api, repository, pr, event !== 'workflow_dispatch')) ok = false;
      }
      if (ok) await status('success', 'Contributor licence check complete');
      else await status('failure', 'Check the contributor licence prompt and commit attribution.');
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
  run(client(env.GITHUB_REPOSITORY, env.GH_TOKEN), env.GITHUB_EVENT_NAME, event)
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { run, evaluate, statement, termsUrl, message, contributors };
