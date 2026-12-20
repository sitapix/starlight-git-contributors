import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightGitContributors from "starlight-git-contributors";

const custom = process.env.CUSTOM_FOOTER === "true";
export default defineConfig({
	site: "https://docs.example.com",
	base: "/handbook",
	scopedStyleStrategy: custom ? "where" : "attribute",
	experimental:
		process.env.PARALLEL === "true"
			? { parallelPrerender: { workers: 2 } }
			: {},
	integrations: [
		starlight({
			title: "Handbook",
			locales: { root: { label: "Français", lang: "fr" } },
			pagefind: false,
			components: custom ? { Footer: "./src/Footer.astro" } : {},
			plugins: [
				starlightGitContributors({
					top: 2,
					ignore: ["bot@example.com"],
					prewarm: !custom,
				}),
			],
		}),
	],
});
