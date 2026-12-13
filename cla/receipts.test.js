'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { ensureLedger, record } = require('./receipts');

const repository = { id: 17, name: 'project' };
const head = 'a'.repeat(40);
const pr = { number: 7, head: { sha: head } };
const comment = {
  id: 456, user: { id: 123, login: 'example' }, created_at: '2026-01-02T03:04:05Z', body: 'ignored',
};
const termsUrl = 'https://github.com/valeria-org/.github/blob/' + 'b'.repeat(40) + '/CLA.md';
const statement = 'I have read and accept the licence for ' + head + '.';
const path = 'v3.0/7/' + head + '/123-456.json';
const save = api => record(api, repository, pr, comment, termsUrl, statement);

function fixture() {
  const files = new Map(), writes = [];
  let tip = null;
  const ref = () => tip && { ref: 'refs/heads/cla-signatures', object: { type: 'commit', sha: tip } };
  async function api(route, method = 'GET', body) {
    if (method === 'GET') {
      if (route === 'git/ref/heads/cla-signatures') return ref();
      const [file, sha] = route.split('?ref=');
      assert.equal(sha, tip);
      assert.ok(file.startsWith('contents/'));
      return files.get(file.slice('contents/'.length)) ?? null;
    }
    writes.push({ route, method, body });
    if (method === 'POST') {
      if (route === 'git/trees') return { sha: 'c'.repeat(40) };
      if (route === 'git/commits') return { sha: 'd'.repeat(40) };
      assert.equal(route, 'git/refs');
      assert.equal(tip, null);
      tip = body.sha;
      return ref();
    }
    assert.equal(method, 'PUT');
    assert.equal(body.branch, 'cla-signatures');
    assert.equal('sha' in body, false);
    const file = route.slice('contents/'.length);
    assert.equal(files.has(file), false);
    files.set(file, {
      type: 'file', encoding: 'base64', content: body.content.match(/.{1,60}/g).join('\n') + '\n',
    });
    tip = writes.length.toString(16).padStart(40, '0');
    return { commit: { sha: tip } };
  }
  return { api, files, writes };
}

test('create an orphan ledger exactly once with only a README', async () => {
  const { api, writes } = fixture();
  assert.equal(await ensureLedger(api), 'd'.repeat(40));
  await ensureLedger(api);
  assert.deepEqual(writes.map(w => w.route), ['git/trees', 'git/commits', 'git/refs']);
  const [tree, commit, ref] = writes.map(w => w.body);
  assert.equal('base_tree' in tree, false);
  assert.deepEqual(tree.tree.map(f => f.path), ['README.md']);
  assert.match(tree.tree[0].content, /public acceptance records/);
  assert.deepEqual(commit.parents, []);
  assert.equal(commit.tree, 'c'.repeat(40));
  assert.equal('author' in commit, false);
  assert.deepEqual(ref, { ref: 'refs/heads/cla-signatures', sha: 'd'.repeat(40) });
});

test('create a minimal receipt, read it back and reuse after account or repository rename', async () => {
  const { api, files, writes } = fixture();
  assert.equal(await save(api), path);
  assert.equal(writes[3].route, 'contents/' + path);
  assert.deepEqual(JSON.parse(Buffer.from(files.get(path).content, 'base64')), {
    version: 'v3.0', termsUrl, repositoryId: 17, pullRequest: 7, head, userId: 123,
    commentId: 456, acceptedAt: comment.created_at, statement,
  });
  assert.equal(await record(api, { ...repository, name: 'new' }, pr,
    { ...comment, user: { id: 123, login: 'new' } }, termsUrl, statement), path);
  assert.equal(writes.length, 4);
  const second = await record(api, repository, pr, { ...comment, id: 457 }, termsUrl, statement);
  assert.notEqual(second, path);
  assert.equal(files.size, 2);
});

test('refuse conflicting bytes or changed terms without overwriting evidence', async () => {
  const { api, files, writes } = fixture();
  await save(api);
  await assert.rejects(record(api, repository, pr, comment, termsUrl.replace('bbbb', 'cccc'), statement),
    /conflicting/);
  const file = files.get(path);
  file.content = Buffer.from(Buffer.from(file.content, 'base64').toString().trim()).toString('base64');
  await assert.rejects(save(api), /conflicting/);
  assert.equal(writes.length, 4);
});

test('a missing readback or a failed write cannot pass', async () => {
  const { api } = fixture();
  await assert.rejects(save((route, ...args) => route.includes('?ref=') ? null : api(route, ...args)), /Missing/);
  const other = fixture();
  await assert.rejects(save((route, method, body) => {
    if (method === 'PUT') throw Error('HTTP 409');
    return other.api(route, method, body);
  }), /409/);
});

test('reject invalid identifiers, timestamp, terms and statement before storage', async () => {
  const { api, writes } = fixture();
  const args = [repository, pr, comment, termsUrl, statement];
  for (const [index, invalid] of [
    [0, { id: 0 }], [1, { ...pr, number: '../7' }], [1, { ...pr, head: { sha: 'main' } }],
    [2, { ...comment, id: Number.MAX_SAFE_INTEGER + 1 }], [2, { ...comment, user: { id: -1 } }],
    [2, { ...comment, created_at: '2026-02-31T12:00:00Z' }],
    [3, termsUrl.replace('b'.repeat(40), 'main')], [4, ''], [4, 'a\nb'],
  ]) await assert.rejects(record(api, ...args.with(index, invalid)), /Invalid/);
  assert.deepEqual(writes, []);
});
