import { strict as assert } from "node:assert";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, type TestContext, test } from "node:test";
import { flushCache, getCached, resetCache } from "./cache.ts";
import { contributorsForFile } from "./git-blame.ts";
import {
	expectDefined,
	type FixtureGit,
	fixtureGit,
	initFixtureRepo,
	temporaryDirectory,
} from "./test-helpers.ts";

const cacheOptions = { cache: true, onWarning: () => {} };

beforeEach(resetCache);

function createRepo(t: TestContext): {
	dir: string;
	filePath: string;
	git: FixtureGit;
} {
	const dir = realpathSync(temporaryDirectory(t, "sgc-cache-"));
	const git = initFixtureRepo(dir);

	const filePath = join(dir, "page.md");
	writeFileSync(filePath, "alpha\nbeta\n");
	git("add", "page.md");
	git("commit", "-q", "-m", "init");

	return { dir, filePath, git };
}

function cacheFilePath(dir: string): string {
	return join(dir, ".git", "info", "starlight-git-contributors.v3.json");
}

test("cache: cold miss writes cache on flush, warm hit reads from cache", (t) => {
	const { dir, filePath } = createRepo(t);
	const cold = contributorsForFile(filePath, cacheOptions);
	assert.equal(cold.length, 1);
	assert.equal(expectDefined(cold[0]).email, "alice@example.com");

	// Writes are batched: cache file should not exist until flush.
	assert.equal(
		existsSync(cacheFilePath(dir)),
		false,
		"cache file should not exist before flush",
	);
	flushCache();
	assert.equal(
		existsSync(cacheFilePath(dir)),
		true,
		"cache file should exist after flush",
	);

	// Tamper with cache to a sentinel value, then verify next call reads it.
	const stored = JSON.parse(readFileSync(cacheFilePath(dir), "utf8"));
	stored.entries["page.md"].ranking = [
		{ name: "Sentinel", email: "sentinel@example.com", lines: 99 },
	];
	writeFileSync(cacheFilePath(dir), JSON.stringify(stored));

	resetCache(); // clear in-memory memo so disk gets re-read
	const warm = contributorsForFile(filePath, cacheOptions);
	const head = expectDefined(warm[0]);
	assert.equal(head.name, "Sentinel", "should read sentinel from cache");
	assert.equal(head.lines, 99);
});

test("cache: HEAD move invalidates only files that changed in the diff", (t) => {
	const { dir, filePath, git } = createRepo(t);
	const otherPath = join(dir, "other.md");
	writeFileSync(otherPath, "x\n");
	git("add", "other.md");
	git("commit", "-q", "-m", "add other");

	// Populate cache for both files.
	contributorsForFile(filePath, cacheOptions);
	contributorsForFile(otherPath, cacheOptions);
	flushCache();

	// Touch only `otherPath` with a new commit.
	writeFileSync(otherPath, "x\ny\n");
	git("add", "other.md");
	git("commit", "-q", "-m", "touch other");

	resetCache();

	// First call after HEAD move loads the cache and applies invalidation.
	contributorsForFile(filePath, cacheOptions);

	assert.notEqual(
		getCached(dir, filePath),
		undefined,
		"unchanged file should still be in cache",
	);
	assert.equal(
		getCached(dir, otherPath),
		undefined,
		"changed file should be invalidated",
	);
});

test("cache: mailmap change invalidates everything", (t) => {
	const { dir, filePath } = createRepo(t);
	contributorsForFile(filePath, cacheOptions);
	flushCache();
	assert.equal(existsSync(cacheFilePath(dir)), true);

	writeFileSync(
		join(dir, ".mailmap"),
		"Alice <new@example.com> <alice@example.com>\n",
	);

	resetCache();

	contributorsForFile(filePath, cacheOptions);

	const fresh = expectDefined(
		getCached(dir, filePath),
		"expected fresh cache entry",
	);
	assert.equal(
		expectDefined(fresh[0]).email,
		"new@example.com",
		"mailmap should have rewritten the email",
	);
});

test("cache: corrupt JSON does not crash; falls back to blame", (t) => {
	const { dir, filePath } = createRepo(t);
	writeFileSync(cacheFilePath(dir), "{ not valid json");

	const result = contributorsForFile(filePath, cacheOptions);
	assert.equal(result.length, 1);
	assert.equal(expectDefined(result[0]).email, "alice@example.com");
});

test("cache: drifted entry shape is treated as a miss", (t) => {
	const { dir, filePath } = createRepo(t);
	contributorsForFile(filePath, cacheOptions);
	flushCache();

	// Keep the cache metadata valid while corrupting a single entry.
	const stored = JSON.parse(readFileSync(cacheFilePath(dir), "utf8"));
	stored.entries["page.md"] = "not-an-array";
	writeFileSync(cacheFilePath(dir), JSON.stringify(stored));

	resetCache();
	const fresh = contributorsForFile(filePath, cacheOptions);
	assert.equal(fresh.length, 1);
	assert.equal(expectDefined(fresh[0]).email, "alice@example.com");
});

test("cache: applyRankOptions filters and slices cached rankings", (t) => {
	const dir = realpathSync(temporaryDirectory(t, "sgc-rank-"));
	const git = initFixtureRepo(dir);

	const filePath = join(dir, "page.md");

	writeFileSync(filePath, "a\nb\nc\n");
	git("add", "page.md");
	git("commit", "-q", "-m", "alice");

	git("config", "user.email", "bob@example.com");
	git("config", "user.name", "Bob");
	writeFileSync(filePath, "a\nb\nc\nd\nB\n");
	git("add", "page.md");
	git("commit", "-q", "-m", "bob");

	// First populate the unfiltered ranking in cache.
	const all = contributorsForFile(filePath, cacheOptions);
	assert.equal(all.length, 2);

	const topOne = contributorsForFile(filePath, {
		...cacheOptions,
		top: 1,
	});
	assert.equal(topOne.length, 1);
	assert.equal(expectDefined(topOne[0]).name, "Alice");

	const noBob = contributorsForFile(filePath, {
		...cacheOptions,
		ignore: ["bob@example.com"],
	});
	assert.equal(noBob.length, 1);
	assert.equal(expectDefined(noBob[0]).name, "Alice");
});

test("cache: uncommitted edits and restores invalidate at the same HEAD", (t) => {
	const { filePath } = createRepo(t);
	const read = () => contributorsForFile(filePath, { cache: true });
	assert.equal(read()[0]?.lines, 2);
	writeFileSync(filePath, "alpha\nnew line\n");
	assert.equal(read()[0]?.lines, 1);
	flushCache();
	resetCache();
	writeFileSync(filePath, "alpha\nbeta\n");
	assert.equal(read()[0]?.lines, 2);
});

test("cache: reverts can change authors without changing the file contents", (t) => {
	const { dir, git } = createRepo(t);
	const name = "文档 with spaces.md";
	const filePath = join(dir, name);
	git("mv", "page.md", name);
	git("commit", "-qm", "move");
	assert.equal(
		contributorsForFile(filePath, { cache: true })[0]?.name,
		"Alice",
	);
	flushCache();
	writeFileSync(filePath, "different\n");
	git("commit", "-qam", "change");
	git("config", "user.name", "Bob");
	git("config", "user.email", "bob@example.com");
	git("revert", "--no-edit", "HEAD");
	resetCache();
	assert.equal(contributorsForFile(filePath, { cache: true })[0]?.name, "Bob");
});

test("cache: shallow history does not persist after deepening a clone", (t) => {
	const { dir, filePath, git } = createRepo(t);
	writeFileSync(filePath, "alpha\nbeta\nthird\n");
	git(
		"-c",
		"user.name=Bob",
		"-c",
		"user.email=bob@example.com",
		"commit",
		"-qam",
		"add line",
	);
	git("clone", "-q", "--no-local", "--depth=1", ".", "clone");
	const clone = join(dir, "clone");
	const read = () => contributorsForFile(join(clone, "page.md"), cacheOptions);
	assert.equal(read()[0]?.name, "Bob");
	flushCache();
	assert.equal(existsSync(cacheFilePath(clone)), false);
	fixtureGit(clone)("fetch", "-q", "--unshallow");
	resetCache();
	assert.equal(read()[0]?.name, "Alice");
});
