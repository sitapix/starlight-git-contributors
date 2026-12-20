import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export function expectDefined<T>(
	value: T | undefined | null,
	message = "expected defined value",
): T {
	if (value === undefined || value === null) throw new Error(message);
	return value;
}

export function temporaryDirectory(t: TestContext, prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

export type FixtureGit = (...args: string[]) => string;

export function initFixtureRepo(
	dir: string,
	email = "alice@example.com",
): FixtureGit {
	const git = fixtureGit(dir);
	git("init", "-q", "-b", "main");
	git("config", "commit.gpgsign", "false");
	git("config", "user.email", email);
	git("config", "user.name", "Alice");
	return git;
}

/** Isolate fixture commits from Git hooks and the invoking user's identity. */
export function fixtureGit(cwd: string): FixtureGit {
	const env: NodeJS.ProcessEnv = {
		...process.env,
		GIT_CONFIG_GLOBAL: devNull,
		GIT_CONFIG_NOSYSTEM: "1",
	};
	for (const key of [
		"GIT_DIR",
		"GIT_WORK_TREE",
		"GIT_INDEX_FILE",
		"GIT_PREFIX",
		"GIT_AUTHOR_NAME",
		"GIT_AUTHOR_EMAIL",
		"GIT_COMMITTER_NAME",
		"GIT_COMMITTER_EMAIL",
		"GIT_AUTHOR_DATE",
		"GIT_COMMITTER_DATE",
	]) {
		delete env[key];
	}
	return (...args: string[]) =>
		execFileSync("git", args, { cwd, encoding: "utf8", env });
}
