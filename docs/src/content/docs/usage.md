---
title: Usage
description: Configure contributor lists, translate labels, and access Git history from Node.js.
---

## Plugin options

Pass options to `starlightGitContributors()` in your Starlight configuration.

```js
starlightGitContributors({
	top: 3,
	ignore: ["dependabot[bot]", "github-actions[bot]"],
	prewarmConcurrency: 4,
});
```

| Option               | Default   | Effect                                                                                                          |
| -------------------- | --------- | --------------------------------------------------------------------------------------------------------------- |
| `overrideFooter`     | `true`    | Add credits after the default footer. Set to `false` for a [custom footer](../demo/#custom-footer).             |
| `top`                | `5`       | Maximum number of names. Use a non-negative integer. Zero hides the list.                                       |
| `ignore`             | `[]`      | Omit exact names or email addresses, ignoring case, before applying `top`.                                      |
| `ariaLabel`          | Localized | Replace the accessible group name in the automatic footer.                                                      |
| `prewarm`            | `true`    | Read Git history for files under `src/content/docs/` at the start of a build. Set to `false` to read on demand. |
| `prewarmConcurrency` | `8`       | Maximum number of simultaneous prewarm processes. Use a positive integer.                                       |

The `top`, `ignore`, and `ariaLabel` plugin options configure the automatic footer.
Pass props directly to any manually placed component. Prewarming and translations
also work with a custom footer.

## Component props

```astro
---
import PageContributors from 'starlight-git-contributors/PageContributors.astro';
---

<PageContributors top={3} ignore={['Docs Bot']} icon={false} />
```

| Prop        | Default      | Effect                                                                                                 |
| ----------- | ------------ | ------------------------------------------------------------------------------------------------------ |
| `filePath`  | Current page | Use an absolute path or a path relative to the Astro project root. Required outside a Starlight route. |
| `top`       | `5`          | Limit how many names appear.                                                                           |
| `ignore`    | `[]`         | Exclude names or emails, ignoring case.                                                                |
| `icon`      | `true`       | Show a person or group icon. Replace it using the [icon slot](../demo/#custom-icon).                   |
| `ariaLabel` | Localized    | Set the accessible name for this instance.                                                             |

You can also pass HTML attributes such as `class`, `id`, and `lang`. The component
renders `span.sgc-root` with a decorative `.sgc-icon` and one `.sgc-name` per author.
The automatic footer adds `.sgc-credit` to the root span and excludes the credits
from Pagefind indexing. Empty lists produce no markup.

To use the component outside Starlight, point it to a file in your checkout.

```astro
<PageContributors
	filePath="src/content/docs/guide.md"
	ariaLabel="Guide authors"
/>
```

## Localization

The component formats names with `Intl.ListFormat` for the current page language.
Each name has its own text direction for mixed left-to-right and right-to-left content.

The plugin supplies the `starlightGitContributors.ariaLabel` key for Starlight’s
built-in languages. To customize it for a language, configure
[Starlight’s i18n collection](https://starlight.astro.build/guides/i18n/#translate-starlights-ui)
and add the key to the language file.

```json title="src/content/i18n/fr.json"
{
	"starlightGitContributors.ariaLabel": "Auteurs de cette page"
}
```

## Programmatic API

Use the package from Node.js to get the ranked data. The component displays only
names. The returned objects also contain email addresses and line counts.

```js
import { contributorsForFileAsync } from "starlight-git-contributors";

const authors = await contributorsForFileAsync("src/content/docs/guide.md", {
	top: 5,
	ignore: ["dependabot[bot]"],
	onWarning(event) {
		if (event.reason === "blame-failed") {
			console.warn(event.rel, event.stderr);
		} else {
			console.warn(event.reason);
		}
	},
});

for (const { name, lines } of authors) console.log(name, lines);
```

The Node.js API resolves relative paths from the working directory. Use
`contributorsForFile` for synchronous calls. Omit `top` to get every contributor.
To reuse rankings between script runs, pass `cache: true` and call `flushCache()`
after processing the files. The Starlight plugin handles this automatically.

## Warnings

The default handler logs each distinct warning once per process. You can pass
your own `onWarning` function to the Node.js API. It receives one `BlameWarning`
object with a `reason` field.

| Reason              | What to check                                                      |
| ------------------- | ------------------------------------------------------------------ |
| `git-not-found`     | Install Git and make sure the build process can find it on `PATH`. |
| `not-a-git-repo`    | Run the build with the source checkout available.                  |
| `file-outside-repo` | Check whether the resolved file or symlink leaves the repository.  |
| `blame-failed`      | Check `event.rel` and `event.stderr`. The file may be untracked.   |
| `shallow-repo`      | [Fetch the full history](../ci/). The list may be incomplete.      |

If Git cannot read a file, the component omits its credits and the rest of the site
still builds. Starlight’s generated 404 page needs no source file.
