'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { evaluate, run, statement, confirmation } = require('./index');

const sha = 'a'.repeat(40);
const revision = 'b'.repeat(40);
const alice = { id: 1, login: 'alice' };
const bob = { id: 2, login: 'bob' };
const admin = { id: 3, login: 'admin' };
const bot = { id: 41898282, login: 'github-actions[bot]', type: 'Bot' };
const pr = { number: 7, user: alice, head: { sha }, author_association: 'CONTRIBUTOR' };
const comment = (id, user, body) => ({
  id, user, body, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  html_url: 'https://example.test/pr#' + id,
});
const sign = comment(10, alice, statement(sha));
const confirm = comment(20, admin, confirmation(sha));
const permission = async path => ({
  permission: path === 'collaborators/admin/permission' ? 'admin' : 'write',
});
const evaluateAlice = comments => evaluate(permission, sha,
  { users: new Map([[alice.id, alice.login]]), unlinked: false }, comments);

test('only the author’s exact, unedited acceptance for this licence and head counts', async () => {
  const result = await evaluateAlice([
    comment(1, alice, 'I have read the CLA Document and I hereby sign the CLA'),
    comment(2, alice, '> ' + statement(sha)),
    comment(3, alice, statement(revision)),
    comment(4, alice, statement(sha).replace('v2.0', 'v1.0')),
    comment(5, { ...bob, login: alice.login }, statement(sha)),
    { ...sign, updated_at: '2026-01-02T00:00:00Z' }, confirm,
  ]);
  assert.deepEqual(result.missing, [alice.login]);
  assert.equal(result.ok, false);
});

test('verification must follow acceptance and come from a different administrator', async () => {
  for (const invalid of [
    { ...confirm, id: 9 }, { ...confirm, user: alice }, { ...confirm, user: bob },
    { ...confirm, user: bot }, { ...confirm, body: confirmation(revision) },
    { ...confirm, updated_at: '2026-01-02T00:00:00Z' },
  ]) assert.equal((await evaluateAlice([sign, invalid])).ok, false);
  assert.equal((await evaluateAlice([sign])).ok, false);
  assert.equal((await evaluateAlice([sign, confirm])).ok, true);
});

// Model only the REST and GraphQL routes used by the action. Never call GitHub.
function fixture({ pulls = [pr], authors = [alice], comments = {}, head = sha, access = permission } = {}) {
  const states = [], writes = [];
  async function api(path, method = 'GET', body) {
    const route = path.split('?')[0];
    if (method === 'GET') {
      if (route === 'pulls') return pulls;
      if (route.startsWith('collaborators/')) return access(route);
      const match = route.match(/^issues\/(\d+)\/comments$/);
      assert.ok(match, path);
      return comments[match[1]] || [];
    }
    if (route === 'graphql') {
      const nodes = authors.map(u => ({ user: u && { databaseId: u.id, login: u.login } }));
      const commits = { totalCount: 1, pageInfo: { hasNextPage: false },
        nodes: [{ commit: { authors: { nodes, totalCount: nodes.length } } }] };
      return { data: { repository: { pullRequest: { headRefOid: head, commits } } } };
    }
    if (route === 'statuses/' + sha) states.push(body.state);
    else writes.push({ path, method, body: body.body });
  }
  const repository = { owner: { login: 'valeria-org' }, name: 'fixture', private: false };
  const trigger = (action, head_sha = sha) => action
    ? run(api, 'issue_comment', { repository, action, issue: { number: 7, pull_request: {} } }, revision)
    : run(api, 'workflow_run', { repository, workflow_run: {
      event: 'pull_request', path: '.github/workflows/cla-request.yml', head_sha, pull_requests: [],
    } }, revision);
  return { trigger, states, writes };
}

test('fork with empty PR list resolves by head and requires every co-author before verification', async () => {
  const comments = { 7: [sign, confirm] };
  const f = fixture({ authors: [alice, bob], comments });
  await f.trigger();
  assert.match(f.writes[0].body, /Waiting for `bob`/);
  comments[7].push(comment(21, bob, statement(sha)));
  await f.trigger();
  comments[7].push({ ...confirm, id: 22 });
  await f.trigger();
  assert.deepEqual(f.states, ['pending', 'failure', 'pending', 'failure', 'pending', 'success']);
});

test('internal opener needs no prompt, but unlinked authors still need manual verification', async () => {
  const pulls = [{ ...pr, author_association: 'OWNER' }];
  const owner = fixture({ pulls });
  await owner.trigger();
  assert.deepEqual(owner.states, ['pending', 'success']);
  assert.deepEqual(owner.writes, []);
  const comments = { 7: [] };
  const unknown = fixture({ pulls, authors: [null], comments });
  await unknown.trigger();
  assert.match(unknown.writes[0].body, /could not be linked/);
  comments[7].push(confirm);
  await unknown.trigger();
  assert.deepEqual(unknown.states, ['pending', 'failure', 'pending', 'success']);
});

test('signature edits and deletions re-evaluate live comments and update only the bot prompt', async () => {
  const comments = { 7: [] };
  const f = fixture({ comments });
  await f.trigger();
  const prompt = f.writes[0];
  assert.equal(prompt.method, 'POST');
  assert.equal(prompt.path, 'issues/7/comments');
  comments[7] = [comment(7, bob, prompt.body), comment(8, bot, prompt.body), sign, confirm];
  await f.trigger('created');
  const verified = f.writes[1];
  assert.equal(verified.method, 'PATCH');
  assert.equal(verified.path, 'issues/comments/8');
  comments[7][1].body = verified.body;
  comments[7][2] = { ...sign, updated_at: '2026-01-02T00:00:00Z' };
  await f.trigger('edited');
  assert.deepEqual(f.writes[2], { ...verified, body: prompt.body });
  comments[7][2] = sign;
  await f.trigger('created');
  comments[7].splice(2, 1);
  await f.trigger('deleted');
  assert.deepEqual(f.writes[3], f.writes[2]);
  comments[7][1].body = prompt.body;
  await f.trigger('deleted');
  assert.equal(f.writes.length, 4);
  assert.deepEqual(f.states.filter(s => s !== 'pending'),
    ['failure', 'success', 'failure', 'success', 'failure', 'failure']);
});

test('a shared head receives a single combined status across all open PRs', async () => {
  const f = fixture({ pulls: [pr, { ...pr, number: 8 }], comments: { 7: [sign, confirm] } });
  await f.trigger('created');
  assert.deepEqual(f.states, ['pending', 'failure']);
});

test('a private admin opener cannot exempt a different author or a regular collaborator', async () => {
  const pulls = [{ ...pr, user: admin }];
  const own = fixture({ pulls, authors: [admin] });
  await own.trigger();
  assert.deepEqual(own.states, ['pending', 'success']);
  const joint = fixture({ pulls, authors: [admin, bob] });
  await joint.trigger();
  assert.match(joint.writes[0].body, /Waiting for `bob`/);
  const outside = fixture({ pulls: [{ ...pr, author_association: 'COLLABORATOR' }] });
  await outside.trigger();
  assert.deepEqual(outside.states, ['pending', 'failure']);
});

test('ignore stale events and fail closed if the head changes during verification', async () => {
  const f = fixture({ head: revision });
  await f.trigger(null, revision);
  assert.deepEqual(f.states, []);
  await assert.rejects(f.trigger(), /head changed/);
  assert.deepEqual(f.states, ['pending', 'error']);
});

test('permission API errors replace pending with error and fail the run', async () => {
  const f = fixture({ comments: { 7: [sign, confirm] }, access() { throw Error('HTTP 503'); } });
  await assert.rejects(f.trigger(), /HTTP 503/);
  assert.deepEqual(f.states, ['pending', 'error']);
  assert.deepEqual(f.writes, []);
});
