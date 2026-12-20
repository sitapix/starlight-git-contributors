import {
	type ChildProcessWithoutNullStreams,
	spawn,
	spawnSync,
} from "node:child_process";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { getCached, setCached } from "./cache.ts";
import { canonicalize, findRepoRoot, hasGit, isShallowRepo } from "./git.ts";

export interface BlamedLine {
	sha: string;
	author: string;
	email: string;
	timestamp: number;
}

export interface RankedContributor {
	name: string;
	email: string;
	lines: number;
}

export interface RankOptions {
	top?: number;
	ignore?: readonly string[];
}

/**
 * Discriminated union of every warning the blame pipeline emits. A
 * custom handler switches on `event.reason` to read per-case fields
 * directly, skipping any message-string parsing.
 */
export type BlameWarning =
	| { reason: "git-not-found" }
	| { reason: "not-a-git-repo"; filePath: string }
	| { reason: "file-outside-repo"; filePath: string; repoRoot: string }
	| {
			reason: "blame-failed";
			rel: string;
			stderr: string;
			code: number | null;
	  }
	| { reason: "shallow-repo"; repoRoot: string };

export type BlameWarningReason = BlameWarning["reason"];

export type BlameWarningHandler = (event: BlameWarning) => void;

const seenWarnings = new Set<string>();

/** Log each distinct warning once across page renders in this module. */
export function consoleWarnOnce(event: BlameWarning): void {
	const key = JSON.stringify(event);
	if (seenWarnings.has(key)) return;
	seenWarnings.add(key);
	console.warn(`[starlight-git-contributors] ${formatBlameWarning(event)}`);
}

function formatBlameWarning(event: BlameWarning): string {
	switch (event.reason) {
		case "git-not-found":
			return "`git` is not available on PATH. Contributor lists will be empty. Install git or update your CI image.";
		case "not-a-git-repo":
			return `${event.filePath} is not inside a git working tree. Skipping contributor list.`;
		case "file-outside-repo":
			return `${event.filePath} resolves outside the repo root ${event.repoRoot}. Skipping contributor list.`;
		case "blame-failed":
			return `git blame failed for ${event.rel}: ${event.stderr || `exit ${event.code ?? "?"}`}`;
		case "shallow-repo":
			return `Repo at ${event.repoRoot} is a shallow clone. Contributor history is truncated. Set \`fetch-depth: 0\` (GitHub Actions), \`GIT_DEPTH: 0\` (GitLab CI), or \`clone: depth: full\` (Bitbucket Pipelines).`;
	}
}

/**
 * Parse `git blame --line-porcelain` output. With `--line-porcelain`, the
 * full author/mail/time header is repeated for every blamed line, so we
 * emit one record per `\t`-prefixed content line using the most recent
 * header values. Uncommitted modifications (all-zero object ID, author = "Not
 * Committed Yet") are skipped; they aren't real contributions yet.
 */
export function parseBlamePorcelain(porcelain: string): readonly BlamedLine[] {
	if (!porcelain) return [];

	const result: BlamedLine[] = [];
	let sha = "";
	let author = "";
	let email = "";
	let timestamp = 0;

	for (const line of porcelain.split("\n")) {
		if (line.startsWith("\t")) {
			if (
				sha &&
				!/^0+$/.test(sha) &&
				author &&
				author !== "Not Committed Yet"
			) {
				result.push({ sha, author, email, timestamp });
			}
			continue;
		}

		const header = /^([0-9a-f]{7,40}|[0-9a-f]{64}) \d+ \d+(?: \d+)?$/.exec(
			line,
		);
		if (header?.[1]) {
			sha = header[1];
			author = "";
			email = "";
			timestamp = 0;
			continue;
		}

		if (line.startsWith("author ")) author = line.slice(7);
		else if (line.startsWith("author-mail "))
			email = line.slice(12).replace(/^<|>$/g, "");
		else if (line.startsWith("author-time "))
			timestamp = Number.parseInt(line.slice(12), 10) || 0;
	}

	return result;
}

export function rankContributors(
	lines: readonly BlamedLine[],
	options: RankOptions = {},
): RankedContributor[] {
	const tally = new Map<string, RankedContributor>();

	for (const line of lines) {
		const key = line.email.toLowerCase() || line.author.toLowerCase();
		const existing = tally.get(key);
		if (existing) {
			existing.lines += 1;
		} else {
			tally.set(key, { name: line.author, email: line.email, lines: 1 });
		}
	}

	const ranked = [...tally.values()].sort(
		(a, b) => b.lines - a.lines || a.name.localeCompare(b.name),
	);
	return applyRankOptions(ranked, options);
}

export interface BlameOptions {
	filePath: string;
	cwd?: string;
	follow?: boolean;
	ignoreWhitespace?: boolean;
	onWarning?: BlameWarningHandler;
	/** Pass a known repository root to skip discovery. */
	repoRoot?: string | undefined;
}

interface BlameRequest {
	repoRoot: string;
	rel: string;
	args: string[];
}

function prepareBlameRequest(options: BlameOptions): BlameRequest | null {
	const { onWarning } = options;
	const cwd = options.cwd ?? dirname(options.filePath);

	if (!hasGit()) {
		onWarning?.({ reason: "git-not-found" });
		return null;
	}

	const repoRoot = options.repoRoot ?? findRepoRoot(cwd);
	if (!repoRoot) {
		onWarning?.({ reason: "not-a-git-repo", filePath: options.filePath });
		return null;
	}

	// macOS's tmpdir() returns /var/folders/... while the canonical repo
	// root is /private/var/..., so realpath the file end too to keep
	// `path.relative` from producing `../../../` traversal.
	const absFile = canonicalize(resolve(options.filePath));
	const rel = relative(repoRoot, absFile);
	if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
		onWarning?.({
			reason: "file-outside-repo",
			filePath: options.filePath,
			repoRoot,
		});
		return null;
	}

	if (isShallowRepo(repoRoot)) {
		onWarning?.({ reason: "shallow-repo", repoRoot });
	}

	const args = ["blame", "--line-porcelain"];
	if (options.follow !== false) args.push("--follow");
	if (options.ignoreWhitespace !== false) args.push("-w");
	args.push("--", rel.replaceAll(sep, "/"));

	return { repoRoot, rel, args };
}

/**
 * Invoke `git blame --line-porcelain` via spawnSync (argv array, no shell
 * interpolation) and return raw porcelain text. Returns `null` for any
 * failure (no git, not a repo, file outside repo, blame error) and never
 * throws. On failure, the optional `onWarning` callback fires with a
 * structured reason and a human-readable detail, so callers can surface
 * the problem without crashing the build.
 *
 * Defaults: `--follow` (track renames), `-w` (ignore whitespace-only
 * changes so reformatting commits don't reattribute lines).
 */
export function runBlame(options: BlameOptions): string | null {
	const req = prepareBlameRequest(options);
	if (!req) return null;

	const result = spawnSync("git", req.args, {
		cwd: req.repoRoot,
		encoding: "utf8",
		maxBuffer: 50 * 1024 * 1024,
	});

	if (result.status !== 0) {
		options.onWarning?.({
			reason: "blame-failed",
			rel: req.rel,
			stderr: (result.stderr || "").trim(),
			code: result.status ?? null,
		});
		return null;
	}
	return result.stdout;
}

/**
 * Async variant of {@link runBlame}. Uses `child_process.spawn` so callers
 * (e.g. the prewarm step) can run many blames in parallel. Never throws;
 * resolves to `null` on any failure with the same warning semantics as
 * the sync variant.
 */
export function runBlameAsync(options: BlameOptions): Promise<string | null> {
	const req = prepareBlameRequest(options);
	if (!req) return Promise.resolve(null);
	return spawnGitText(req.repoRoot, req.args).then((result) => {
		if (result.status === "ok") return result.stdout;
		options.onWarning?.({
			reason: "blame-failed",
			rel: req.rel,
			stderr: result.stderr,
			code: result.code,
		});
		return null;
	});
}

type SpawnResult =
	| { status: "ok"; stdout: string }
	| { status: "fail"; code: number | null; stderr: string };

function spawnGitText(
	cwd: string,
	args: readonly string[],
): Promise<SpawnResult> {
	return new Promise((resolve) => {
		let stdout = "";
		let stderr = "";
		let proc: ChildProcessWithoutNullStreams;
		try {
			proc = spawn("git", [...args], { cwd, windowsHide: true });
		} catch (e) {
			const message = e instanceof Error ? e.message : String(e);
			resolve({ status: "fail", code: null, stderr: message });
			return;
		}
		proc.stdout.setEncoding("utf8");
		proc.stderr.setEncoding("utf8");
		proc.stdout.on("data", (d: string) => {
			stdout += d;
		});
		proc.stderr.on("data", (d: string) => {
			stderr += d;
		});
		proc.on("error", (e) =>
			resolve({ status: "fail", code: null, stderr: e.message }),
		);
		proc.once("close", (code) => {
			resolve(
				code === 0
					? { status: "ok", stdout }
					: { status: "fail", code, stderr: stderr.trim() },
			);
		});
	});
}

export type ContributorsForFileOptions = RankOptions & {
	/** Defaults to {@link consoleWarnOnce}. Pass a no-op to silence warnings. */
	onWarning?: BlameWarningHandler;
	/** Cache unfiltered rankings so changes to `top` and `ignore` take effect on every read. */
	cache?: boolean;
};

interface CacheLookup {
	repoRoot: string;
	absFile: string;
	hit: RankedContributor[] | undefined;
}

function lookupCache(filePath: string, cache: boolean): CacheLookup | null {
	if (!cache) return null;
	const repoRoot = findRepoRoot(dirname(filePath));
	if (!repoRoot) return null;
	const absFile = canonicalize(resolve(filePath));
	return { repoRoot, absFile, hit: getCached(repoRoot, absFile) };
}

function finalizeBlame(
	porcelain: string | null,
	lookup: CacheLookup | null,
	rank: RankOptions,
): RankedContributor[] {
	if (!porcelain) return [];
	const full = rankContributors(parseBlamePorcelain(porcelain));
	if (lookup) setCached(lookup.repoRoot, lookup.absFile, full);
	return applyRankOptions(full, rank);
}

/** Rank the file’s contributors for `<PageContributors />`. */
export function contributorsForFile(
	filePath: string,
	options: ContributorsForFileOptions = {},
): RankedContributor[] {
	const { onWarning = consoleWarnOnce, cache = false, ...rank } = options;
	const lookup = lookupCache(filePath, cache);
	if (lookup?.hit) return applyRankOptions(lookup.hit, rank);
	const porcelain = runBlame({
		filePath,
		onWarning,
		repoRoot: lookup?.repoRoot,
	});
	return finalizeBlame(porcelain, lookup, rank);
}

/** Async variant of {@link contributorsForFile} sharing the same cache. */
export async function contributorsForFileAsync(
	filePath: string,
	options: ContributorsForFileOptions = {},
): Promise<RankedContributor[]> {
	const { onWarning = consoleWarnOnce, cache = false, ...rank } = options;
	const lookup = lookupCache(filePath, cache);
	if (lookup?.hit) return applyRankOptions(lookup.hit, rank);
	const porcelain = await runBlameAsync({
		filePath,
		onWarning,
		repoRoot: lookup?.repoRoot,
	});
	return finalizeBlame(porcelain, lookup, rank);
}

function applyRankOptions(
	ranking: readonly RankedContributor[],
	options: RankOptions,
): RankedContributor[] {
	const ignore = new Set((options.ignore ?? []).map((s) => s.toLowerCase()));
	const filtered = ranking.filter(
		(r) =>
			!ignore.has(r.email.toLowerCase()) && !ignore.has(r.name.toLowerCase()),
	);
	return typeof options.top === "number"
		? filtered.slice(0, Math.max(0, options.top))
		: filtered;
}
