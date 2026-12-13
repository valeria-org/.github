'use strict';

const branch = 'cla-signatures';
const version = 'v3.0';
const readme = `# Contributor licence receipts

The Valeria CLA bot stores public acceptance records here. Each JSON file
identifies one GitHub account, pull request, commit and acceptance comment,
with the exact statement, time and a link to the applicable terms.

The bot creates new records and checks existing ones without overwriting them.
These records document assent. The check also verifies live pull request comments.
`;

function checkedSha(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{40}$/.test(value)) throw Error('Invalid Git object ID');
  return value;
}

// Keep receipts outside the project history. GitHub supplies the bot identity.
async function ensureLedger(api) {
  const ref = 'refs/heads/' + branch;
  let current = await api('git/ref/heads/' + branch);
  if (current === null) {
    const tree = await api('git/trees', 'POST', {
      tree: [{ path: 'README.md', mode: '100644', type: 'blob', content: readme }],
    });
    const commit = await api('git/commits', 'POST', {
      message: 'Initialize public contributor licence receipts', tree: checkedSha(tree.sha), parents: [],
    });
    current = await api('git/refs', 'POST', { ref, sha: checkedSha(commit.sha) });
  }
  if (current.ref !== ref || current.object?.type !== 'commit') throw Error('Invalid CLA ledger reference');
  return checkedSha(current.object.sha);
}

async function record(api, repository, pr, comment, termsUrl, statement) {
  const repositoryId = repository.id, pullRequest = pr.number, head = checkedSha(pr.head.sha);
  const userId = comment.user.id, commentId = comment.id, acceptedAt = comment.created_at;
  if (![repositoryId, pullRequest, userId, commentId].every(n => Number.isSafeInteger(n) && n > 0) ||
      typeof acceptedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(acceptedAt) ||
      !Number.isFinite(Date.parse(acceptedAt)) ||
      new Date(acceptedAt).toISOString() !== acceptedAt.replace('Z', '.000Z') ||
      typeof termsUrl !== 'string' ||
      !/^https:\/\/github\.com\/valeria-org\/\.github\/blob\/[0-9a-f]{40}\/CLA\.md$/.test(termsUrl) ||
      typeof statement !== 'string' || !statement.trim() || statement.length > 512 || /[\r\n]/.test(statement))
    throw Error('Invalid CLA receipt');

  // Only persist the fixed, verified statement and stable IDs, never the source payload.
  const receipt = { version, termsUrl, repositoryId, pullRequest, head, userId, commentId, acceptedAt, statement };
  const path = [version, pullRequest, head, userId + '-' + commentId + '.json'].join('/');
  const content = Buffer.from(JSON.stringify(receipt, null, 2) + '\n').toString('base64');
  const read = sha => api('contents/' + path + '?ref=' + sha);
  let file = await read(await ensureLedger(api));
  if (file === null) {
    // Omitting the file SHA makes this create-only, even if another writer races us.
    const created = await api('contents/' + path, 'PUT', {
      branch, message: 'Record contributor licence acceptance for PR #' + pullRequest, content,
    });
    file = await read(checkedSha(created.commit.sha));
  }
  if (file?.type !== 'file' || file.encoding !== 'base64' ||
      file.content?.replace(/[\r\n]/g, '') !== content)
    throw Error('Missing or conflicting CLA receipt at ' + path);
  return path;
}

module.exports = { ensureLedger, record };
