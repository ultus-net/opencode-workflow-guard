export interface TodoItem {
	content?: unknown;
	status?: unknown;
}

export interface TodoSdkClient {
	app?: {
		log?: (opts: { body: { service: string; level: "debug" | "info" | "warn" | "error"; message: string } }) => Promise<unknown>;
	};
	session?: {
		todo?: (opts: { path: { id: string } }) => Promise<{ data?: unknown }>;
		/**
		 * The returned record's `data.time.idle` (ms epoch, server-recorded
		 * when a session's turn ends; absent/zero while mid-turn) is the
		 * stale-claim staleness boundary in src/policies/file-claims.ts. The
		 * field is assumption-typed because the minimal SDK surface here does
		 * not declare it; a missing, zero, or non-numeric value fails closed.
		 */
		get?: (opts: { path: { id: string } }) => Promise<{ data?: { parentID?: unknown; title?: unknown; time?: { idle?: unknown } } }>;
		promptAsync?: (opts: {
			path: { id: string };
			body: { messageID?: string; parts: Array<{ type: "text"; text: string; synthetic?: boolean }>; delivery?: "steer" | "queue"; resume?: boolean };
		}) => Promise<unknown>;
		/**
		 * V2 only. The shim forwards a synthetic continuation through here, and
		 * the presence of this method is what marks a V2 client in
		 * `policies/continuation.ts` for `delivery`/`resume` support.
		 */
		synthetic?: (opts: { sessionID: string; text: string; delivery?: "steer" | "queue"; resume?: boolean }) => Promise<unknown>;
	};
	tui?: {
		showToast?: (opts: { body: { title?: string; message: string; variant?: string } }) => Promise<unknown>;
	};
	lsp?: {
		status?: () => Promise<{ data?: unknown }>;
	};
}

export interface ProjectConfig {
	profile?: "interactive" | "autonomous";
	protectedBranches?: string[];
	verifyCommand?: string;
	verifyTimeoutMs?: number;
	/**
	 * File-claim expiry. A claim older than this cannot belong to an in-flight
	 * tool call, so a leaked claim from an ended session is released and audited
	 * instead of blocking every other session. Defaults to 5 minutes.
	 */
	claimTtlMs?: number;
	postEditValidators?: Array<{
		pattern: string;
		command: string;
		timeoutMs?: number;
	}>;
	requireReview?: boolean;
	/**
	 * Opt-in strict mode for secondary reviews: when true, record_review
	 * rejects approvals recorded by the root session itself, so a passing
	 * verdict must come from a subagent session with a parent. Unset or false
	 * keeps the documented relay flow where any session may record a verdict
	 * that is then bound to the reviewed content.
	 */
	requireSubagentReview?: boolean;
	requireDocumentation?: boolean;
	/**
	 * Dogfood gate (pre-deployment evidence). Off by default: a repository
	 * opts in once its runner exists. When true, PR preflight requires a fresh
	 * passing dogfood record bound to the tree the PR would publish.
	 */
	requireDogfood?: boolean;
	/**
	 * Host labels that must each carry a fresh passing dogfood record before a
	 * PR. Unset means the recorded host alone satisfies the gate. A matrix is
	 * a configuration fact, not a code path: a Linux pass never vouches for
	 * Windows.
	 */
	dogfoodDeployMatrix?: string[];
	/**
	 * Policy 25 (live-documentation research floor). Enabled by default: after
	 * `liveDocFailureThreshold` failed tool calls with no live-documentation
	 * lookup since the last failure, mutating/shell tools are blocked until the
	 * session consults a current source. Set `false` in project config, or
	 * `WORKFLOW_GUARD_REQUIRE_LIVE_DOCS=0` in the environment, to disable.
	 */
	requireLiveDocs?: boolean;
	/** Failure count at which the research floor engages (default 3). */
	liveDocFailureThreshold?: number;
	/**
	 * Extra tool-name fragments counted as a live-documentation lookup, for an
	 * operator whose docs server is not in the builtin research token set.
	 */
	researchTools?: string[];
	/**
	 * Absolute paths of the LIVE control plane (runtime `~/.config/opencode`,
	 * the guard's own install). When set, config-path protection classifies by
	 * runtime consumption instead of filename segments: only targets under a
	 * live root are protected, while versioned drafts (project `.opencode/`,
	 * dotfiles `.config/opencode`, worktrees) are not. Unset keeps the legacy
	 * fail-closed segment matching.
	 */
	liveControlPlanePaths?: string[];
	recoveryCheckpoints?: boolean;
	projectMemory?: boolean;
	learning?: boolean;
	titleSettleWorkaround?: boolean;
	ralphMode?: boolean;
	ralphMaxIterations?: number;
	maxSubagentMutations?: number;
	maxLearningInterventions?: number;
}

export type PolicyDecisionStatus = "allowed" | "blocked" | "needs_approval" | "verification_failed";

export interface PolicyDecision {
	status: PolicyDecisionStatus;
	code: string;
	policy?: string;
	message: string;
	details?: Record<string, unknown>;
}

export interface VerifyResult {
	passed: boolean;
	command: string;
	output: string;
	timestamp: number;
	durationMs?: number;
	/**
	 * Set when the run was killed at its limit. The result is neither a pass nor
	 * a fail, so any human-readable summary of it must say "timed out" rather
	 * than claim a failing test.
	 */
	timedOut?: boolean;
	/** The limit that was hit, so a summary can name it at the precision it was set. */
	timeoutMs?: number;
	commitHash?: string;
	gitStatus?: string;
	workspaceRoot?: string;
	worktreeFingerprint?: string;
}

export interface ReviewResult {
	passed: boolean;
	reviewer: string;
	summary: string;
	timestamp: number;
	targetSessionID?: string;
	/** Session that actually called record_review, which may be a relay subagent. */
	recorderSessionID?: string;
	/** Lineage of the recorder, so guard_status can show a subagent approval. */
	recorderRole?: "root" | "subagent";
	workspace?: string;
	commitHash?: string;
	gitStatus?: string;
	worktreeFingerprint?: string;
}

export type EvidenceConfidence = "deterministic_observation" | "attestation" | "derived_state" | "agent_assertion";

export type DogfoodVerdict = "pass" | "hold";

/**
 * One deterministic check row. `observed` is what the runner actually saw and
 * `expected` is what the scenario declared, so a HOLD is diagnosable without
 * re-running the scenario. `detail` carries the failing artifact excerpt.
 */
export interface DogfoodCheck {
	id: string;
	status: "pass" | "hold" | "skip";
	expected?: string;
	observed?: string;
	detail?: string;
}

export interface DogfoodHost {
	/** Stable per-machine label the deploy matrix is written against. */
	label: string;
	os?: string;
	arch?: string;
	opencodeVersion?: string;
	actorModel?: string;
	judgeModel?: string;
	/** Hash of the staged harness tree the actor actually ran against. */
	stagedTreeHash?: string;
}

export interface DogfoodResult {
	verdict: DogfoodVerdict;
	scenarioId: string;
	scenarioSha256: string;
	taxonomySha256: string;
	taxonomyClass?: string;
	checks: DogfoodCheck[];
	runCount: number;
	host: DogfoodHost;
	timestamp: number;
	workspace?: string;
	commitHash?: string;
	gitStatus?: string;
	worktreeFingerprint?: string;
	sessionID?: string;
}

export interface EvidenceRecord {
	id: string;
	kind: "verification" | "review" | "dogfood" | "tool_outcome" | "policy_evaluation" | "lifecycle_state" | "agent_assertion";
	confidence: EvidenceConfidence;
	observedAt: number;
	subject: {
		workspace?: string;
		commitHash?: string;
		worktreeFingerprint?: string;
		sessionID?: string;
		callID?: string;
		actor?: string;
	};
	source: Record<string, unknown>;
}

export type EvidenceSubject = EvidenceRecord["subject"];

export interface AuditEntry {
	ts: string;
	sessionID?: string;
	callID?: string;
	tool: string;
	/**
	 * `abstain` records a decision the guard deferred instead of resolving:
	 * the simulated permission seat cannot judge remote PR state, so
	 * `execute.before` decides for real. It is not an allow.
	 */
	decision: "allow" | "block" | "abstain";
	policyDecision?: PolicyDecision;
	phase?: "decision" | "outcome" | "event";
	durationMs?: number;
	reason?: string;
	input?: unknown;
	evidence?: {
		mutation?: boolean;
		targetPath?: string;
		/** Owner of a released stale file claim (stale_claim_takeover audits). */
		claimOwnerSessionID?: string;
		/** Age of a TTL-expired file claim, in milliseconds (claim_ttl_expired audits). */
		claimAgeMs?: number;
		verification?: {
			command: string;
			passed: boolean;
			/** A timed-out run is neither a pass nor a fail; the audit must not imply one. */
			timedOut?: boolean;
			fresh: boolean;
			durationMs?: number;
		};
		allowLive?: boolean;
		reviewVerdict?: "approved" | "changes_requested" | "rejected";
		/** Dogfood verdicts: pass/hold are recorded, rejected is refused. */
		dogfoodVerdict?: "pass" | "hold" | "rejected";
		dogfoodScenarioId?: string;
		dogfoodHost?: string;
		/** Every host a satisfied deploy matrix covered, not just the newest. */
		dogfoodCoveredHosts?: string[];
		evidenceId?: string;
		reviewer?: string;
		reviewTimestamp?: number;
		binding?: {
			workspace?: string;
			commitHash?: string;
			worktreeFingerprint?: string;
			recorderSessionID?: string;
			recorderRole?: "root" | "subagent";
			targetSessionID?: string;
		};
	};
}

export interface GitInvocation {
	repoDir: string;
	rest: string;
	/**
	 * True when the command text itself names the repository (`-C`,
	 * `--git-dir`, `--work-tree`, `GIT_DIR=`). False means `repoDir` is only
	 * the invocation's assumed base directory, which is the shell's working
	 * directory and not a fact the command string carries.
	 */
	explicitRepoDir?: boolean;
}

export interface ShellMutation {
	kind: "redirect" | "command";
	target?: string;
	what: string;
}

export type LearningStage = "exposed" | "developing" | "demonstrated" | "independent" | "critique";
export type LearningEvidenceKind = LearningStage | "needs-reinforcement";
export type LearningOpportunityType = "design" | "debugging" | "new-concept";

export interface LearningEvidence {
	concept: string;
	kind: LearningEvidenceKind;
	summary: string;
	timestamp: number;
	sessionID?: string;
	project?: string;
}

export interface LearnerConcept {
	stage: LearningStage;
	lastObservedAt: number;
	evidence: LearningEvidence[];
}

export interface LearnerProfile {
	version: 1;
	concepts: Record<string, LearnerConcept>;
}

export interface LearningOpportunity {
	type: LearningOpportunityType;
	concept: string;
	relevance: number;
	consequence: number;
}

export type ProjectMemoryKind = "fact" | "decision" | "constraint" | "lesson";
export type ProjectMemorySource = "user" | "file" | "git" | "tool" | "agent" | "portable";

export interface ProjectMemoryRecord {
	id: string;
	projectId: string;
	kind: ProjectMemoryKind;
	content: string;
	source: ProjectMemorySource;
	createdAt: number;
	sessionID?: string;
	commit?: string;
	paths: string[];
	supersedes?: string;
	status: "current" | "superseded";
}

export interface ProjectMemoryInput {
	kind: ProjectMemoryKind;
	content: string;
	source: ProjectMemorySource;
	sessionID?: string;
	commit?: string;
	paths?: string[];
	supersedes?: string;
}

export type ReviewFollowupSeverity = "P2" | "P3";

export interface ReviewFollowup {
	id: string;
	projectId: string;
	severity: ReviewFollowupSeverity;
	summary: string;
	reviewer: string;
	createdAt: number;
	resolvedAt?: number;
	sessionID?: string;
	commit?: string;
	paths: string[];
	status: "open" | "resolved";
}

export interface ReviewFollowupInput {
	severity: ReviewFollowupSeverity;
	summary: string;
	reviewer: string;
	sessionID?: string;
	commit?: string;
	paths?: string[];
}
