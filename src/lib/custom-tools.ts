import { tool } from "@opencode-ai/plugin";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import type { AuditEntry, DogfoodCheck, DogfoodResult, LearningEvidenceKind } from "./types.ts";
import type { ProjectMemoryStore } from "./project-memory.ts";
import {
	exportProjectKnowledge,
	importProjectKnowledge,
	listReviewFollowups,
	recordProjectMemory,
	recordReviewFollowup,
	resolveReviewFollowup,
	searchProjectMemory,
} from "./project-memory.ts";
import { loadLearnerProfile, recordLearningEvidence, selectLearningOpportunity, updateLearnerProfile } from "./learning.ts";
import { isEvidenceFresh, dogfoodEvidence, reviewEvidence, verificationEvidence } from "./evidence.ts";
import {
	getLearningInterventionBudget,
	getOperationProfile,
	getProjectConfig,
	getRalphMaxIterations,
	getLastDogfoodResultForWorkspace,
	getDogfoodDeployMatrix,
	getLastReviewResultForWorkspace,
	getLastVerifyResultForWorkspace,
	getWorkspaceMutationCount,
	getWorkspaceMutationTimestamp,
	getWorkspaceRoot,
	isDogfoodActor,
	isDocumentationRequired,
	isRecoveryCheckpointsEnabled,
	isRalphModeEnabled,
	isReviewRequired,
	isSubagentReviewRequired,
	recordDogfoodResult,
	recordMutation,
	recordReviewResult,
	resolveEffectiveWorkspace,
	resolveSessionBoundWorkspace,
	runWithRuntimeState,
} from "./state.ts";
import { getRalphOutcome } from "../policies/continuation.ts";
import { todoEvidenceReport } from "../policies/todo.ts";
import { existingProjectConfigPath, findGitRoot, loadProjectConfig, projectRootKey } from "./project-config.ts";
import { detectVerifyCommand, getCurrentGitCommitHash, getGitWorktreeFingerprint, getTrackedWorktreeFingerprint, verifyCommandSource } from "./verify.ts";
import { evaluateDogfoodGate } from "./dogfood.ts";
import { buildReviewRubric, type RubricProvenance } from "./review.ts";
import { createGitWorktree, cleanupGitWorktree, validateHostWorktreeDirectory } from "./worktree.ts";
import type { HostWorktreePort } from "./host-worktree.ts";
import { branchHasDocumentationChange } from "../policies/docs.ts";
import { restoreRecoveryCheckpoint } from "./checkpoint.ts";
import { audit, getRecentAuditEntries } from "./audit.ts";
import { guardToolCallImpl } from "./guard-dispatcher.ts";
import { loadedPluginVersion, qualifiedHostVersion } from "./version.ts";
import { gitHygieneSnapshot } from "./hygiene.ts";
import { discoverPlanningSources } from "../policies/planning.ts";
import { secretIn } from "../policies/secrets.ts";
import { currentGitBranch, onProtectedBranch } from "../policies/git.ts";
import { effectiveTodoOwnerSessionID, effectiveTodos, fetchParentSession, fetchParentSessionID, hasActiveTodo } from "../policies/todo.ts";

export function extractReviewFollowups(summary: string): Array<{ severity: "P2" | "P3"; summary: string }> {
	return summary.split(/\r?\n/).map((line) => {
		const trimmed = line.trim();
		const match = trimmed.match(/(?:^|\s)(P[23])(?:\b|[:])/i);
		const severity = match?.[1]?.toUpperCase() as "P2" | "P3" | undefined;
		return { line: trimmed, severity };
	}).filter((finding): finding is { line: string; severity: "P2" | "P3" } => {
		if (!finding.line || !finding.severity) return false;
		const rest = finding.line.replace(new RegExp(`^.*?(?:${finding.severity})\\s*[:\\-]?\\s*`, "i"), "").trim();
		if (!rest || /^(?:none|nil|n\/?a|0|zero|no\s+(?:issues|findings|defects|items|blockers)|clean|passed|ok|none\s+identified)\b/i.test(rest)) {
			return false;
		}
		return true;
	}).map((finding) => ({ severity: finding.severity, summary: finding.line }));
}

export function buildWorkflowGuardSystemGuidance(options: {
	projectMemoryEnabled?: boolean;
	learningEnabled?: boolean;
	recoveryCheckpointsEnabled?: boolean;
	/**
	 * Whether this repository's PR preflight also requires dogfood evidence.
	 * Reported only when the gate is enabled, so an unopted repository never
	 * advertises a requirement it does not have.
	 */
	dogfoodRequired?: boolean;
	isReadOnly?: boolean;
}): string {
	const sections: string[] = [
		"## Workflow Guard & Operational Tools",
		"Workflow Guard enforces safe engineering discipline and provides proactive workflow tools:",
		"- Task Planning: The session's todo list is the unit of visible progress and it gates every file mutation. Call `todowrite` before starting work, keep exactly the real remaining tasks in it, and mark a task completed only after its work is actually done. A completion is checked against recorded work in that task's window, so finishing a task without doing it is blocked. Genuinely read-only tasks (review, investigation, reading) are marked `[read-only]` in their text. Proactively call `guard_next_tasks` at session start or when planning work to discover repository roadmap, plan, and TODO items, and check `guard_status` to inspect branch protection, mutation count, and outstanding verification/review gates.",
	];

	if (!options.isReadOnly) {
		sections.push(
			"- Review & Verification: Before completing tasks or creating PRs, run tests to produce fresh verification evidence, retrieve the review rubric via `guard_review_rubric` (5 core axes: test integrity, task completeness, cleanliness, security, platform), and spawn a reviewer subagent via `task`. The calling session records that subagent's verdict with `record_review`: a reviewer agent's own toolset may not carry the tool, so the caller owns the record.",
			"- Worktree Isolation: When orchestrating parallel subagent tasks with `task`, call `guard_worktree_create` to prevent concurrent file conflicts, and `guard_worktree_cleanup` when finished.",
		);
	}

	sections.push(
		"- Technical Debt: Inspect open P2/P3 review follow-ups with `guard_review_followups` during planning; resolve fixed items with `guard_review_followup_resolve`.",
		"- Policy Simulation: If uncertain whether a command or file edit is permitted, simulate it with `guard_why`.",
		"- Live Documentation: Verify APIs, flags, and library behavior against current sources with `websearch`/`webfetch` rather than guessing from training data. After repeated tool failures with no lookup, Workflow Guard blocks further mutations and shell commands until you consult a live source; grounding clears the block.",
	);

	if (options.projectMemoryEnabled) {
		sections.push(
			"- Project Memory: Proactively call `project_memory_search` before architectural changes or complex implementations. Record durable lessons, architectural decisions, and repo constraints with `project_memory_record`.",
		);
	}

	if (options.learningEnabled) {
		sections.push(
			"- Socratic Learning: When facing non-trivial architectural trade-offs, design choices, or debugging breakthroughs, call `learning_checkpoint`. If selected (intervene: true), ask one concise question via `question` before proceeding, and capture observed understanding with `learning_record`.",
		);
	}

	if (options.dogfoodRequired && !options.isReadOnly) {
		sections.push(
			"- Dogfood Gate: This repository requires a recorded end-to-end run on real hardware before a PR opens. Run the repository's dogfood runner for the change, then record the observed checks with `record_dogfood`. Commit first: the evidence binds to the commit and tracked worktree content, so a later tracked edit or commit makes it stale.",
		);
	}

	if (options.recoveryCheckpointsEnabled) {
		sections.push(
			"- Recovery: If workspace state needs rollback to the pre-run checkpoint, use `guard_recovery_restore`.",
		);
	}

	return sections.join("\n");
}

/** Message a tool returns when its session was interrupted mid-call. */
const ABORTED_MESSAGE = "[workflow-guard] Cancelled: the session was interrupted before this tool finished.";

/**
 * Stop before starting cancellable work when the session is gone.
 *
 * The two hosts name the abort signal differently. OpenCode 2's promise-layer
 * `ToolContext` adds `signal`, and OpenCode 1's `ToolContext` carries `abort`,
 * so both are read and either one cancels the call. A subprocess spawned with
 * `spawnSync` cannot observe an abort mid-flight, so the check is placed before
 * the work rather than during it: a call that has not started yet is cancelled,
 * and one already running finishes and reports normally.
 */
function abortedMessage(toolContext: unknown): string | undefined {
	const signals = toolContext as { signal?: AbortSignal; abort?: AbortSignal } | undefined;
	const aborted = signals?.signal?.aborted || signals?.abort?.aborted;
	return aborted ? ABORTED_MESSAGE : undefined;
}

export function createCustomTools(options: {
	effectiveRoot: string;
	projectMemoryEnabled: boolean;
	learningEnabled: boolean;
	projectMemory: ProjectMemoryStore | undefined;
	followupStore: ProjectMemoryStore | undefined;
	portableMemoryPath: string;
	learningInterventions: Map<string, number>;
	client: unknown;
	/**
	 * Host worktree port. When present and available, creation goes through the
	 * host so the worktree lands in its configured directory and inventory.
	 * Removal stays with the guard's snapshot-then-remove flow regardless.
	 */
	hostWorktree?: HostWorktreePort;
	/**
	 * Probed todo capability for this host, reported in `guard_status`.
	 * Omitted on V1, which has a native todo endpoint and therefore always can
	 * plan; V2 passes its registry probe so a fail-open gate is visible.
	 */
	todoCapability?: () => string;
	/**
	 * Live host version, reported next to the version this build was qualified
	 * against so a mismatch is visible before it becomes a silent no-op.
	 */
	hostVersion?: () => string | undefined;
}) {
	const { effectiveRoot, projectMemoryEnabled, learningEnabled, projectMemory, followupStore, portableMemoryPath, learningInterventions, client, hostWorktree, todoCapability, hostVersion } = options;
	// Resolve the workspace for a tool call from the CALL's own context: an
	// explicit argument first, then the host-provided per-call worktree or
	// directory (even when unusable — the call declared its target), then the
	// session's bound workspace. The plugin-instance default (`effectiveRoot`)
	// is only the last resort — concurrent loops share one guard process, so
	// an instance-derived root must never re-anchor another session's tool
	// execution.
	const resolveCallWorkspace = async (
		toolContext: { sessionID?: string; worktree?: string; directory?: string; signal?: AbortSignal } | undefined,
		explicitDirectory?: string,
	): Promise<string> => {
		if (explicitDirectory) {
			return findGitRoot(explicitDirectory) ?? projectRootKey(explicitDirectory);
		}
		const hostContext = toolContext?.worktree || toolContext?.directory;
		const hostIsFilesystemRoot = hostContext ? resolve(hostContext) === resolve(hostContext, "..") : true;
		if (hostContext && !hostIsFilesystemRoot) {
			return findGitRoot(hostContext) ?? projectRootKey(hostContext);
		}
		return resolveEffectiveWorkspace({ sessionID: toolContext?.sessionID, fallback: effectiveRoot });
	};
	return {
		...(isRecoveryCheckpointsEnabled(effectiveRoot) ? {
			guard_recovery_restore: tool({
				description: "Restore this root session's workspace to its pre-run recovery checkpoint. Refuses if the run has not gone idle or if the workspace changed after that boundary.",
				args: { run: tool.schema.number() },
				execute: async (args, toolContext) => {
					const cancelled = abortedMessage(toolContext);
					if (cancelled) return cancelled;
					if (!Number.isInteger(args.run) || args.run < 1) return "[workflow-guard] Recovery rejected: run must be a positive integer.";
					const parent = await fetchParentSession(toolContext.sessionID);
					if (!parent.ok) return "[workflow-guard] Recovery rejected: could not confirm this is a root session.";
					if (parent.parentID) return "[workflow-guard] Recovery rejected: only root sessions can restore their checkpoints.";
					const result = restoreRecoveryCheckpoint(await resolveCallWorkspace(toolContext), toolContext.sessionID, args.run);
					return result.ok ? `[workflow-guard] Restored recovery checkpoint for run ${args.run}.` : `[workflow-guard] Recovery rejected: ${result.error}`;
				},
			}),
		} : {}),
		guard_next_tasks: tool({
			description: "Load durable repository task context when deciding what to work on next or planning upcoming steps. Proactively call at session start or during planning to discover roadmap, plan, tasks, backlog, and TODO.md files.",
			args: {},
			execute: async (_args, toolContext) => {
				const sources = discoverPlanningSources(await resolveCallWorkspace(toolContext));
				return sources.length > 0 ? JSON.stringify({ sources }, null, 2) : JSON.stringify({ sources: [], message: "No TODO, roadmap, plan, tasks, or backlog Markdown files found." });
			},
		}),
		...(projectMemoryEnabled ? {
			project_memory_search: tool({
				description: "Search current durable knowledge for this project, including past architectural decisions, constraints, and conventions. Proactively call before starting complex architectural changes, refactors, or new feature implementations.",
				args: { query: tool.schema.string() },
				execute: async (args) => projectMemory ? JSON.stringify(args.query.length <= 500 ? searchProjectMemory(projectMemory, args.query, 8) : [], null, 2) : "[workflow-guard] Project memory unavailable; core guard enforcement remains active.",
			}),
			project_memory_record: tool({
				description: "Record a durable project fact, decision, constraint, or lesson when it will matter in future sessions. Proactively call after making important architectural choices, discovering tricky repo constraints, or establishing new patterns.",
				args: { kind: tool.schema.string().describe("fact, decision, constraint, or lesson"), content: tool.schema.string(), paths: tool.schema.array(tool.schema.string()), supersedes: tool.schema.string().optional() },
				execute: async (args, toolContext) => {
					if (!projectMemory) return "[workflow-guard] Project memory unavailable; core guard enforcement remains active.";
					if (!(["fact", "decision", "constraint", "lesson"] as string[]).includes(args.kind)) return "[workflow-guard] Project memory rejected: invalid kind.";
					const detectedSecret = secretIn(args.content);
					if (detectedSecret) return `[workflow-guard] Project memory rejected: possible secret detected (${detectedSecret}).`;
					return JSON.stringify(recordProjectMemory(projectMemory, { kind: args.kind as "fact" | "decision" | "constraint" | "lesson", content: args.content, source: "agent", sessionID: toolContext.sessionID, commit: getCurrentGitCommitHash(await resolveCallWorkspace(toolContext)), paths: args.paths, supersedes: args.supersedes || undefined }));
				},
			}),
			project_memory_export: tool({
				description: "Explicitly promote selected durable project-memory records to the human-readable repo-local .opencode/memory/project-memory.jsonl file. Call when durable knowledge should be committed and shared with the team.",
				args: { ids: tool.schema.array(tool.schema.string()) },
				execute: async (args) => {
					if (!projectMemory) return "[workflow-guard] Project memory unavailable; core guard enforcement remains active.";
					if (args.ids.length > 100 || args.ids.some((id) => id.length > 200)) return "[workflow-guard] Project memory export rejected: invalid record IDs.";
					const count = exportProjectKnowledge(projectMemory, args.ids, portableMemoryPath, (content) => secretIn(content) !== undefined);
					return `[workflow-guard] Exported ${count} project-memory record(s) to .opencode/memory/project-memory.jsonl.`;
				},
			}),
			project_memory_import: tool({ description: "Import the repo-local .opencode/memory/project-memory.jsonl file into this project's local working-memory index. Call to synchronize local project memory with shared repository records.", args: {}, execute: async () => projectMemory ? `[workflow-guard] Imported ${importProjectKnowledge(projectMemory, portableMemoryPath, (content) => secretIn(content) !== undefined)} new project-memory record(s).` : "[workflow-guard] Project memory unavailable; core guard enforcement remains active." }),
		} : {}),
		...(learningEnabled ? {
			learning_profile: tool({ description: "Inspect the local evidence-based learner profile so explanations and teaching can build on demonstrated knowledge without assuming unobserved concepts are gaps.", args: {}, execute: async () => JSON.stringify(loadLearnerProfile(), null, 2) }),
			learning_checkpoint: tool({
				description: "At a high-value design decision, debugging moment, or important new concept, rank candidate Socratic learning opportunities. Proactively call when encountering non-trivial architectural trade-offs, design choices, or tricky bugs. If selected (intervene: true), ask one concise question via question before continuing; do not turn routine syntax into a lesson.",
				args: { opportunities: tool.schema.array(tool.schema.object({ type: tool.schema.string().describe("design, debugging, or new-concept"), concept: tool.schema.string().describe("Transferable engineering concept"), relevance: tool.schema.number().describe("Current-task relevance from 0 to 1"), consequence: tool.schema.number().describe("Decision consequence from 0 to 1") })) },
				execute: async (args, toolContext) => {
					const valid = args.opportunities.slice(0, 20).filter((candidate): candidate is typeof candidate & { type: "design" | "debugging" | "new-concept" } => (candidate.type === "design" || candidate.type === "debugging" || candidate.type === "new-concept") && candidate.concept.length > 0 && candidate.concept.length <= 100 && candidate.relevance >= 0 && candidate.relevance <= 1 && candidate.consequence >= 0 && candidate.consequence <= 1);
					const used = learningInterventions.get(toolContext.sessionID) ?? 0;
					const selected = selectLearningOpportunity(loadLearnerProfile(), valid, { interventionsThisSession: used, maxInterventionsPerSession: getLearningInterventionBudget(await resolveCallWorkspace(toolContext)) });
					if (!selected) return JSON.stringify({ intervene: false, reason: "No opportunity selected or session learning budget reached." });
					learningInterventions.set(toolContext.sessionID, used + 1);
					return JSON.stringify({ intervene: true, opportunity: selected, guidance: "Ask one question, use the answer as task context, briefly reconcile if useful, then continue building." });
				},
			}),
			learning_record: tool({
				description: "Record concise evidence from a real Socratic interaction after observing the learner's reasoning and response to a learning checkpoint question. Record what was demonstrated, not a grade or an inferred deficit.",
				args: { concept: tool.schema.string(), kind: tool.schema.string().describe("exposed, developing, demonstrated, independent, critique, or needs-reinforcement"), summary: tool.schema.string().describe("Short factual description of observed reasoning") },
				execute: async (args, toolContext) => {
					const validKinds = new Set(["exposed", "developing", "demonstrated", "independent", "critique", "needs-reinforcement"]);
					if (!validKinds.has(args.kind)) return "[workflow-guard] Learning evidence rejected: invalid evidence kind.";
					if (args.concept.length < 1 || args.concept.length > 100 || args.summary.length < 1 || args.summary.length > 1000) return "[workflow-guard] Learning evidence rejected: concept must be 1-100 characters and summary 1-1000 characters.";
					const learningWorkspace = await resolveCallWorkspace(toolContext);
					try {
						updateLearnerProfile((profile) => {
							if (!profile.concepts[args.concept] && Object.keys(profile.concepts).length >= 500) throw new Error("concept-limit");
							recordLearningEvidence(profile, { concept: args.concept, kind: args.kind as LearningEvidenceKind, summary: args.summary, timestamp: Date.now(), sessionID: toolContext.sessionID, project: learningWorkspace });
						});
					} catch (error) {
						if ((error as Error).message === "concept-limit") return "[workflow-guard] Learning evidence rejected: learner profile concept limit reached.";
						throw error;
					}
					return `[workflow-guard] Learning evidence recorded for ${args.concept}.`;
				},
			}),
		} : {}),
		guard_status: tool({
			description: "Inspect active guardrails, current branch protection, mutation count, outstanding verification/review requirements, and ralph status. The result includes pluginVersion, the version of the loaded guard package, so a stale installation is visible, and a read-only gitHygiene snapshot (local branches already merged into the mainline, prunable worktree admin entries, base-behind distance). Proactively call at session start and before completing tasks or creating PRs. Concurrent loops share one guard process, so pass 'directory' explicitly when inspecting a root other than this session's own workspace.",
			args: {
				directory: tool.schema.string().optional().describe("Target repository directory to inspect (defaults to this session's own workspace binding, never another concurrent session's root)"),
			},
			execute: async (args, toolContext) => {
				const root = await resolveCallWorkspace(toolContext, args?.directory);
				const branch = currentGitBranch(root) ?? "unknown"; const isProtected = onProtectedBranch(root); const lastV = getLastVerifyResultForWorkspace(root); const lastR = getLastReviewResultForWorkspace(root); const lastMut = getWorkspaceMutationTimestamp(root); const cfg = loadProjectConfig(root);
				const subject = { workspace: projectRootKey(root), commitHash: getCurrentGitCommitHash(root), worktreeFingerprint: getGitWorktreeFingerprint(root) };
				const verifyEvidence = lastV ? verificationEvidence(lastV) : undefined;
				const reviewEvidenceRecord = lastR ? reviewEvidence(lastR) : undefined;
				const verifyCommand = detectVerifyCommand(root);
				const verifySource = verifyCommandSource(root);
				const verifyFresh = Boolean(lastV && verifyEvidence && lastV.passed && lastV.command === verifyCommand && isEvidenceFresh(verifyEvidence, subject, lastMut));
				const reviewRequired = isReviewRequired(root);
				// Review freshness is content-scoped, matching the PR preflight:
				// the approval covers the tracked tree it reviewed, so it stays
				// fresh until that content changes. Untracked scratch cleanup
				// (or mutations in a sibling worktree) must not read as stale,
				// while any tracked edit or new commit does.
				const reviewFresh = Boolean(lastR && reviewEvidenceRecord && lastR.passed && isEvidenceFresh(reviewEvidenceRecord, { ...subject, worktreeFingerprint: getTrackedWorktreeFingerprint(root), sessionID: lastR.targetSessionID }, 0));
				const documentationRequired = isDocumentationRequired(root);
				// Dogfood is evaluated through the same helper the PR preflight
				// uses, so the two can never disagree about the gate.
				const dogfoodGate = evaluateDogfoodGate(root);
				const lastD = dogfoodGate.matched ?? getLastDogfoodResultForWorkspace(root);
				const lastDogfoodEvidence = lastD ? dogfoodEvidence(lastD) : undefined;
				const dogfoodFresh = Boolean(dogfoodGate.required && dogfoodGate.missingHosts.length === 0);
				const outstandingRequirements = [
					...(verifyCommand && !verifyFresh ? ["verification"] : []),
					...(reviewRequired && !reviewFresh ? ["review"] : []),
					...(dogfoodGate.required && !dogfoodFresh ? ["dogfood"] : []),
					...(documentationRequired && !branchHasDocumentationChange(root) ? ["documentation"] : []),
				];
				const recommendedActions: string[] = [];
				if (outstandingRequirements.includes("verification")) {
					recommendedActions.push(verifyCommand ? `Execute test verification command '${verifyCommand}' to produce fresh verification evidence.` : "Run project tests to establish fresh verification evidence.");
				}
				if (outstandingRequirements.includes("review")) {
					recommendedActions.push("Call guard_review_rubric to retrieve the 5-axis review rubric, then spawn a secondary reviewer subagent via task to evaluate changes and record verdict with record_review.");
				}
				if (outstandingRequirements.includes("dogfood")) {
					recommendedActions.push(`Run the repository's dogfood runner for this change, then record the result with record_dogfood.${dogfoodGate.missingHosts.length > 0 ? ` Hosts still missing a passing run: ${dogfoodGate.missingHosts.join(", ")}.` : ""}`);
				}
				if (outstandingRequirements.includes("documentation")) {
					recommendedActions.push("Update documentation files (e.g. README.md, docs/) to satisfy the documentation gate before opening a PR.");
				}
				let openFollowupsCount = 0;
				try { openFollowupsCount = followupStore ? listReviewFollowups(followupStore, "open", 10).length : 0; } catch {}
				if (openFollowupsCount > 0) {
					recommendedActions.push(`Inspect ${openFollowupsCount} open P2/P3 review follow-up(s) with guard_review_followups and resolve with guard_review_followup_resolve once addressed.`);
				}
				if (recommendedActions.length === 0) {
					recommendedActions.push("All operational requirements are satisfied for task finalization and PR creation.");
				}
				const ralphOutcome = runWithRuntimeState(root, client, () => getRalphOutcome(toolContext.sessionID));
				const taskEvidence = await runWithRuntimeState(root, client, () => todoEvidenceReport(toolContext.sessionID));
				const verifySnapshot = lastV && verifyEvidence
					? { command: lastV.command, passed: lastV.passed, timedOut: lastV.timedOut === true, fresh: verifyFresh, evidenceId: verifyEvidence.id, commitHash: lastV.commitHash, timestamp: lastV.timestamp, durationMs: lastV.durationMs ?? null }
					: null;
				const reviewSnapshot = lastR && reviewEvidenceRecord
					? { reviewer: lastR.reviewer, passed: lastR.passed, summary: lastR.summary, fresh: reviewFresh, evidenceId: reviewEvidenceRecord.id, timestamp: lastR.timestamp, targetSessionID: lastR.targetSessionID ?? null, recorderSessionID: lastR.recorderSessionID ?? null, recorderRole: lastR.recorderRole ?? null }
					: null;
				const dogfoodSnapshot = lastD && lastDogfoodEvidence
					? { scenarioId: lastD.scenarioId, verdict: lastD.verdict, host: lastD.host.label, taxonomyClass: lastD.taxonomyClass ?? null, runCount: lastD.runCount, fresh: dogfoodGate.required ? dogfoodFresh : null, evidenceId: lastDogfoodEvidence.id, missingHosts: dogfoodGate.missingHosts, coveredHosts: (dogfoodGate.matchedRecords ?? []).map((record) => record.host.label) }
					: null;
				const statusSnapshot = {
					pluginVersion: loadedPluginVersion() ?? null,
					qualifiedHostVersion: qualifiedHostVersion() ?? null,
					hostVersion: hostVersion?.() ?? null,
					workspaceRoot: root,
					branch,
					onProtectedBranch: isProtected,
					todoCapability: todoCapability ? todoCapability() : "available",
					taskEvidence,
					outstandingRequirements,
					recommendedActions,
					lastMutationTimestamp: lastMut,
					mutationCount: getWorkspaceMutationCount(root),
					lastVerify: verifySnapshot,
					lastReview: reviewSnapshot,
					lastDogfood: dogfoodSnapshot,
					ralph: { enabled: isRalphModeEnabled(root), maxIterations: getRalphMaxIterations(root), outcome: ralphOutcome ?? null },
					projectConfig: { configPath: existingProjectConfigPath(root) ?? null, profile: getOperationProfile(root), protectedBranches: cfg.protectedBranches ?? ["main", "master"], verifyCommand: verifyCommand ?? null, verifyCommandSource: verifySource, requireReview: reviewRequired, requireDocumentation: documentationRequired, requireSubagentReview: isSubagentReviewRequired(root), requireDogfood: dogfoodGate.required, dogfoodDeployMatrix: dogfoodGate.required ? getDogfoodDeployMatrix(root) : [], recoveryCheckpoints: isRecoveryCheckpointsEnabled(root) },
					gitHygiene: gitHygieneSnapshot(root) ?? null,
				};
				return JSON.stringify(statusSnapshot, null, 2);
			},
		}),
		guard_audit: tool({ description: "View recent audit entries recorded by opencode-workflow-guard. Use to diagnose policy decisions, blocked commands, or outcome telemetry.", args: { limit: tool.schema.number().optional().describe("Maximum entries to return (default 10)") }, execute: async (args) => JSON.stringify(getRecentAuditEntries(typeof args?.limit === "number" ? Math.min(args.limit, 50) : 10), null, 2) }),
		guard_why: tool({ description: "Simulate and return the structured policy decision for a specific tool call or command. Proactively use before executing questionable or complex commands to check if they would be blocked by guard policies.", args: { tool: tool.schema.string().describe("Tool name (e.g. bash, edit, write, read, apply_patch)"), input: tool.schema.record(tool.schema.string(), tool.schema.any()).optional().describe("Tool input arguments") }, execute: async (args, toolContext) => JSON.stringify(await runWithRuntimeState(await resolveCallWorkspace(toolContext), client, () => guardToolCallImpl(args.tool, args.input ?? {}, { sessionID: toolContext.sessionID, worktree: toolContext.worktree, directory: toolContext.directory, simulate: true })), null, 2) }),
		record_review: tool({
			description: "Record a secondary reviewer agent's approval or critique of the current changes. Call it from the session that owns the verdict: a reviewer subagent may not carry this tool at all, because host permissions decide an agent's toolset. The summary must reference the 5 core review axes from guard_review_rubric (test integrity, task completeness, cleanliness, security, platform). Projects with requireSubagentReview enabled only accept APPROVALS recorded from a subagent session (one with a parent session), never from the root session itself.",
			args: {
				reviewer: tool.schema.string().describe("Identifier/name of the reviewer subagent"),
				summary: tool.schema.string().describe("Review findings summary across the 5 core review axes"),
				passed: tool.schema.boolean().describe("True if change is approved, false if changes requested"),
				directory: tool.schema.string().optional().describe("Target repository directory being reviewed. Pass it explicitly whenever the recorder session has no workspace binding: concurrent loops share one guard process, and a verdict is never bound to a guessed root."),
			},
			execute: async (args, toolContext) => {
				const auditVerdict = (verdict: "approved" | "changes_requested" | "rejected", reason: string, binding?: NonNullable<AuditEntry["evidence"]>["binding"]) => audit({ ts: new Date().toISOString(), sessionID: toolContext.sessionID, tool: "record_review.verdict", decision: verdict === "rejected" ? "block" : "allow", phase: "event", reason, evidence: { reviewVerdict: verdict, ...(binding ? { binding } : {}) } });
				const axesRefs = ["test integrity", "task completeness", "cleanliness", "security", "platform"];
				const referenced = axesRefs.filter((axis) => args.summary.toLowerCase().includes(axis));
				if (referenced.length < 3) { auditVerdict("rejected", "insufficient_rubric_axes"); return `[workflow-guard] Review rejected: summary must reference the review axes (found ${referenced.length}/5). Call guard_review_rubric to get the rubric, evaluate each axis, and include findings per axis in the summary.`; }
				if (args.passed && /(?:^|\s)(?:\[p[01]\]|p[01]\s*:\s*(?:blocker|defect|vulnerability|error|bug|issue)|p[01]\s+blocker)/i.test(args.summary)) { auditVerdict("rejected", "approval_contains_blocker"); return "[workflow-guard] Review rejected: cannot record approval when P0 or P1 blockers are flagged in findings. Resolve all P0/P1 issues before approving or record review with passed=false."; }
				// Any session may record a verdict so that reviewer agents whose
				// toolset lacks record_review can have their verdict relayed.
				// The verdict is bound to the reviewed DIRECTORY content (commit
				// hash + tracked worktree fingerprint); the recorder's lineage is
				// captured in the audit trail. The review-before-PR requirement
				// itself is unchanged.
				// Binding is never guessed: an explicit directory, the session's
				// own workspace binding (direct or inherited from a bound
				// parent), or a host-provided per-call worktree. When none of
				// those exist the verdict is rejected instead of silently bound
				// to a latched root — concurrent loops share one guard process,
				// and a latched root can belong to another loop's repository.
				const hostProvidesWorkspace = Boolean(toolContext?.worktree);
				const sessionBinding = await resolveSessionBoundWorkspace(toolContext?.sessionID);
				if (!args.directory && !sessionBinding && !hostProvidesWorkspace) {
					auditVerdict("rejected", "review_binding_unresolved", { recorderSessionID: toolContext?.sessionID });
					return "[workflow-guard] Review rejected: the reviewed workspace could not be resolved from this call (no explicit 'directory', no session workspace binding, no per-call worktree). Concurrent loops share one guard process, so a verdict is never bound to a guessed root. Call record_review with 'directory' set to the reviewed repository worktree.";
				}
				const reviewWorkspace = await resolveCallWorkspace(toolContext, args.directory);
				const bindingFingerprint = getTrackedWorktreeFingerprint(reviewWorkspace);
				if (!bindingFingerprint) {
					auditVerdict("rejected", "review_workspace_unbindingable", { workspace: reviewWorkspace, recorderSessionID: toolContext.sessionID });
					return `[workflow-guard] Review rejected: the verdict cannot be bound because no tracked-content fingerprint is available for '${reviewWorkspace}' (not a git repository, or git is unavailable). The verdict was NOT recorded. Call record_review with 'directory' set to the reviewed repository worktree, or run it from a session rooted there.`;
				}
				const parentSessionID = await runWithRuntimeState(effectiveRoot, client, () => fetchParentSessionID(toolContext.sessionID));
				if (args.passed && !parentSessionID && isSubagentReviewRequired(reviewWorkspace)) {
					// Opt-in strict mode: a root session approving its own work
					// is the self-approval loophole; require the recorder to be
					// a subagent session (lineage, not agent role, so relay
					// subagents still work). Content binding is unchanged —
					// this only tightens WHO may record an approval.
					auditVerdict("rejected", "subagent_recorder_required", { workspace: reviewWorkspace, recorderSessionID: toolContext.sessionID });
					return `[workflow-guard] Review rejected: this project requires approvals to be recorded from a subagent session (requireSubagentReview), and '${toolContext.sessionID}' has no parent session. Spawn a secondary reviewer subagent with the task tool and record the verdict from that session, or set requireSubagentReview=false / WORKFLOW_GUARD_REQUIRE_SUBAGENT_REVIEW=0.`;
				}
				const bindingCommitHash = getCurrentGitCommitHash(reviewWorkspace);
				const binding = {
					workspace: reviewWorkspace,
					commitHash: bindingCommitHash,
					worktreeFingerprint: bindingFingerprint.slice(0, 16),
					recorderSessionID: toolContext.sessionID,
					recorderRole: parentSessionID ? ("subagent" as const) : ("root" as const),
					targetSessionID: parentSessionID ?? toolContext.sessionID,
				};
				recordReviewResult(args.reviewer, args.summary, args.passed, parentSessionID ?? toolContext.sessionID, reviewWorkspace, { sessionID: toolContext.sessionID, role: parentSessionID ? "subagent" : "root" });
				if (followupStore && !secretIn(args.summary)) for (const finding of extractReviewFollowups(args.summary)) recordReviewFollowup(followupStore, { severity: finding.severity, summary: finding.summary, reviewer: args.reviewer, sessionID: toolContext.sessionID, commit: bindingCommitHash });
				auditVerdict(args.passed ? "approved" : "changes_requested", args.passed ? "approved" : "changes_requested", binding);
				const recorderNote = parentSessionID
					? `Recorded by secondary session ${toolContext.sessionID} for parent ${parentSessionID}.`
					: `Recorded by root session ${toolContext.sessionID}; prefer relaying through an independent secondary reviewer subagent when one is available.`;
				const boundTo = `Bound to ${reviewWorkspace} (commit ${bindingCommitHash?.slice(0, 12) ?? "unversioned"}, tracked fingerprint ${bindingFingerprint.slice(0, 12)}).`;
				return args.passed
					? `[workflow-guard] Review recorded as APPROVED by ${args.reviewer}. ${boundTo} ${recorderNote}`
					: `[workflow-guard] Review recorded as CHANGES REQUESTED by ${args.reviewer}. ${boundTo} ${recorderNote}`;
			},
		}),
		record_dogfood: tool({
			description: "Record the verdict of a dogfood run: a change exercised end to end on real hardware before deployment. The runner produces the checks and the transcript; this tool binds the result to the repository content it ran against. A HOLD records the taxonomy class so the failure is diagnosable. Actor sessions spawned by the runner cannot record their own verdict.",
			args: {
				scenarioId: tool.schema.string().describe("Scenario identifier the actor ran, for example 'permission-rule-reorder'"),
				scenarioSha256: tool.schema.string().describe("SHA-256 of the scenario file the actor ran, so the evidence names the frozen input"),
				taxonomySha256: tool.schema.string().describe("SHA-256 of the frozen taxonomy file the judge classified against"),
				verdict: tool.schema.string().describe("'pass' when every deterministic check passed, otherwise 'hold'"),
				checks: tool.schema.string().describe("JSON array of check rows: [{id, status: 'pass'|'hold'|'skip', expected, observed, detail}]"),
				hostLabel: tool.schema.string().describe("Stable host label the deploy matrix is written against, for example 'bluefin'"),
				taxonomyClass: tool.schema.string().optional().describe("Taxonomy class naming why a HOLD happened; omit on a pass"),
				runCount: tool.schema.number().optional().describe("Number of runs behind this verdict (default 1); single runs are flaky"),
				hostOs: tool.schema.string().optional().describe("Host OS reported by the run"),
				hostArch: tool.schema.string().optional().describe("Host architecture reported by the run"),
				opencodeVersion: tool.schema.string().optional().describe("OpenCode version the actor session ran under"),
				actorModel: tool.schema.string().optional().describe("Model pin used for the actor session"),
				judgeModel: tool.schema.string().optional().describe("Model pin used for the judge session"),
				stagedTreeHash: tool.schema.string().optional().describe("Hash of the staged harness tree the actor exercised"),
				directory: tool.schema.string().optional().describe("Repository directory the run covered. Pass it explicitly when the recorder session has no workspace binding."),
			},
			execute: async (args, toolContext) => {
				const auditVerdict = (verdict: "pass" | "hold" | "rejected", reason: string, binding?: NonNullable<AuditEntry["evidence"]>["binding"]) => audit({ ts: new Date().toISOString(), sessionID: toolContext.sessionID, tool: "record_dogfood.verdict", decision: verdict === "rejected" ? "block" : "allow", phase: "event", reason, evidence: { dogfoodVerdict: verdict, ...(binding ? { binding } : {}) } });
				// The tested session cannot certify itself. The marker is set by
				// the runner on the actor it spawns, so this is a refusal, not an
				// absence: the plugin is present and enforcing in that session.
				if (isDogfoodActor()) {
					auditVerdict("rejected", "dogfood_actor_self_certification", { recorderSessionID: toolContext?.sessionID });
					return `[workflow-guard] Dogfood record rejected: this session is a dogfood actor (WORKFLOW_GUARD_DOGFOOD_ACTOR/DEPTH is set), and the tested session cannot certify itself. The parent runner session records the verdict from the checks it observed.`;
				}
				const verdict = args.verdict.trim().toLowerCase();
				if (verdict !== "pass" && verdict !== "hold") {
					auditVerdict("rejected", "invalid_dogfood_verdict");
					return "[workflow-guard] Dogfood record rejected: verdict must be 'pass' or 'hold'.";
				}
				// Empty identifiers would make the record unattributable: a scenario
				// id names the frozen input, and a host label is what the deploy
				// matrix is written against.
				if (!args.scenarioId.trim() || !args.hostLabel.trim()) {
					auditVerdict("rejected", "dogfood_missing_identity");
					return "[workflow-guard] Dogfood record rejected: scenarioId and hostLabel must both be non-empty, because they identify the frozen input and the host the deploy matrix names.";
				}
				let checks: DogfoodCheck[];
				try {
					const parsed = JSON.parse(args.checks);
					if (!Array.isArray(parsed)) throw new Error("not-array");
					checks = parsed;
				} catch {
					auditVerdict("rejected", "invalid_dogfood_checks");
					return "[workflow-guard] Dogfood record rejected: checks must be a JSON array of {id, status, expected, observed, detail} rows.";
				}
				const invalidCheck = checks.find((check) => !check || typeof check.id !== "string" || !["pass", "hold", "skip"].includes(check.status));
				if (invalidCheck) {
					auditVerdict("rejected", "invalid_dogfood_check_row");
					return "[workflow-guard] Dogfood record rejected: every check row needs a string 'id' and a 'status' of pass, hold, or skip.";
				}
				// A record with no checks is a claim, not an observation. Without
				// this, an empty array would slip past the per-row checks below
				// because `[].some(...)` is false, and a pass would mean nothing.
				if (checks.length === 0) {
					auditVerdict("rejected", "dogfood_without_checks");
					return "[workflow-guard] Dogfood record rejected: at least one check row is required. A verdict with no observed checks carries no information about the run.";
				}
				// A pass is only credible when every check actually ran. A skipped
				// check is a HOLD by the design's own rule, so accepting it here
				// would let the gate pass by omission.
				if (verdict === "pass" && checks.some((check) => check.status !== "pass")) {
					auditVerdict("rejected", "dogfood_pass_with_nonpassing_check");
					return "[workflow-guard] Dogfood record rejected: a 'pass' verdict requires every check to be 'pass'. A skipped or held check is a HOLD.";
				}
				if (verdict === "hold" && !args.taxonomyClass) {
					auditVerdict("rejected", "dogfood_hold_without_taxonomy_class");
					return "[workflow-guard] Dogfood record rejected: a HOLD must name its taxonomy class so the failure is diagnosable.";
				}
				const hostProvidesWorkspace = Boolean(toolContext?.worktree);
				const sessionBinding = await resolveSessionBoundWorkspace(toolContext?.sessionID);
				if (!args.directory && !sessionBinding && !hostProvidesWorkspace) {
					auditVerdict("rejected", "dogfood_binding_unresolved", { recorderSessionID: toolContext?.sessionID });
					return "[workflow-guard] Dogfood record rejected: the run's workspace could not be resolved from this call (no explicit 'directory', no session workspace binding, no per-call worktree). Call record_dogfood with 'directory' set to the repository the run exercised.";
				}
				const dogfoodWorkspace = await resolveCallWorkspace(toolContext, args.directory);
				const bindingFingerprint = getTrackedWorktreeFingerprint(dogfoodWorkspace);
				if (!bindingFingerprint) {
					auditVerdict("rejected", "dogfood_workspace_unbindingable", { workspace: dogfoodWorkspace, recorderSessionID: toolContext.sessionID });
					return `[workflow-guard] Dogfood record rejected: the verdict cannot be bound because no tracked-content fingerprint is available for '${dogfoodWorkspace}' (not a git repository, or git is unavailable). The verdict was NOT recorded. Call record_dogfood with 'directory' set to the run's worktree, or run it from a session rooted there.`;
				}
				const parentSessionID = await runWithRuntimeState(effectiveRoot, client, () => fetchParentSessionID(toolContext.sessionID));
				const bindingCommitHash = getCurrentGitCommitHash(dogfoodWorkspace);
				const binding = {
					workspace: dogfoodWorkspace,
					commitHash: bindingCommitHash,
					worktreeFingerprint: bindingFingerprint.slice(0, 16),
					recorderSessionID: toolContext.sessionID,
					recorderRole: parentSessionID ? ("subagent" as const) : ("root" as const),
					targetSessionID: parentSessionID ?? toolContext.sessionID,
				};
				const recorded = recordDogfoodResult({
					verdict: verdict as DogfoodResult["verdict"],
					scenarioId: args.scenarioId,
					scenarioSha256: args.scenarioSha256,
					taxonomySha256: args.taxonomySha256,
					taxonomyClass: args.taxonomyClass,
					checks,
					runCount: typeof args.runCount === "number" && Number.isFinite(args.runCount) && args.runCount >= 1 ? Math.floor(args.runCount) : 1,
					host: {
						label: args.hostLabel,
						os: args.hostOs,
						arch: args.hostArch,
						opencodeVersion: args.opencodeVersion,
						actorModel: args.actorModel,
						judgeModel: args.judgeModel,
						stagedTreeHash: args.stagedTreeHash,
					},
					workspace: dogfoodWorkspace,
				}, parentSessionID ?? toolContext.sessionID);
				auditVerdict(recorded.verdict, recorded.verdict === "pass" ? "dogfood_passed" : "dogfood_held", binding);
				const boundTo = `Bound to ${dogfoodWorkspace} (commit ${bindingCommitHash?.slice(0, 12) ?? "unversioned"}, tracked fingerprint ${bindingFingerprint.slice(0, 12)}).`;
				const recordedNote = parentSessionID
					? `Recorded for parent session ${parentSessionID}.`
					: `Recorded by root session ${toolContext.sessionID}.`;
				const passedChecks = checks.filter((check) => check.status === "pass").length;
				return recorded.verdict === "pass"
					? `[workflow-guard] Dogfood recorded as PASS for scenario '${recorded.scenarioId}' on host '${recorded.host.label}' (${passedChecks}/${checks.length} checks passed, ${recorded.runCount} run(s)). ${boundTo} ${recordedNote}`
					: `[workflow-guard] Dogfood recorded as HOLD for scenario '${recorded.scenarioId}' on host '${recorded.host.label}' with class '${recorded.taxonomyClass}'. A HOLD is not durable evidence: fix the finding and re-run. ${boundTo} ${recordedNote}`;
			},
		}),
		guard_review_followups: tool({ description: "List durable local P2/P3 review follow-ups (technical debt) for this project. Proactively check during planning or before final verification to address open findings.", args: {}, execute: async () => JSON.stringify(followupStore ? listReviewFollowups(followupStore) : [], null, 2) }),
		guard_review_followup_resolve: tool({ description: "Resolve a durable local review follow-up after the underlying issue has been fixed and verified.", args: { id: tool.schema.string() }, execute: async (args) => followupStore && resolveReviewFollowup(followupStore, args.id) ? `[workflow-guard] Review follow-up ${args.id} resolved.` : `[workflow-guard] Review follow-up ${args.id} was not open or was not found.` }),
		guard_review_rubric: tool({
			description: "Get the secondary-review rubric for a branch diff across 5 core review axes (test integrity, task completeness, cleanliness, security, platform). The orchestrator should call this before finalizing work or creating a PR, then spawn a reviewer subagent with the rubric as the prompt. The calling session records that subagent's verdict with record_review. The rubric's first line names the workspace, base ref, and diff size it graded, so check those describe the change under review; pass directory and/or base when the change lives in another checkout.",
			args: {
				base: tool.schema.string().optional().describe("Base ref to diff against (default: origin/main, origin/master, main, master)"),
				directory: tool.schema.string().optional().describe("Target repository directory (defaults to active session directory or workspace root)"),
			},
			execute: async (args, toolContext) => {
				const cancelled = abortedMessage(toolContext);
				if (cancelled) return cancelled;
				const sanitizedBase = typeof args.base === "string" && !args.base.startsWith("-") && !/[\s;'"\0]/.test(args.base) ? args.base : undefined;
				const bases = sanitizedBase ? [sanitizedBase] : ["origin/main", "origin/master", "main", "master"];
				const rubricWorkspace = await resolveCallWorkspace(toolContext, args?.directory);
				let diffText = "";
				let usedBase: string | undefined;
				// Revision before the trailing `--` (LL-001) so the base ref is
				// always parsed as a revision, never as a pathspec.
				for (const base of bases) { const res = spawnSync("git", ["diff", "--no-ext-diff", `${base}...HEAD`, "--"], { cwd: rubricWorkspace, encoding: "utf8", timeout: 10_000 }); if (res.status === 0 && res.stdout.trim()) { diffText = res.stdout; usedBase = base; break; } }
				// No listed base produced a diff. Grading a substitute range
				// returned a rubric over the wrong change and named nothing, so
				// refuse instead. HEAD~1 is graded only when the caller asks for
				// it, and then the provenance line says which range was graded.
				if (!diffText) {
					return `[workflow-guard] No review diff found: workspace=${rubricWorkspace} bases=${bases.join(", ")} diff=0 bytes. No rubric was produced. Remedy: pass base: "<ref>" naming the base that holds the change (base: "HEAD~1" grades the last commit), and directory: "<absolute checkout>" when the change lives in another worktree.`;
				}
				const provenance: RubricProvenance = {
					workspace: rubricWorkspace,
					base: usedBase ?? null,
					diffBytes: Buffer.byteLength(diffText, "utf8"),
					fallback: usedBase === "HEAD~1" ? "HEAD~1" : "none",
				};
				return buildReviewRubric(diffText, undefined, provenance);
			},
		}),
		guard_worktree_create: tool({
			description: "Create an isolated git worktree directory for concurrent subagent execution. Proactively call when launching parallel tasks/subagents to prevent file collision and maintain branch isolation.", args: { branch: tool.schema.string().describe("Branch name for the isolated worktree (e.g. 'feat/subagent-task')"), baseBranch: tool.schema.string().optional().describe("Base branch to branch off of (defaults to HEAD)") },
			execute: async (args, toolContext) => {
				const cancelled = abortedMessage(toolContext);
				if (cancelled) return cancelled;
				const todos = await effectiveTodos(toolContext.sessionID); if (todos !== undefined && !hasActiveTodo(todos)) return "[workflow-guard] Blocked: worktree creation with no active todo item. Break the request down with todowrite first, then create worktrees.";
				const toolRoot = await resolveCallWorkspace(toolContext);
				// Host first: it honors the operator's configured worktree directory
				// and keeps the worktree in host inventory. The result is validated
				// independently (registered worktree of THIS repo, not the primary
				// tree); any failure falls back to the guard's git path.
				//
				// The host path is used only for the default base. The host create
				// input's `from` is an absolute directory path, not a git ref, so an
				// explicit `baseBranch` cannot be expressed there; honoring it via
				// the git path is better than silently ignoring it.
				let createdPath: string | undefined;
				let hostNote = "";
				const requestedBase = args.baseBranch ?? "HEAD";
				if (hostWorktree?.available && requestedBase === "HEAD") {
					const hostResult = await hostWorktree.create({ branch: args.branch });
					if (hostResult.directory) {
						const validation = validateHostWorktreeDirectory(hostResult.directory, toolRoot);
						if (validation.ok) {
							createdPath = resolve(hostResult.directory);
							hostNote = " (created by the host worktree strategy)";
						} else {
							hostNote = ` Host worktree creation was rejected by the guard (${validation.error}); used the guard's git path instead.`;
						}
					} else if (hostResult.error) {
						hostNote = ` Host worktree creation failed (${hostResult.error}); used the guard's git path instead.`;
					}
				}
				if (!createdPath) {
					const res = createGitWorktree(args.branch, requestedBase, toolRoot);
					if (!res.success) return `[workflow-guard] Failed to create worktree: ${res.error}${hostNote}`;
					createdPath = res.worktreePath;
				}
				const mutationRoot = await resolveCallWorkspace(toolContext);
				await runWithRuntimeState(mutationRoot, client, async () => recordMutation((await effectiveTodoOwnerSessionID(toolContext.sessionID)) ?? toolContext.sessionID, toolContext.sessionID));
				return `[workflow-guard] Worktree created successfully at: ${createdPath}${hostNote}\nRun subagent tasks or pass worktree directory context to isolate file mutations.`;
			},
		}),
		guard_worktree_cleanup: tool({
			description: "Commit a final snapshot and remove an isolated git worktree directory. Call to clean up worktrees created with guard_worktree_create after subagent tasks complete.", args: { worktreePath: tool.schema.string().describe("Path of the worktree directory to clean up") },
			execute: async (args, toolContext) => {
				const cancelled = abortedMessage(toolContext);
				if (cancelled) return cancelled;
				const todos = await effectiveTodos(toolContext.sessionID); if (todos !== undefined && !hasActiveTodo(todos)) return "[workflow-guard] Blocked: worktree cleanup with no active todo item. Break the request down with todowrite first, then clean up worktrees.";
				const toolRoot = await resolveCallWorkspace(toolContext);
				// Removal never delegates to the host: its `remove` takes a `force`
				// flag and has no snapshot step, so it can destroy uncommitted work
				// the guard's snapshot-then-remove flow preserves. The host list is
				// used only to authorize a directory outside the guard's storage.
				const hostWorktrees = hostWorktree?.available ? await hostWorktree.list() : undefined;
				const res = cleanupGitWorktree(args.worktreePath, toolRoot, { hostWorktrees });
				if (!res.success) return `[workflow-guard] Failed to clean up worktree: ${res.error}`;
				// Tell the host its inventory is stale, or it keeps listing the
				// removed directory until something else refreshes it.
				await hostWorktree?.refresh();
				const mutationRoot = await resolveCallWorkspace(toolContext);
				await runWithRuntimeState(mutationRoot, client, async () => recordMutation((await effectiveTodoOwnerSessionID(toolContext.sessionID)) ?? toolContext.sessionID, toolContext.sessionID));
				return `[workflow-guard] Worktree at '${args.worktreePath}' cleaned up successfully.`;
			},
		}),
	};
}
