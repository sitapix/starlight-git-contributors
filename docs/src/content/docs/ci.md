---
title: CI & shallow clones
description: Fix under-reported contributors on GitHub Actions, GitLab CI, and Bitbucket Pipelines.
---

A shallow clone can make every line look like it came from the first commit
available to the runner. The plugin warns when it detects truncated history.
Check the checkout from the directory where you build the site.

```sh
git rev-parse --is-shallow-repository
```

If this prints `true`, enable full history in your CI configuration.

## GitHub Actions

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0
```

## GitLab CI

```yaml
variables:
  GIT_DEPTH: "0"
```

## Bitbucket Pipelines

```yaml
clone:
  depth: full
```

## Mailmap

If an author appears twice under different emails, add a `.mailmap` file to the
repository root. Put the preferred identity first.

```text
Jane Doe <jane@example.com> <jane@oldcompany.com>
Jane Doe <jane@example.com> <jane@github>
```

Git applies these aliases automatically when it reads blame data.
The next build refreshes the cached rankings. Use the canonical name or email
in the plugin’s `ignore` option.

## Build performance

The plugin scans the Starlight docs folder at build time. It runs up to eight
Git processes at once and shares the results with Astro’s prerender workers.
On a small runner, [reduce the concurrency](../usage/#plugin-options).

A full checkout stores cached names, email addresses and line counts under
`.git/info/`. Keep that directory private. Deploy only the generated site.
Shallow clones and linked worktrees use memory for the current process.
During development, each page reads Git on demand so edits show up on refresh.
