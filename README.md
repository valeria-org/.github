# Public contributions to Valeria Research Institute

[Read the exclusive contributor licence v3.0](https://github.com/valeria-org/.github/blob/5aaf10f9e70461e5d678f9f4024314bf317696ea/CLA.md). You retain copyright and grant exclusive worldwide rights for the full copyright term, including commercial use and relicensing. Rights already granted under published licences remain in place. The Institute’s registration is pending.

## Contributing

1. Open a pull request. The bot lists the contributors who need to accept.
2. Read the linked terms. If you agree and have authority to grant the rights, copy the bot’s exact statement into a new comment on that pull request. Each contributor uses their own GitHub account. The comment and receipt are public. Do not include personal details or attachments.

The bot saves a receipt, links it in the prompt and updates **cla/valeria-research-institute** automatically. A new head commit needs fresh acceptance. If a prompt is missing, comment `/cla-recheck`. This also works for a conflicted pull request or when the fork workflow is awaiting approval.

## What the check covers

The bot checks the opener, commit authors and co-authors. GitHub-identified members, owners and repository administrators opening their own PR are treated as internal for their own work. Other contributors still accept individually. If GitHub cannot link an author, correct the attribution and push again. Incomplete author lists block the check.

A passing check records assent for the current revision. It cannot verify legal identity, capacity or employer permission. Review rights in third-party material before merging and resolve any doubt about authority or legal formalities before relying on the grant. If the recipient or substantive terms change, publish a new agreement and request fresh acceptance. [Earlier terms](https://github.com/valeria-org/.github/blob/464e2dd4a56d4b18e1152f6363aeb16cd93ad9ca/CLA.md) retain their original scope.

## Looking up receipts

Every public repository keeps its own versioned JSON records on the separate `cla-signatures` branch. Browse `v3.0/<PR number>/<head commit>/<account ID>-<comment ID>.json` or follow the receipt link in the bot’s comment. The receipt includes the exact statement, numeric identifiers, timestamp and a permanent link to the applicable terms. The bot verifies the stored bytes before reporting success. It never uses an archived receipt alone to pass a check. Editing or deleting a comment can invalidate the live check while leaving the receipt in Git history.

## Maintaining the check

The [request workflow](.github/workflows/cla-request.yml) signals the [verifier](.github/workflows/cla.yml) on the default branch. The verifier uses the [pinned JavaScript action](cla/index.js) and GitHub's built-in token. It reads pull request metadata without checking out contributor code or downloading artifacts. The verifier uses `contents: write` to initialize the separate receipt branch and create receipts. Keep that permission confined to the trusted verifier. Run `node --test cla/*.test.js` with Node 24 to test the action locally.

For a new public `valeria-org` repository, copy both workflows and the [template](cla/PULL_REQUEST_TEMPLATE.md), retaining project-specific instructions. The sample lives outside GitHub’s default template locations to avoid inheritance by private repositories. Run **Actions → CLA → Run workflow** on the default branch to initialize the receipt branch and recheck open pull requests. A manual run updates existing prompts quietly. Require the status `cla/valeria-research-institute` from GitHub Actions on the default branch. Protect `cla-signatures` against deletion and force pushes.

When changing the action, test and publish the reviewed revision here first. Update the full commit pins in each caller and keep the terms link aligned with the applicable agreement. Workflows intentionally run only in public `valeria-org` repositories.

## Software licence

The GitHub action and its documentation are available under the [MIT Licence](LICENSE). The [contributor agreement](CLA.md) governs incoming contributions.
