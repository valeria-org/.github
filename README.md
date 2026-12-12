# Public contributions to Valeria Research Institute

[Read the exclusive contributor licence v2.0](https://github.com/valeria-org/.github/blob/464e2dd4a56d4b18e1152f6363aeb16cd93ad9ca/CLA.md) before submitting work. Authors keep copyright and grant exclusive worldwide rights for the full term of copyright, including commercial use and relicensing. Rights already granted under published licences remain in place. The Institute’s registration is pending.

## Contributing

1. Open a pull request. The bot checks the opener and the authors and co-authors of the commits. Each external contributor who agrees posts the exact statement from the bot as a separate comment. Use a new comment after each change of the head commit.
2. Contact [inquiry@valeria.re](mailto:inquiry@valeria.re) privately to confirm the recipient, authority, prior licences and any signed documents required. Keep personal details and paperwork out of public comments.
3. A repository administrator records verification after the last acceptance. The **cla/valeria-research-institute** status shows whether this step is complete. A passing check records the review process. It cannot determine the legal effect of an agreement.

Post `/cla-recheck` to refresh a missing prompt. This also works on a conflicted pull request or when the fork workflow is awaiting approval. A maintainer can run **Actions → CLA → Run workflow** on the default branch. Manual runs update statuses quietly unless the bot already has a comment.

## Administrator checklist

- Confirm the exact pull request and full head commit, all authors, the rights each controls and the agreement revision. GitHub-identified members, owners and repository administrators opening their own PR are treated as internal for their own work. External collaborators follow the normal acceptance process even if they can push. Unlinked authors and incomplete author lists require private written verification. Check upstream obligations before incorporating third-party work.
- Confirm the recipient's identity, capacity and authority while registration is pending. Obtain written confirmation by the parties and any required separate signatures. Keep the signed evidence, account identifiers, timestamps, acceptance links, commit and version of the terms in the Institute's private records. Do not rely solely on editable GitHub comments.
- After every acceptance and all private checks, an administrator separate from the required signers posts `/cla-confirm v2.0 <commit>` as a new comment with the exact current 40-character commit ID. That comment confirms completion of the checklist. Never post it for missing evidence.
- Once registration is complete, review the counterparty information, terms and templates. Publish material changes as a new version and request fresh assent. Existing acceptances retain their original scope.

## Maintaining the check

The read-only [request workflow](.github/workflows/cla-request.yml) signals the [verifier](.github/workflows/cla.yml) on the default branch. The verifier uses the [pinned JavaScript action](cla/index.js) and GitHub's built-in token. It reads PR metadata from GitHub without running contributor code or downloading artifacts. No external service or personal token is required. Run `node --test cla/index.test.js` with Node 24 to exercise the decision logic.

For a new public `valeria-org` repository, copy both workflows and the [template](cla/PULL_REQUEST_TEMPLATE.md), retaining project-specific instructions. The sample lives outside GitHub’s default template locations because the organisation-wide fallback would also appear in private repositories. The public .github repository uses this guide and the bot prompt directly. Run the verifier on its default branch and check a pull request. Require the status `cla/valeria-research-institute` from GitHub Actions on the default branch. Keep the organisation owner bypass for direct maintenance. Check the ruleset and verify a new PR head before relying on enforcement.

When changing the action, test and publish the reviewed revision here first. Update the full commit pins in each caller and keep the terms link aligned with the applicable agreement. Workflows intentionally run only in public `valeria-org` repositories.

## Software licence

The GitHub action and its documentation are available under the [MIT Licence](LICENSE). The [contributor agreement](CLA.md) governs incoming contributions.
