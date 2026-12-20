import { fileURLToPath } from "node:url";

import type { AstroIntegration } from "astro";

import { flushCache, resetCache } from "./cache.ts";
import { prewarmCache } from "./prewarm.ts";
import { vitePluginStarlightGitContributors } from "./vite.ts";

export interface ResolvedOptions {
	overrideFooter: boolean;
	top: number;
	ignore: readonly string[];
	ariaLabel: string | undefined;
	prewarm: boolean;
	prewarmConcurrency: number;
}

export const FOOTER_OVERRIDE_PATH =
	"starlight-git-contributors/overrides/Footer.astro";
export const INTEGRATION_NAME = "starlight-git-contributors-integration";
export const FOOTER_CONFLICT_WARNING =
	"Skipping Footer override: another `components.Footer` is already configured. " +
	"Import `PageContributors` into your own Footer, or pass " +
	"`starlightGitContributors({ overrideFooter: false })` to silence this warning.";

export type FooterDecision =
	| { kind: "wire"; footerPath: typeof FOOTER_OVERRIDE_PATH }
	| { kind: "skip-conflict"; warning: string }
	| { kind: "skip-silent" };

export function decideFooterAction(
	overrideFooter: boolean,
	existingFooter: string | undefined,
): FooterDecision {
	if (!overrideFooter) return { kind: "skip-silent" };
	if (existingFooter !== undefined) {
		return { kind: "skip-conflict", warning: FOOTER_CONFLICT_WARNING };
	}
	return { kind: "wire", footerPath: FOOTER_OVERRIDE_PATH };
}

export function buildIntegration(opts: ResolvedOptions): AstroIntegration {
	let contentDir: string | undefined;
	return {
		name: INTEGRATION_NAME,
		hooks: {
			"astro:config:setup"({ updateConfig }) {
				const { top, ignore, ariaLabel } = opts;
				const plugin = vitePluginStarlightGitContributors({
					top,
					ignore,
					ariaLabel,
				});
				updateConfig({ vite: { plugins: [plugin] } });
			},
			"astro:config:done"({ config }) {
				contentDir = fileURLToPath(new URL("content/docs/", config.srcDir));
			},
			async "astro:build:start"({ logger }) {
				resetCache();
				if (!opts.prewarm || !contentDir) return;

				const { scanned, durationMs } = await prewarmCache({
					contentDir,
					skipUnderscoreFiles: true,
					concurrency: opts.prewarmConcurrency,
				});
				// Parallel prerender workers have independent global objects.
				// Make the cache available before they start rendering pages.
				flushCache();
				if (scanned > 0) {
					logger.info(
						`prewarmed git blame for ${scanned} file(s) in ${durationMs}ms`,
					);
				}
			},
			"astro:build:done"() {
				flushCache();
			},
		},
	};
}
