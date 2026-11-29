import { spawn, spawnSync } from "node:child_process";
import { createHash, type Hash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync, existsSync } from "node:fs";
import { join } from "node:path";
import { dynamicShellSyntaxIn, normalize } from "./shell.ts";
import { getCleanEnv } from "./utils.ts";
import { getProjectConfig } from "./state.ts";
import { normalizeGitCommands } from "../policies/git.ts";
import { liveMutationIn } from "../policies/destructive.ts";
import { isSettingsTamper } from "../policies/tamper.ts";
import { audit } from "./audit.ts";

export function detectVerifyCommand(root: string): string | undefined {
	if (process.env.WORKFLOW_GUARD_VERIFY !== undefined) {
		const cmd = process.env.WORKFLOW_GUARD_VERIFY.trim();
		return cmd || undefined;
	}
	const cfg = getProjectConfig(root);
	if (typeof cfg.verifyCommand === "string") {
		const cmd = cfg.verifyCommand.trim();
		return cmd || undefined;
	}
	try {
		const pkgPath = join(root, "package.json");
		if (existsSync(pkgPath)) {
			const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
				scripts?: Record<string, string>;
			};
			if (pkg.scripts?.test) return "npm test";
			if (pkg.scripts?.typecheck) return "npm run typecheck";
			if (pkg.scripts?.check) return "npm run check";
			if (pkg.scripts?.build) return "npm run build";
		}
	} catch {}

	if (existsSync(join(root, "Cargo.toml"))) {
		return "cargo test";
	}
	if (existsSync(join(root, "go.mod"))) {
		return "go test ./...";
	}
	if (
		existsSync(join(root, "pytest.ini")) ||
		existsSync(join(root, "pyproject.toml")) ||
		existsSync(join(root, "setup.py"))
	) {
		return "pytest";
	}
	if (existsSync(join(root, "deno.json")) || existsSync(join(root, "deno.jsonc"))) {
		return "deno test";
	}

	return undefined;
}

export type VerifyCommandSource = "environment" | "project-config" | "auto-detected" | null;

/**
 * Where `detectVerifyCommand` got its answer.
 *
 * The effective command alone cannot tell an operator which lever to move. A
 * project that reports `verifyCommand` with no project config is running the
 * auto-detected command, and a null means no command is configured or
 * detectable at all.
 */
export function verifyCommandSource(root: string): VerifyCommandSource {
	if (process.env.WORKFLOW_GUARD_VERIFY !== undefined) {
		return process.env.WORKFLOW_GUARD_VERIFY.trim() ? "environment" : null;
	}
	const configured = getProjectConfig(root).verifyCommand;
	if (typeof configured === "string" && configured.trim()) return "project-config";
	return detectVerifyCommand(root) ? "auto-detected" : null;
}

/**
 * What a verification run proved. `unknown` is the timeout outcome: the command
 * never finished, so it is evidence of neither passing nor failing work.
 */
export type VerifyOutcome = "passed" | "failed" | "unknown";

/**
 * Truncates and snips verification stdout/stderr for token efficiency.
 * When a test suite or compiler passes, verbose log lines are trimmed to a
 * concise summary. When it fails, failure context, error markers, and stack
 * traces are prioritized.
 *
 * A timed-out run gets its own label. Borrowing the passing label told the agent
 * "all tests passing" about a suite that never finished, and borrowing the
 * failing one invented a failure that does not exist.
 */
export function snipVerifyOutput(output: string, outcome: VerifyOutcome, maxLines = 40): string {
	if (!output) return "(no output)";
	const lines = output.trim().split("\n");
	if (lines.length <= maxLines) return output.trim();

	const head = lines.slice(0, 5).join("\n");

	if (outcome === "passed") {
		const tail = lines.slice(-15).join("\n");
		return `${head}\n... [${lines.length - 20} lines omitted - all tests passing] ...\n${tail}`;
	}

	if (outcome === "unknown") {
		const tail = lines.slice(-20).join("\n");
		return `${head}\n... [${lines.length - 25} lines omitted - outcome unknown, the run did not finish] ...\n${tail}`;
	}

	const errorLines: string[] = [];
	for (const line of lines) {
		if (/(?:fail|error|exception|panic|assert|reject|expected|received|err:)/i.test(line)) {
			errorLines.push(line);
		}
	}

	const tail = lines.slice(-20).join("\n");
	const errorSummary = errorLines.slice(-15).join("\n");

	return [
		head,
		`\n--- [Verification Failed: ${lines.length} total lines captured] ---`,
		errorSummary ? `Key Failures:\n${errorSummary}` : "",
		`Output Tail:\n${tail}`,
	]
		.filter(Boolean)
		.join("\n");
}

export function getCurrentGitCommitHash(root: string): string | undefined {
	try {
		const res = spawnSync("git", ["rev-parse", "HEAD"], {
			cwd: root,
			encoding: "utf8",
			timeout: 5_000,
		});
		if (res.status === 0 && res.stdout.trim()) {
			return res.stdout.trim();
		}
	} catch {}
	return undefined;
}

export function getGitStatusSummary(root: string): string | undefined {
	try {
		const res = spawnSync("git", ["status", "--porcelain"], {
			cwd: root,
			encoding: "utf8",
			timeout: 5_000,
		});
		if (res.status === 0) {
			return res.stdout.trim();
		}
	} catch {}
	return undefined;
}

// One warning per unreadable/unopenable untracked entry per process: the
// fingerprint skips the entry (fail-open per entry, path still hashed) but
// the durable audit trail must name it, since evidence binding silently
// excludes its contents from the worktree identity.
const fingerprintSkipWarnings = new Set<string>();

function warnFingerprintSkip(root: string, file: string, detail: string): void {
	const key = `${root}\0${file}`;
	if (fingerprintSkipWarnings.has(key)) return;
	fingerprintSkipWarnings.add(key);
	try {
		audit({
			ts: new Date().toISOString(),
			tool: "worktree-fingerprint",
			decision: "allow",
			phase: "event",
			reason: `fingerprint_entry_skipped: untracked entry '${file}' could not be read (${detail}); its contents are excluded from the worktree fingerprint`,
			input: { root, file },
		});
	} catch {}
}

/**
 * Content hash over tracked repository content only: the index listing
 * (staged/tracked blob hashes) plus the worktree-vs-index diff (unstaged
 * edits). Review evidence binds to this fingerprint, not to the full one:
 * untracked scratch files are not part of the reviewed diff, so creating,
 * modifying, or deleting them must never invalidate a recorded approval.
 */
function trackedContentHash(root: string): Hash | undefined {
	const staged = spawnSync("git", ["ls-files", "--stage", "-z"], {
		cwd: root,
		encoding: "utf8",
		timeout: 5_000,
	});
	const unstaged = spawnSync("git", ["diff", "--no-ext-diff", "--"], {
		cwd: root,
		encoding: "utf8",
		timeout: 5_000,
	});
	if (staged.status !== 0 || unstaged.status !== 0) return undefined;
	return createHash("sha256").update(staged.stdout).update(unstaged.stdout);
}

export function getTrackedWorktreeFingerprint(root: string): string | undefined {
	try {
		return trackedContentHash(root)?.digest("hex");
	} catch {}
	return undefined;
}

export function getGitWorktreeFingerprint(root: string): string | undefined {
	try {
		// Index listing captures the exact staged/tracked content (blob hashes);
		// a worktree-vs-index diff captures unstaged edits; untracked file
		// contents cover files git does not yet track. Together these bind the
		// fingerprint to file contents regardless of whether HEAD exists, so
		// freshly initialized (commitless) repositories are covered too.
		const hash = trackedContentHash(root);
		if (!hash) return undefined;
		const untracked = spawnSync("git", ["ls-files", "--others", "--exclude-standard", "-z"], {
			cwd: root,
			encoding: "utf8",
			timeout: 5_000,
		});
		if (untracked.status !== 0) return undefined;
		for (const file of untracked.stdout.split("\0").filter(Boolean).sort()) {
			// The path itself is always part of the fingerprint, so a skipped
			// entry still binds its presence even when its contents do not.
			hash.update("\0" + file + "\0");
			try {
				// Classify with lstat (never follows the final component):
				// git's untracked listing treats a symlink as a file whose
				// content is the target string, so hash link bytes for
				// symlinks - a symlink to a directory (readFileSync throws
				// EISDIR), a broken link, or a link whose target changes
				// contents are all bound by the link itself, matching git.
				const stats = lstatSync(join(root, file));
				if (stats.isSymbolicLink()) {
					hash.update(readlinkSync(join(root, file)));
				} else if (stats.isFile()) {
					hash.update(readFileSync(join(root, file)));
				} else {
					// FIFOs, sockets, devices: opening them can block or fail
					// and they have no stable hashable content - bind their
					// identity by path (above) and file mode.
					hash.update(`special:${stats.mode}`);
				}
			} catch (error) {
				// A single unreadable entry must never void the whole
				// fingerprint: that made review/verification evidence
				// permanently unfresh for the worktree. Skip its contents
				// and name the entry in the audit trail instead.
				warnFingerprintSkip(root, file, error instanceof Error ? error.message : String(error));
			}
		}
		return hash.digest("hex");
	} catch {}
	return undefined;
}

// Verification timeout: WORKFLOW_GUARD_VERIFY_TIMEOUT_MS env wins, then the
// project config verifyTimeoutMs, then the 30s default. The 30s default is
// too short for large suites (this repository's own suite exceeds it), so
// projects can raise it without changing the verify command.
export function resolveVerifyTimeoutMs(root: string): number {
	const envValue = Number(process.env.WORKFLOW_GUARD_VERIFY_TIMEOUT_MS);
	if (Number.isFinite(envValue) && envValue > 0) return envValue;
	const configured = getProjectConfig(root).verifyTimeoutMs;
	return typeof configured === "number" && Number.isFinite(configured) && configured > 0 ? configured : 30_000;
}

/**
 * Render a verification timeout limit for anything the agent reads.
 *
 * Sub-second limits are exercised by tests, and a bare `Math.round(ms/1000)`
 * reports those as "0s", which reads as no limit at all. Both the block reason
 * and the timed-out output tail render through here so they cannot disagree.
 *
 * The non-finite fallback is defensive only: `timedOut`/`timeoutMs` are set in
 * one place, from the same argument Node coerced into a valid timer delay, so a
 * real timeout always carries a finite positive value here.
 */
export function formatTimeoutLimit(timeoutMs: number | undefined): string {
	if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) return "the verification timeout";
	return timeoutMs < 1000 ? `${timeoutMs}ms` : `${Math.round(timeoutMs / 1000)}s`;
}

export interface VerifyRun {
	passed: boolean;
	output: string;
	durationMs: number;
	/**
	 * Set when the command was killed at the timeout rather than exiting on its
	 * own. A timeout is not a failing assertion: it says nothing about whether
	 * the change is correct, and the remedy is a longer limit, not a code fix.
	 * Callers that report a reason must attribute it, or the agent chases a
	 * failure that does not exist.
	 */
	timedOut?: boolean;
	timeoutMs?: number;
}

/**
 * The part of a verification run that gets recorded as evidence. `timeoutMs`
 * travels with `timedOut` so a summary can name the limit at its own precision
 * instead of guessing at it.
 */
export type VerifyOutcomeFields = Pick<VerifyRun, "passed" | "output" | "timedOut" | "timeoutMs"> & { durationMs?: number };

export async function runVerify(
	command: string,
	root: string,
	timeoutMs = 30_000,
): Promise<VerifyRun> {
	const start = Date.now();
	const allowLive = process.env.WORKFLOW_GUARD_ALLOW_LIVE === "1";

	if (!allowLive) {
		const dynamicSyntax = dynamicShellSyntaxIn(command);
		if (dynamicSyntax) {
			return {
				passed: false,
				output: `Verification command blocked: contains ${dynamicSyntax}`,
				durationMs: 0,
			};
		}
		const normalized = normalizeGitCommands(normalize(command));
		const liveCheck = liveMutationIn(normalized);
		if (liveCheck) {
			return {
				passed: false,
				output: `Verification command blocked: contains live destructive command (${liveCheck})`,
				durationMs: 0,
			};
		}
		if (isSettingsTamper(command)) {
			return {
				passed: false,
				output: "Verification command blocked: contains settings tamper command",
				durationMs: 0,
			};
		}
	}

	return new Promise((resolve) => {
		let output = "";
		let timer: NodeJS.Timeout | undefined;
		let timedOut = false;
		let child: ReturnType<typeof spawn>;
		try {
			child = spawn(command, {
				cwd: root,
				shell: true,
				detached: process.platform !== "win32",
				env: getCleanEnv(),
				stdio: ["ignore", "pipe", "pipe"],
			});
		} catch (err: unknown) {
			return resolve({
				passed: false,
				output: `(spawn failed: ${err instanceof Error ? err.message : "unknown error"})`,
				durationMs: Date.now() - start,
			});
		}

		timer = setTimeout(() => {
			timedOut = true;
			void terminateProcessTree(child.pid, () => child.kill("SIGKILL")).finally(() => {
				resolve({
					passed: false,
					output: output + `\n(Verification timed out after ${formatTimeoutLimit(timeoutMs)})`,
					durationMs: Date.now() - start,
					timedOut: true,
					timeoutMs,
				});
			});
		}, timeoutMs);

		child.stdout?.on("data", (d) => {
			output += d.toString();
			if (output.length > 50_000) output = output.slice(-50_000);
		});
		child.stderr?.on("data", (d) => {
			output += d.toString();
			if (output.length > 50_000) output = output.slice(-50_000);
		});
		child.on("close", (code) => {
			if (timer) clearTimeout(timer);
			if (timedOut) return;
			resolve({ passed: code === 0, output, durationMs: Date.now() - start });
		});
		child.on("error", (err) => {
			if (timer) clearTimeout(timer);
			if (timedOut) return;
			resolve({ passed: false, output: `(spawn failed: ${err.message})`, durationMs: Date.now() - start });
		});
	});
}

type WindowsTreeKiller = (pid: number) => Promise<void>;

function killWindowsProcessTree(pid: number): Promise<void> {
	return new Promise((resolve, reject) => {
		let settled = false;
		let killer: ReturnType<typeof spawn> | undefined;
		const finish = (err?: Error) => {
			if (!settled) {
				settled = true;
				clearTimeout(cleanupTimer);
				err ? reject(err) : resolve();
			}
		};
		const cleanupTimer = setTimeout(() => {
			try { killer?.kill("SIGKILL"); } catch {}
			finish(new Error("taskkill timed out"));
		}, 5_000);
		try {
			killer = spawn("taskkill", ["/pid", String(pid), "/t", "/f"], { stdio: "ignore" });
			killer.once("close", (code) => finish(code === 0 ? undefined : new Error(`taskkill exited ${code}`)));
			killer.once("error", (err) => finish(err));
		} catch (err) {
			finish(err instanceof Error ? err : new Error("taskkill failed"));
		}
	});
}

export async function terminateProcessTree(
	pid: number | undefined,
	fallbackKill: () => void,
	platform: NodeJS.Platform = process.platform,
	windowsTreeKiller: WindowsTreeKiller = killWindowsProcessTree,
): Promise<void> {
	try {
		if (platform === "win32" && pid) {
			await windowsTreeKiller(pid);
		} else if (pid) {
			process.kill(-pid, "SIGKILL");
		} else {
			fallbackKill();
		}
	} catch {
		try {
			fallbackKill();
		} catch {}
	}
}
