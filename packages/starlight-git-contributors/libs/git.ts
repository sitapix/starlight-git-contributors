import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Read Git output without stripping leading whitespace from file names. */
export function gitText(cwd: string, args: readonly string[]): string | null {
	const result = spawnSync("git", args, { cwd, encoding: "utf8" });
	return result.status === 0 ? result.stdout.trimEnd() : null;
}

let gitAvailable: boolean | undefined;

export function hasGit(): boolean {
	gitAvailable ??= gitText(process.cwd(), ["--version"]) !== null;
	return gitAvailable;
}

export function canonicalize(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

const repoRoots = new Map<string, string | null>();

/**
 * Find the nearest .git directory or worktree file without spawning Git
 * for every document. This does not follow GIT_DIR or GIT_WORK_TREE.
 */
export function findRepoRoot(from: string): string | null {
	const cached = repoRoots.get(from);
	if (cached !== undefined) return cached;

	let dir: string;
	try {
		dir = canonicalize(resolve(from));
	} catch {
		repoRoots.set(from, null);
		return null;
	}
	while (!existsSync(join(dir, ".git"))) {
		const parent = dirname(dir);
		if (parent === dir) {
			repoRoots.set(from, null);
			return null;
		}
		dir = parent;
	}
	repoRoots.set(from, dir);
	return dir;
}

/** Detect a shallow clone without spawning Git for every file during prewarm. */
export function isShallowRepo(from: string): boolean {
	if (existsSync(join(from, ".git", "HEAD"))) {
		return existsSync(join(from, ".git", "shallow"));
	}
	// Worktrees and callers passing a nested directory need Git's resolution.
	return gitText(from, ["rev-parse", "--is-shallow-repository"]) === "true";
}
