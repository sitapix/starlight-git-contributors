import { hash, randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { gitText } from "./git.ts";
import type { RankedContributor } from "./git-blame.ts";

const SCHEMA_VERSION = 3;

interface CacheFile {
	schema: number;
	head: string;
	mailmap: string | null;
	/** Repo-relative paths let a restored cache survive checkout directory changes. */
	entries: Record<string, unknown>;
}

interface CacheState {
	data: CacheFile;
	dirty: boolean;
	path: string | null;
}

// The integration and the Vite-rendered component have separate module graphs.
// Share state in this process and flush before Astro starts prerender workers.
declare global {
	var __starlightGitContributorsCacheV3: Map<string, CacheState> | undefined;
}
globalThis.__starlightGitContributorsCacheV3 ??= new Map<string, CacheState>();
const memo = globalThis.__starlightGitContributorsCacheV3;

function digest(path: string): string | null {
	try {
		return hash("sha256", readFileSync(path));
	} catch {
		return null;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCacheFile(value: unknown): value is CacheFile {
	return (
		isRecord(value) &&
		value.schema === SCHEMA_VERSION &&
		typeof value.head === "string" &&
		/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value.head) &&
		(typeof value.mailmap === "string" || value.mailmap === null) &&
		isRecord(value.entries)
	);
}

function readCacheFile(path: string): CacheFile | null {
	try {
		const data: unknown = JSON.parse(readFileSync(path, "utf8"));
		return isCacheFile(data) ? data : null;
	} catch {
		return null;
	}
}

function isRanking(value: unknown): value is RankedContributor[] {
	return (
		Array.isArray(value) &&
		value.every(
			(item) =>
				isRecord(item) &&
				typeof item.name === "string" &&
				typeof item.email === "string" &&
				typeof item.lines === "number" &&
				Number.isSafeInteger(item.lines) &&
				item.lines > 0,
		)
	);
}

function relKey(repoRoot: string, absFile: string): string {
	return relative(repoRoot, absFile).replaceAll(sep, "/");
}

function getCacheState(repoRoot: string): CacheState {
	const existing = memo.get(repoRoot);
	if (existing) return existing;

	const state = loadCache(repoRoot);
	memo.set(repoRoot, state);
	return state;
}

function loadCache(repoRoot: string): CacheState {
	const gitDir = join(repoRoot, ".git");
	// Worktrees may have a .git file. Never reuse incomplete history from a
	// shallow clone after the clone is deepened, even when HEAD stays put.
	const persist =
		existsSync(join(gitDir, "HEAD")) && !existsSync(join(gitDir, "shallow"));
	const head = persist ? gitText(repoRoot, ["rev-parse", "HEAD"]) : null;
	const state: CacheState = {
		data: {
			schema: SCHEMA_VERSION,
			head: head ?? "",
			mailmap: digest(join(repoRoot, ".mailmap")),
			entries: Object.create(null),
		},
		dirty: false,
		path: head
			? join(
					gitDir,
					"info",
					`starlight-git-contributors.v${SCHEMA_VERSION}.json`,
				)
			: null,
	};
	if (!state.path) return state;

	const stored = readCacheFile(state.path);
	if (!stored || stored.mailmap !== state.data.mailmap) return state;

	if (stored.head !== head) {
		// A revert can leave identical file contents with different authors.
		// Include both sides of rewritten history. NUL delimiters preserve
		// Unicode, whitespace and newlines in paths without Git quoting.
		const touched = gitText(repoRoot, [
			"log",
			"--format=",
			"--name-only",
			"-z",
			"--no-renames",
			`${stored.head}...${head}`,
			"--",
		]);
		if (touched === null) return state;
		for (const file of touched.split("\0")) delete stored.entries[file];
		state.dirty = true;
	}
	state.data.entries = stored.entries;
	return state;
}

export function getCached(
	repoRoot: string,
	absFilePath: string,
): RankedContributor[] | undefined {
	const { entries } = getCacheState(repoRoot).data;
	const entry = entries[relKey(repoRoot, absFilePath)];
	// Blame reads the working tree, so HEAD alone cannot identify the input.
	if (
		!isRecord(entry) ||
		typeof entry.digest !== "string" ||
		!isRanking(entry.ranking) ||
		entry.digest !== digest(absFilePath)
	)
		return undefined;
	return entry.ranking;
}

export function setCached(
	repoRoot: string,
	absFilePath: string,
	value: RankedContributor[],
): void {
	const fingerprint = digest(absFilePath);
	if (!fingerprint) return;
	const state = getCacheState(repoRoot);
	state.data.entries[relKey(repoRoot, absFilePath)] = {
		digest: fingerprint,
		ranking: value,
	};
	state.dirty = true;
}

/** Batch writes and replace the file atomically so parallel readers always see valid JSON. */
export function flushCache(): void {
	for (const [repoRoot, state] of memo) {
		if (!state.dirty || !state.path) continue;
		const temp = `${state.path}.${randomUUID()}.tmp`;
		try {
			for (const file of Object.keys(state.data.entries)) {
				if (!existsSync(join(repoRoot, file))) delete state.data.entries[file];
			}
			mkdirSync(dirname(state.path), { recursive: true });
			writeFileSync(temp, JSON.stringify(state.data), { mode: 0o600 });
			renameSync(temp, state.path);
			state.dirty = false;
		} catch {
			// Read-only checkouts and concurrent cleanups must not break builds.
			try {
				rmSync(temp, { force: true });
			} catch {
				// Best effort only.
			}
		}
	}
}

/** Start a fresh build, including when Astro is invoked twice in one process. */
export function resetCache(): void {
	memo.clear();
}
