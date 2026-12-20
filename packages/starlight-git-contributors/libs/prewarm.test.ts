import { strict as assert } from "node:assert";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, type TestContext, test } from "node:test";

import { flushCache, getCached, resetCache } from "./cache.ts";
import { prewarmCache } from "./prewarm.ts";
import {
	expectDefined,
	type FixtureGit,
	initFixtureRepo,
	temporaryDirectory,
} from "./test-helpers.ts";

beforeEach(resetCache);

function createDocsRepo(t: TestContext): {
	dir: string;
	files: string[];
	git: FixtureGit;
} {
	const dir = realpathSync(temporaryDirectory(t, "sgc-prewarm-"));
	const git = initFixtureRepo(dir);

	const contentDir = join(dir, "src", "content", "docs");
	mkdirSync(contentDir, { recursive: true });
	const files = [
		join(contentDir, "intro.md"),
		join(contentDir, "guide.mdx"),
		join(contentDir, "nested", "deep.md"),
	];
	mkdirSync(join(contentDir, "nested"), { recursive: true });
	for (const f of files) writeFileSync(f, "line one\nline two\n");

	git("add", "-A");
	git("commit", "-q", "-m", "seed content");
	return { dir, files, git };
}

test("prewarmCache: walks the content dir and populates cache for every match", async (t) => {
	const { dir, files } = createDocsRepo(t);
	const result = await prewarmCache({
		contentDir: join(dir, "src", "content"),
		onWarning: () => {},
	});
	assert.equal(result.scanned, files.length, "should scan every md/mdx file");
	assert.ok(result.durationMs >= 0);
	for (const f of files) {
		const hit = expectDefined(getCached(dir, f), `cache miss for ${f}`);
		assert.equal(expectDefined(hit[0]).email, "alice@example.com");
	}
});

test("prewarmCache: returns scanned=0 cleanly when contentDir does not exist", async () => {
	const result = await prewarmCache({
		contentDir: "/does/not/exist/anywhere",
		onWarning: () => {},
	});
	assert.equal(result.scanned, 0);
});

test("prewarmCache: skips dot-dirs and node_modules", async (t) => {
	const { dir } = createDocsRepo(t);
	const contentDir = join(dir, "src", "content");
	for (const folder of [".cache", "node_modules"]) {
		mkdirSync(join(contentDir, folder), { recursive: true });
		writeFileSync(join(contentDir, folder, "skipme.md"), "x\n");
	}

	const result = await prewarmCache({ contentDir, onWarning: () => {} });
	assert.equal(result.scanned, 3);
});

test("prewarmCache: subsequent flush prunes deleted files from disk cache", async (t) => {
	const { dir, files } = createDocsRepo(t);
	await prewarmCache({
		contentDir: join(dir, "src", "content"),
		onWarning: () => {},
	});
	// Delete one file from the working tree without committing.
	const deleted = expectDefined(files[0]);
	const survivor = expectDefined(files[1]);
	rmSync(deleted);
	flushCache();
	assert.equal(
		getCached(dir, deleted),
		undefined,
		"deleted entry should be pruned",
	);
	assert.ok(getCached(dir, survivor), "unaffected entry should remain");
});

test("prewarmCache: matches Starlight Markdown extensions and skips partials", async (t) => {
	const { dir, git } = createDocsRepo(t);
	const contentDir = join(dir, "src/content/docs");
	for (const ext of ["markdown", "mdown", "mkdn", "mkd", "mdwn", "mdoc"]) {
		writeFileSync(join(contentDir, `page.${ext}`), "test\n");
	}
	writeFileSync(join(contentDir, "_partial.md"), "test\n");
	git("add", "-A");
	git("commit", "-qm", "add variants");
	const result = await prewarmCache({ contentDir, skipUnderscoreFiles: true });
	assert.equal(result.scanned, 9);
	assert.ok(getCached(dir, join(contentDir, "page.markdown")));
	assert.equal(getCached(dir, join(contentDir, "_partial.md")), undefined);
});

test("prewarmCache: one failed file does not stop the worker", async (t) => {
	const { dir, files } = createDocsRepo(t);
	const contentDir = join(dir, "src/content/docs");
	writeFileSync(join(contentDir, "00-untracked.md"), "not in Git\n");

	const warnings: string[] = [];
	const result = await prewarmCache({
		contentDir,
		concurrency: 1,
		onWarning(event) {
			warnings.push(event.reason);
			throw new Error("Warning handler failed");
		},
	});

	assert.deepEqual(warnings, ["blame-failed"]);
	assert.equal(result.scanned, files.length + 1);
	for (const file of files) assert.ok(getCached(dir, file));
});
