# starlight-git-contributors

[![npm](https://img.shields.io/npm/v/starlight-git-contributors.svg)](https://www.npmjs.com/package/starlight-git-contributors) [![license](https://img.shields.io/npm/l/starlight-git-contributors.svg)](https://github.com/sitapix/starlight-git-contributors/blob/main/LICENSE)

Show who contributed to each [Starlight](https://starlight.astro.build) page. The plugin reads local `git blame` data and displays names below the default footer. It works offline, with any Git host, without API tokens or client-side JavaScript.

[Documentation](https://sitapix.github.io/starlight-git-contributors/) · [Live examples](https://sitapix.github.io/starlight-git-contributors/demo/) · [CI setup](https://sitapix.github.io/starlight-git-contributors/ci/)

## Install

```sh
npm install starlight-git-contributors
```

Add the plugin to your existing Starlight configuration.

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import starlight from "@astrojs/starlight";
import starlightGitContributors from "starlight-git-contributors";

export default defineConfig({
	integrations: [
		starlight({
			title: "My Docs",
			plugins: [starlightGitContributors()],
		}),
	],
});
```

The plugin ranks authors by the number of their lines still in the file.
It follows renames, ignores whitespace-only changes, and skips uncommitted lines.
A page with no matching contributors has no credit line.

**Compatibility.** The plugin supports Astro 6 with Starlight 0.39–0.40 and Astro 7 with Starlight 0.41–0.43. Use compatible framework versions and the Node.js version required by Astro. The current docs build uses Astro 7.5.2, Starlight 0.43.3, and Node.js 22.23.4 or newer. Git must be on `PATH` where the page is rendered.

Already using 0.2? The plugin and component imports are unchanged. The automatic credit now uses one `span.sgc-root.sgc-credit` instead of a wrapper paragraph. Target `.sgc-credit` directly in custom CSS.

## Plugin options

```js
starlightGitContributors({ top: 3, ignore: ["dependabot[bot]"] });
```

| Option               | Default   | Description                                                               |
| -------------------- | --------- | ------------------------------------------------------------------------- |
| `overrideFooter`     | `true`    | Add credits below the default Starlight footer.                           |
| `top`                | `5`       | Maximum contributor count, a non-negative integer. Zero hides the list.   |
| `ignore`             | `[]`      | Exclude exact names or emails, ignoring case, before applying the limit.  |
| `ariaLabel`          | Localized | Accessible name of the contributor group.                                 |
| `prewarm`            | `true`    | Read Git history for Starlight docs in parallel during builds.            |
| `prewarmConcurrency` | `8`       | Maximum simultaneous Git processes during prewarming, a positive integer. |

## Custom footer

The plugin preserves an existing `components.Footer` and warns about the conflict. Set `overrideFooter: false` to silence the warning and render the component in your footer.

```astro
---
// src/overrides/Footer.astro
import Default from '@astrojs/starlight/components/Footer.astro';
import { Icon } from '@astrojs/starlight/components';
import PageContributors from 'starlight-git-contributors/PageContributors.astro';
---

<Default><slot /></Default>
<PageContributors top={3} ignore={['Docs Bot']}>
	<Icon slot="icon" name="heart" />
</PageContributors>
```

### Component props

A manually placed component takes its own `top`, `ignore`, and `ariaLabel` props with the same defaults as the plugin. The `icon` prop defaults to `true`. Pass `icon={false}` to hide it or use the `icon` slot to replace it.

The `filePath` prop defaults to the current Starlight entry. On a standalone Astro page, pass an absolute path or a path relative to the Astro project root.

```astro
<PageContributors filePath="src/content/docs/guide.md" icon={false} />
```

The component forwards HTML attributes to `span.sgc-root`. Style `.sgc-icon` and `.sgc-name` with CSS. Names are joined with `Intl.ListFormat` for the page language. The plugin supplies accessible labels for Starlight’s built-in UI languages. Override `starlightGitContributors.ariaLabel` in your [i18n collection](https://starlight.astro.build/guides/i18n/).

## CI and author identities

Fetch the whole history to avoid crediting all lines to the oldest visible commit. The plugin warns when it detects a shallow clone.

- Use `fetch-depth: 0` on `actions/checkout` for GitHub Actions.
- Set `GIT_DEPTH: 0` for GitLab CI.
- Set `clone: depth: full` in Bitbucket Pipelines.

If a person commits under multiple identities, add a `.mailmap` file to the repository root.

```text
Jane Doe <jane@example.com> <jane@oldcompany.com>
```

The plugin runs `git blame --line-porcelain --follow -w -- <relative-path>`.
During builds, it scans Markdown, MDX and Markdoc files in Starlight’s docs directory and caches unfiltered rankings under `.git/info/` in full checkouts. The cache includes email addresses. Keep it private. Only names are rendered in HTML.

The plugin checks file contents, Git history and `.mailmap` before reusing saved rankings. Dev mode reads Git on demand. Missing Git, untracked pages and other lookup failures produce a warning and an empty list.

## Node.js API

```js
import { contributorsForFileAsync } from "starlight-git-contributors";

const authors = await contributorsForFileAsync("src/content/docs/guide.md", {
	top: 5,
	onWarning(event) {
		console.warn(event.reason);
	},
});

for (const { name, lines } of authors) console.log(name, lines);
```

Use `contributorsForFile` for synchronous calls. Both return ranked objects with `name`, `email`, and `lines`. Omit `top` to include everyone. Relative paths in Node.js resolve from the working directory.

The package also exports `runBlame`, `runBlameAsync`, `parseBlamePorcelain`, `rankContributors`, `isShallowRepo`, `prewarmCache`, `flushCache`, and `consoleWarnOnce`. [Read about structured warnings](https://sitapix.github.io/starlight-git-contributors/usage/#warnings) and the `BlameWarning` type.

## Development

Use the pnpm version in the root `package.json`. Run `pnpm install` and `pnpm dev:docs` from the repository root. Run `pnpm build` after changing plugin TypeScript to refresh the compiled package during development.

```sh
pnpm check:ci
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:integration --legacy
pnpm build:docs
```

The integration tests build sites from a packed tarball. The legacy test installs Astro 6 and Starlight 0.39 in a temporary directory.

## License

[MIT](https://github.com/sitapix/starlight-git-contributors/blob/main/LICENSE).
