import { type Dirent, readdirSync } from "node:fs";
import { join } from "node:path";

import {
	type BlameWarningHandler,
	consoleWarnOnce,
	contributorsForFileAsync,
} from "./git-blame.ts";

export const DEFAULT_CONCURRENCY = 8;
const DEFAULT_EXTENSIONS = [
	".md",
	".mdx",
	".mdoc",
	".markdown",
	".mdown",
	".mkdn",
	".mkd",
	".mdwn",
] as const;

export interface PrewarmOptions {
	/** Directory to scan recursively, skipping hidden paths and `node_modules`. */
	contentDir: string;
	/** File extensions to include. Defaults to Starlight's Markdown variants, MDX and Markdoc. */
	extensions?: readonly string[];
	/** Match the Starlight loader by skipping file names starting with an underscore. */
	skipUnderscoreFiles?: boolean;
	/** Max parallel `git blame` subprocesses. Defaults to 8. */
	concurrency?: number;
	onWarning?: BlameWarningHandler;
}

export interface PrewarmResult {
	scanned: number;
	durationMs: number;
}

/** Populate the build cache before Astro starts rendering pages. */
export async function prewarmCache(
	options: PrewarmOptions,
): Promise<PrewarmResult> {
	const start = Date.now();
	const requested = options.concurrency ?? DEFAULT_CONCURRENCY;
	const concurrency = Number.isFinite(requested)
		? Math.max(1, Math.floor(requested))
		: DEFAULT_CONCURRENCY;
	const onWarning = options.onWarning ?? consoleWarnOnce;
	const files = findContentFiles(options);

	// Workers take one file at a time from the same iterator.
	const pending = files.values();
	async function worker(): Promise<void> {
		for (const file of pending) {
			try {
				await contributorsForFileAsync(file, { cache: true, onWarning });
			} catch {
				// A failed prewarm can be retried when the page renders.
			}
		}
	}

	const workerCount = Math.min(concurrency, files.length);
	await Promise.all(Array.from({ length: workerCount }, worker));
	return { scanned: files.length, durationMs: Date.now() - start };
}

function findContentFiles(options: PrewarmOptions): string[] {
	const extensions = options.extensions ?? DEFAULT_EXTENSIONS;
	const files: string[] = [];

	function visit(dir: string): void {
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const { name } = entry;
			if (name.startsWith(".") || name === "node_modules") continue;
			if (entry.isDirectory()) {
				visit(join(dir, name));
				continue;
			}
			if (!entry.isFile()) continue;
			if (options.skipUnderscoreFiles && name.startsWith("_")) continue;
			if (extensions.some((ext) => name.endsWith(ext))) {
				files.push(join(dir, name));
			}
		}
	}

	visit(options.contentDir);
	return files;
}
