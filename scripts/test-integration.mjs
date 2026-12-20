// Build an installed tarball from outside the site directory. This exercises
// Node's package loader, Astro's root resolution and the actual Starlight UI.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
	appendFileSync,
	copyFileSync,
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fixtureGit } from "../packages/starlight-git-contributors/libs/test-helpers.ts";

const legacy = process.argv.includes("--legacy");
const parent = legacy ? tmpdir() : resolve(".cache");
mkdirSync(parent, { recursive: true });
const dir = realpathSync(mkdtempSync(join(parent, "sgc-integration-")));
const site = join(dir, "site");
const modules = join(site, "node_modules");
const archive = join(dir, "plugin.tgz");
const gitTrace = join(dir, "git.log");

function createFixture() {
	cpSync("tests/fixture", site, { recursive: true });
	copyFileSync(
		"docs/src/content.config.ts",
		join(site, "src/content.config.ts"),
	);
	const git = fixtureGit(dir);
	git("init", "-q", "-b", "main");

	function commit(name, email) {
		git("add", "site/src");
		git(
			"-c",
			`user.name=${name}`,
			"-c",
			`user.email=${email}`,
			"commit",
			"-qm",
			name,
		);
	}

	commit("Alice & Co", "alice@example.com");
	const page = join(site, "src/content/docs/index.md");
	appendFileSync(page, "\nUne autre ligne.\n");
	commit("Bob", "bob@example.com");
	appendFileSync(page, "\nCorrection automatique.\n".repeat(6));
	commit("Bot", "bot@example.com");
}

function installPlugin() {
	execFileSync("pnpm", [
		"--dir",
		"packages/starlight-git-contributors",
		"pack",
		"--out",
		archive,
	]);
	if (legacy) {
		execFileSync(
			"npm",
			[
				"install",
				"--prefix",
				site,
				"--ignore-scripts",
				"--no-audit",
				"--no-fund",
				"astro@6.4.8",
				"@astrojs/starlight@0.39.3",
				archive,
			],
			{ cwd: dir, stdio: "inherit" },
		);
		return;
	}

	// Reuse the locked dependencies while installing the plugin as real files.
	copyFileSync("docs/package.json", join(site, "package.json"));
	mkdirSync(join(modules, "@astrojs"), { recursive: true });
	for (const pkg of ["astro", "@astrojs/starlight"]) {
		symlinkSync(
			realpathSync(resolve("docs/node_modules", pkg)),
			join(modules, pkg),
			"dir",
		);
	}
	const plugin = join(modules, "starlight-git-contributors");
	mkdirSync(plugin);
	execFileSync("tar", ["-xzf", archive, "--strip-components=1", "-C", plugin]);
}

function checkPackageImport() {
	execFileSync(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			'import plugin from "starlight-git-contributors"; plugin();',
		],
		{ cwd: site },
	);
}

function readPage(path) {
	return readFileSync(join(site, "dist", path), "utf8");
}

function build({ customFooter }) {
	const { bin } = JSON.parse(
		readFileSync(join(modules, "astro/package.json"), "utf8"),
	);
	const result = spawnSync(
		process.execPath,
		[join(modules, "astro", bin.astro), "build", "--root", site],
		{
			cwd: dir,
			encoding: "utf8",
			env: {
				...process.env,
				ASTRO_TELEMETRY_DISABLED: "1",
				CUSTOM_FOOTER: String(customFooter),
				PARALLEL: String(!legacy && !customFooter),
				GIT_TRACE: gitTrace,
			},
		},
	);
	if (result.error) throw result.error;
	const output = result.stdout + result.stderr;
	assert.equal(result.status, 0, output);
	assert.doesNotMatch(output, /git blame failed/);
	return output;
}

function checkDefaultFooter() {
	const log = build({ customFooter: false });
	assert.match(log, /prewarmed git blame for 2 file/);
	const trace = readFileSync(gitTrace, "utf8");
	assert.equal(
		trace.match(/built-in: git blame --line-porcelain/g)?.length,
		2,
		"renderers should reuse exactly one blame per file, even in separate workers",
	);
	const home = readPage("index.html");
	assert.match(home, /<\/footer>\s*<span [^>]*sgc-credit/);
	assert.match(home, /aria-label="Contributeurs de la page"/);
	assert.match(home, /Alice &amp; Co<\/span> et <span [^>]*>Bob<\/span>/);
	assert.doesNotMatch(home, /@example\.com|>Bot<|>Not Committed Yet</);
	assert.match(home, /href="\/handbook\/guide\//);
	assert.equal(
		readPage("guide/index.html").match(/class="sgc-name\b/g)?.length,
		1,
	);
	assert.doesNotMatch(readPage("404.html"), /class="sgc-/);
	const standalone = readPage("standalone/index.html");
	assert.match(standalone, /class="sgc-name\b[^>]*>Bot</);
	assert.doesNotMatch(standalone, /class="sgc-icon\b/);
}

function checkCustomFooter() {
	const log = build({ customFooter: true });
	assert.doesNotMatch(log, /prewarmed git blame/);
	assert.match(log, /Skipping Footer override/);
	const home = readPage("index.html");
	assert.match(home, /<footer id="custom"/);
	assert.match(home, /aria-label="Authors"/);
	assert.match(home, /class="sgc-icon\b[^>]*>\s*<svg/);
	assert.doesNotMatch(home, /sgc-credit|>Bob<|>Alice &amp; Co</);
}

try {
	createFixture();
	installPlugin();
	checkPackageImport();
	checkDefaultFooter();
	checkCustomFooter();
	console.log(
		`Packed plugin passed on ${legacy ? "Astro 6" : "Astro 7"} with default and custom footers.`,
	);
} finally {
	rmSync(dir, { recursive: true, force: true });
}
