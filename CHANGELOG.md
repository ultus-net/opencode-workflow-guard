# Changelog

## 1.20.4

### Patch Changes

- 2890b4d: Render a verification timeout honestly in its output tail as well as its block reason.

    The tail carried two false claims about a suite that was killed at the limit.

    The first was the limit itself. Both surfaces reported it, and they rendered it
    with separate formatters. The dispatcher switched to millisecond precision for
    sub-second limits, while the verify engine kept `Math.round(ms / 1000)`. A 50ms
    limit therefore produced a reason saying "did not finish within 50ms" and a tail
    saying "Verification timed out after 0s". The tail contradicted the reason in the
    same message, and "0s" reads as no limit at all.

    The second was the outcome. The dispatcher snipped a timed-out tail as passing
    output, because the failing label's "Verification Failed" header would have
    restated the misattribution. That avoided one false claim by making another: the
    omitted-lines summary read "all tests passing" about a suite that never finished.

    `formatTimeoutLimit` now lives in the verify engine, next to the timeout it
    formats, and both the reason and the tail render through it. The dispatcher's
    private copy is deleted rather than kept in sync by hand.

    `snipVerifyOutput` now takes a three-way outcome (`passed`, `failed`, `unknown`)
    instead of a boolean, so a timeout is snipped under its own label: "outcome
    unknown, the run did not finish". Every call site states which of the three it
    observed. The post-edit validators also report a timeout as a timeout, naming the
    limit, instead of as a failed validator.

    The same attribution reached the compaction summary. It rendered
    `Test Verification: FAILED` from `passed` alone, so a timed-out run read as a
    failure in the context a post-compaction agent sees first. `VerifyResult` now
    carries `timedOut` and the limit that was hit, and both entrypoints report
    `TIMED OUT within <limit> (result unknown, not a failing test)`. `guard_status`
    and the decision audit expose the same two fields, so no caller has to infer the
    outcome from `passed`.

    The recorded-run type is shared rather than duplicated. `recordVerifyResult`
    takes the fields it actually stores, so the limit travels with the outcome
    instead of being dropped at that boundary.

    The claims-vs-evidence policy (Policy 24) filed a timed-out run as `failing`
    too. That is the same misattribution in the audit trail, and the guard's own
    dogfood run recorded it: several `experimental.text.complete` rows said
    "has failing verification evidence" for a run that had timed out. A timed-out
    run now gets its own `timed-out` evidence state, and its reason names the limit
    that was hit.

    The block reason also names the config file as `.opencode/workflow-guard.json
or .jsonc`. The `.jsonc` candidate was always read; the remedy text named only
    the `.json` form, so a project using JSONC could not tell its own config was
    supported.

    Regression coverage asserts the tail carries the limit at the precision it was
    set, never renders "after 0s", and never claims a killed suite passed, next to
    the existing checks that the reason names the limit and the remedy. Further
    checks cover the timed-out snip label, a validator timeout naming its limit, the
    compaction summary reporting the timeout rather than a failure, and the
    claims-vs-evidence state staying distinct from `failing`. The
    decision-code check keeps `verification_timed_out` distinct from
    `verification_failed`, because audit records, evidence, and the V2 permission
    seat key on the code rather than the prose.

## 1.20.3

### Patch Changes

- eb346c9: Policy 22 now judges every interactive-command pattern at command position, matching how monitors and pagers already worked. An editor name, `sudo`, `git rebase -i`, `git add -p`, or an unconfirmed `npm init` / apt / yum install that appears only as an argument is data, so `grep -n 'sudo'`, `grep -n 'git rebase -i'`, and `printf "%s" "vim is not installed"` are allowed. The commands themselves still block, including behind wrappers (`env FOO=1 sudo ls`, `timeout 5 sudo ls`), in a control-flow body (`while true; do sudo ls; done`, `then apt-get install curl`), through `eval`, through `sh -c`, and via `busybox`. A `sudo` wrapper is reported by the shell unwrapper, because unwrapping removes it before the command word. A command name delivered to a shell as stdin data (`echo 'vim x' | sh`) is a documented limitation.
- 1d3ff3d: Policy 6 no longer treats a copy source under a config path as a settings mutation when no live control plane is declared. `cp`, `ln -s`, and `install` are judged by their destination operand, so `cp ~/.config/opencode/templates/x ./draft.md` is allowed. A guarded destination still blocks, including through `-t`, `--target-directory=`, and `install -d`. A hard link stays blocked because it is a second writable name for the guarded inode, so `ln` without `-s` and `cp -l`/`--link` keep the broad match. `mv` keeps the broad any-operand match because the move removes its source. A guarded destination written after an fd duplication (`2>&1`) is now blocked as well; the duplication no longer splits the command into a fragment the guard does not read.

## 1.20.2

### Patch Changes

- 69991e8: Let the agent finish the cleanup a merged PR requires. `git branch -d <branch>` and `git branch --delete <branch>` are now permitted while the checkout sits on the protected branch, and a remote branch already merged into the remote default can be deleted with `git push <remote> --delete <branch>` or a `:<branch>` refspec.

    Both halves used to be blocked, so every merge ended with the operator running two commands by hand. The exemption stays narrow. Git refuses `-d` unless the branch is fully merged, so the deletion cannot drop an unreviewed commit. `git branch -D`, a forced refspec, `--prune`, `--mirror`, a protected branch name, an unmerged branch, and any fully-qualified refspec outside `refs/heads/` all stay blocked. Remote deletion resolves the branch through `refs/heads/<branch>` or `refs/remotes/origin/<branch>` explicitly, so a tag that shares the name cannot satisfy the merged check.

- 0bd33de: A reworded active task is a refinement, not a silent deletion, when its text keeps every word of the original and adds at least one more. The write now passes, the task keeps its original mutation window, and the acceptance is journaled as `todo_refined`. A reword that drops or substitutes a word still blocks, and a one-word task still needs an exact match.

## 1.20.1

### Patch Changes

- f465f87: Allow a stale protected checkout to sync. `git merge --ff-only [<ref>]`, `git rebase <ref>`, and `git pull --ff-only` are now permitted on `main`/`master` when the target is the branch's tracked upstream or the remote default and `HEAD` is already an ancestor of it, so the sync adds no commit and rewrites none.

    A protected branch with no safe sync path was the defect: every remote refresh was refused with "create a feature branch first", which left the primary checkout permanently stale. The exemption stays narrow. `git merge` without `--ff-only`, a bare `git pull`, a local branch target, a different remote branch, a named remote and branch, and a diverged branch all stay blocked.

    An unqualified `git pull` on a protected branch is now a blocked history write rather than an unclassified command, because with `pull.rebase` set it replays local commits. The permission seat defers any `pull` to `execute.before`, since whether the checkout is protected is a fact the seat cannot see.

## 1.20.0

### Minor Changes

- 4e63e6d: Refuse shell-spawned agent CLIs, and close the live-system and self-config gaps around them.

    - New Policy 28 blocks `claude`, `codex`, `gemini`, `aider`, and `opencode run` in command position. It unwraps shell wrappers, chained segments, `npx`/`bunx` package execution, and inline interpreter payloads first, so a spawned agent cannot bypass the guard's hooks. The host's `task` tool remains the governed path to a subagent.
    - Policy 4 now blocks Azure RBAC role-assignment changes, PR merges through `gh`, and raw DELETE requests through `gh api`, including wrapped and chained forms.
    - Policy 6 now blocks the `opencode plugin` and `opencode mcp` mutating verbs, so an agent cannot remove or replace the guard from its own control plane. Read-only listing stays allowed.

## 1.19.6

### Patch Changes

- 2b045c5: `guard_review_rubric` now names the workspace, base ref, and diff byte count it graded in a `Provenance:` line. When no listed base yields a diff it refuses with the workspace, every base it tried, and the remedy, instead of silently grading `git diff HEAD~1`. `HEAD~1` is graded only when the caller passes `base: "HEAD~1"`.

    The injected workflow guidance and both tool descriptions now say the calling session records the reviewer subagent's verdict, because a reviewer agent's host permission list may omit `record_review`.

    A recognized shell writer (redirect, `tee`, `sed -i`, `cp`/`mv`/`ln`, `rm`, `truncate`, `dd of=`, `git apply`, `git am`, and a `mv` source) is now refused when its target is claimed by another session, matching the direct-edit claim check. A shell write never acquires a claim, so it cannot strand one.

## 1.19.5

### Patch Changes

- aacd45a: Expose the provenance of verification and review evidence in `guard_status`.

    - `guard_status.lastVerify` now reports its observation timestamp and duration beside the command, pass state, freshness, evidence id, and commit hash. A configured `verifyCommand` that runs green therefore leaves a record naming when it ran and the commit it covered, instead of only an anonymous evidence id.
    - `guard_status.lastReview` now reports its observation timestamp together with `recorderSessionID`, `recorderRole` (`root` or `subagent`), and `targetSessionID`. Under `requireSubagentReview`, this shows that an approval came from a subagent session rather than the root session it was recorded for.
    - `record_review` keeps the recorder lineage on the stored verdict, and the durable review cache carries the same optional fields. `record_review` itself stays registered for every session; a deny-all reviewer toolset still needs the host permission grant in its own agent definition.

## 1.19.4

### Patch Changes

- 7ef8009: Allow sanctioned scratch writes, reclaim leaked file claims by TTL, and name the verify-config source.

    - `/tmp/opencode` is now a write allowance rather than a block with a nicer message. A write is allowed for a real session and only while the target's canonical location stays inside that exact directory. The root must be a real directory. A symlink that leaves it, a sibling that shares the prefix, a `..` traversal out of it, and a session-less write stay blocked. The todo and feature-branch gates still apply, as they do to every mutation. A scratch write skips the file-claim, prior-read, and mutation-evidence steps because it is not repository state.
    - A leaked file claim is now reclaimed by two audited rules, both scoped to the contended paths so a long-running command elsewhere keeps its claim. The existing idle rule stays. A new TTL rule releases a claim older than `claimTtlMs` (default five minutes, `WORKFLOW_GUARD_CLAIM_TTL_MS` wins) even when the owner record cannot be read, which covers a deleted session and a server restart. The reclaim is journaled as `claim_ttl_expired` with the owner and claim age, and the conflict message names the owner, age, and reclaim step.
    - `guard_status` reports `projectConfig.configPath`, the project config file actually read, plus `verifyCommandSource` (`environment`, `project-config`, `auto-detected`, or null). A null `verifyCommand` with a null source means the repository has neither a configured nor a detectable command, which is now distinguishable from an auto-detected command.
    - A reviewer agent's access to `record_review` is a host permission grant, not a guard policy. The tool stays registered for every session regardless of `requireReview`, so an agent with a deny-all permission list must allow it in its own definition. This release documents that lever and covers the registration with a regression test.

## 1.19.3

### Patch Changes

- 553810f: Narrow the V2 event subscription, honor the per-call abort signal, and wake the title settle on the delivered rename.

    - `ctx.event.subscribe()` now passes its `types` filter, so only the ten event types `handleV2Event` acts on cross the stream. Every other host event is dropped by the server before it reaches the plugin. The list is exported as `V2_EVENT_TYPES`, and the suite asserts it matches the handler's comparisons in both directions and that every entry is in `EventManifest.ServerDefinitions`. A type added to the handler but not the filter would otherwise become dead code that still compiles, which is how the previously repaired handlers broke.
    - The long-running guard tools that spawn subprocesses (`guard_worktree_create`, `guard_worktree_cleanup`, `guard_review_rubric`, `guard_recovery_restore`) now stop before starting work when the session was already interrupted. They read the per-call abort signal, which OpenCode 2's promise-layer tool context names `signal` and OpenCode 1's names `abort`. A cancelled call returns a `Cancelled` result instead of running to its own timeout. The check is placed before the work because `spawnSync` cannot observe an abort mid-flight. Short git-backed reads keep their five-second bound and are out of scope.
    - The title settle wait now ends as soon as the delivered `session.renamed` event reports that the title committed, instead of always sleeping the full 8 x 250 ms poll. The wake-up is registered before the session read, so a rename that lands during the read is still observed rather than costing an extra interval. A host that does not emit the event keeps the exact previous timing, and `titleSettleWorkaround: false` still disables the wait entirely.
    - `test:install` no longer fails its own cleanup with `ENOTEMPTY`. `opencode debug config` auto-starts a detached `serve --service` under the probe's isolated `XDG_*` roots, and killing the probe child left that service running and writing into the temporary project. The harness now stops every service it started before removing the directory, then retries the removal.

## 1.19.2

### Patch Changes

- 7db69f8: Restore V2 enforcement that keyed on event types the host never delivers, and honor the user interrupt.

    The V2 event stream is served from `EventManifest.ServerDefinitions`. A type present in `Definitions` but absent from that manifest is never delivered, even when a plugin handles it. Three handlers were built on such types.

    - Tool-outcome telemetry now records from `ctx.tool.hook("execute.after")` instead of the never-delivered `session.message.content.updated` type. The repeated-failure circuit breaker and the Policy 25 live-documentation research floor were dead on V2, because `getFailureCount()` could only return 0. A failed tool call now accrues failure debt and a successful call clears it, preserving the existing failure signature (`sha256(tool \0 error)`).
    - `session.execution.interrupted` is handled, so a user interrupt (Esc) suspends automatic continuation on V2. Only reason `user` suspends. `shutdown`, `superseded`, and `inactivity` are host-lifecycle events and leave continuation state alone. Ralph runs record the `user_stopped` outcome in the same handler, so both continuation budgets agree.
    - The MCP inventory refresh now triggers on the delivered `mcp.status.changed` instead of the never-delivered `mcp.tools.changed`, so a guarded server connecting mid-session is guarded without waiting for the next session. Widening stays additive; static tokens are never removed.
    - The idle handler now handles both delivered idle types: `session.status` with `status.type === "idle"` and the deprecated `session.idle`. Which one the server publishes is not settled, so relying on a single one could silently disable automatic continuation. A host that emits both for one transition still sends a single prompt, because the send holds a per-session in-flight lock. Side effects are unchanged.
    - The `command.executed` audit handler was removed. It never ran on V2, and no delivered event carries a slash-command invocation, so Policy 13 now documents that audit as V1-only.
    - Automatic continuation passes `delivery: "queue"` and `resume: true` explicitly instead of relying on host defaults.
    - The V2 entrypoint no longer imports the V1 entrypoint. `guardToolCall`, `guardToolDecision`, and `buildCompactionContext` moved to `src/lib/guard-api.ts`, which breaks an import cycle that pulled the V1 file and its SDK subtree into a V2 host. The builtin tool-description suffixes moved to `src/lib/tool-descriptions.ts` so both hosts share one copy.
    - Block toasts are no longer awaited on V2, where the client shim supplies no TUI surface. The thrown tool error still carries the block reason to the model.

## 1.19.1

### Patch Changes

- c2d4fad: Judge git commands against the tree they actually run in, and stop denying cwd-dependent commands from the wrong checkout.

    - `parseGitInvocation` accepts the shell's `workdir` as its base directory, so branch, mergeability, and protected-branch checks judge the checkout the command runs in rather than the session-bound one.
    - A linked worktree of the same repository is no longer treated as foreign state for git mutations and pushes.
    - PR preflight resolves `gh --head` / `-H` and `az --source-branch` to the worktree holding that branch, and the merge check takes the resolved ref instead of `HEAD`. A named source branch that no local checkout holds is refused, because review and merge evidence bind to the content of a checkout: substituting the caller's tree would let an approval of one tree satisfy a PR that publishes another.
    - The V2 permission seat defers cwd-dependent commands (`git push`, history writes, branch creation, PR creation) with code `repository_unidentified` instead of judging the session-bound checkout. An explicit `-C`/`--git-dir`/`--work-tree`/`GIT_DIR` stays decisive, and so does a push to `main` or `master`; a configured `protectedBranches` destination defers like any other cwd-dependent verdict. A block from another policy in the same compound command keeps its denial.
    - A repository claim is only an assignment: `GIT_DIR=` inside a commit message is message text, not a repository selector, including through `env`/`sudo`/`timeout` wrappers. A repository selection that cannot be resolved (`git -C $OTHER_REPO`) stays a boundary block even when the session's own workspace is a repository, because the linked-worktree exemption would otherwise resolve it to the workspace's own root.
    - A shell `workdir` in a different repository is not judged. The command runs there, so a relative target (`rm -rf dist`, `> artifact.txt`) would be validated against the workspace root while changing another tree. Recognized mutations and git writes in that workdir are blocked as a workspace escape, and reads there stay allowed. Recognized shell mutations are validated against the linked worktree the command actually runs in, so a `workdir` in a linked worktree of the same repository is judged where it lands.
    - An in-command `cd`, `pushd`, and `popd` now moves the directory later segments are judged in. `planShellSegments` walks the command and resolves each segment's own root, so `cd <other-repo> && git commit` is a write in that other repository instead of a commit in the session's checkout. The same walk drives shell-mutation validation, redirect snapshots, and the protected-branch check, so `cd nested && echo x > artifact.txt` is judged where the file actually lands. A `cd` inside a grouping subshell is scoped to it, and the subshell's directory stack goes with it. A `cd` inside a conditional or loop body is followed only as far as determinacy allows: that body runs in the current shell, but which body runs depends on a condition, so a construct whose body changes directory leaves the later directory undetermined and a mutation after it fails closed.
    - A newline separates commands exactly like `;`, so a newline-separated `cd` moves the tree of the lines that follow. The walk plans the raw command text instead of a whitespace-flattened copy, because flattening newlines erased that separator and a `cd <other-repo>` on its own line moved nothing.
    - A heredoc body belongs to the segment that introduces it, so its newlines no longer split it into separate commands. One header line may introduce several bodies (`cat <<A <<B`), and all of them stay with that segment. A body is scanned as code when the command reading it executes it (`bash`, `sh`, `python`, `source`, and the other launchers, or a pipe into a command), so a body feeding `cat` stays prose and documentation quoting a blocked command shape remains writable. A pipe hands the body to every stage, so a filter followed by a shell (`| grep x | sh`) is code too. `|&` pipes the same way, while `||` delivers no body because it runs the right side only on failure. A stage keeps the body prose only when its command word is a known filter (`cat`, `grep`, `jq`, `column`, and similar). Programs that can run a command named in their own arguments are not filters, so `sed` (`sed 'e'`), `awk` (`awk '{system($0)}'`), and `sort` (`sort --compress-program`) are scanned as code; matching the whole header line instead of the command word read the `echo` inside `sed -n '1e echo hi'` as a data consumer. Any other downstream command, including an uncommon shell such as `ash`, `busybox sh`, `make -f -`, or `xargs sh -c`, is scanned as code, because naming only the common launchers let those bodies run unread. That prose rule covers every scan: the interpreter scan, the shell-mutation scan, and the secret-read scan. An unterminated body still runs in the shell, so it is scanned to end of input instead of being dropped. The mask finds heredocs with the splitter's own quote tracking, so a quoted `"<<"` no longer opens a fake body and hides the payload that follows.
    - A git repository selector expands through the shell's own forms, so `git -C ~/repo` names the home-directory repository and `~user/path` keeps the path after the home. The attached short form (`git -C/path`) names a repository too. A selector the walk cannot expand keeps its literal text, so `git -C $OTHER_REPO` still fails closed instead of resolving to the workspace root.
    - Only a leading `eval` runs its body in the current shell, so only that form moves the directory of later segments. A leading environment assignment (`A=1 eval …`) still reaches `eval` and is followed, while a prose mention of `eval` in documentation is not.
    - A wrapper that changes directory (`env -C`, `sudo -D`, `--chdir`) is followed too. Its target moves only its own command, so `env -C <other-repo> git commit` is judged against that repository.
    - The walk expands only the forms a shell expands deterministically (`~`, `~user`, `~/…`, `$HOME`, `${HOME}`) and leaves everything else alone. An indeterminate target (`cd $DIR`, `cd -`, a `pushd` onto an untracked stack) is reported as indeterminate and fails closed for a mutation. Reads stay allowed. Another user's home is not readable portably, so `~user` joins the name onto this home's parent, the same guess the boundary scan makes. A workspace rooted at that parent therefore contains the guess; keep the workspace below the home directory, which is the usual layout, and the guess stays outside it.
    - A nested interpreter payload is judged against its own declared tree, recursively: `bash -c 'cd <other-repo> && git commit'` is one shell word to the outer shell, so its nested `cd` was invisible, and a launcher inside a launcher is now re-planned down to its innermost tree. A payload's `git -C <repo>` is checked against the workspace like any top-level git write. A working directory is read only where one actually applies: a Node spawn-family `cwd` (`execSync`, `spawn`, `fork`, …) or `process.chdir`, matched with a balanced scan so a nested call before the `cwd` key does not hide it. A bare `{cwd: …}` key in an unrelated object does not name a working directory, so it cannot foreign-flag a payload that writes in the workspace, and `regex.exec(str, {cwd})` is not read as a spawned process. A payload that mutates outside the workspace, and is not a linked worktree of it, is refused, and a payload whose working directory is not a literal (`{cwd: process.env.OTHER}`) fails closed for a mutation the same way the shell rule does. A payload launched from an indeterminate `cd` fails closed too, instead of being assumed to run in the workspace root. Known limit: only the Node forms are modelled, so another interpreter's own directory change (`python -c "os.chdir(x); open('a','w')"`) is not detected, though its absolute write targets are still caught by the interpreter scanner.
    - A `pushd` that only rotates the stack (`pushd +N`/`-N`, `pushd -n`) changes the directory in a way the walk does not model, so it is reported as indeterminate and fails closed for a mutation. `cd ~user` resolves to that user's home instead of being read as a workspace-relative path.
    - A `case` arm is recognised wherever the `case` keyword sits, including directly after `then`, `else`, `do`, or `elif`. Only a leading `case` used to open an arm, so `if true; then case x in x) cd <other>;; esac; fi` ran no recorded directory change and the `esac` closed the enclosing `if` frame instead. A pattern's own `)` closes no group either, and a real group close after `esac` still applies, so a `case` arm inside a grouping subshell stays scoped to it.
    - An inline interpreter payload is read as one whole shell word. The quote-escape idiom (`'\''`) closes and reopens a single-quoted span, so stopping at the first closing quote truncated `bash -c 'bash -c '\''cd <other-repo> && rm -rf x'\'''` to a bare `bash -c ` and the real nested command escaped the scan. Concatenated spans are now joined and quote escapes decoded before the nested walk judges the body at its own tree. Nesting deeper than the modelled depth is refused rather than skipped.
    - A trailing `-C`/`--git-dir` with no value names no repository but still carries the flag, so `parseGitInvocation` reports it as an explicit claim. The permission seat and `execute.before` then agree the command is unclassifiable instead of one judging it and the other deferring it.
    - Host session moves rebind the session workspace, journaled as `workspace.binding` / `workspace_rebind_session_move`. Only a genuine move rebinds: an announced `session.moved`, or a V1 update naming a new directory. The event names now match the pinned SDKs: V2 2.2.0 carries `session.moved` with `data.sessionID` and the destination `data.location.directory`, while `session.updated` is a V1 signal. A routine title or cost update no longer drags a session out of the linked worktree its own tool calls bound it to.
    - PR preflight reads `--head`/`-H`/`--source-branch` from the raw segment, so a `--head`-looking token inside a quoted PR body is not read as the source branch.
    - A verification timeout now tells the agent the truth about the remedy. The limit is set by the user, in the project `.opencode/workflow-guard.json` or `.jsonc`, or by `WORKFLOW_GUARD_VERIFY_TIMEOUT_MS` before the guard starts. The public type surface exports `VerifyRun`.

## 1.19.0

### Minor Changes

- 5f97b7e: feat: opt-in pre-deployment dogfood gate (Policy 27)

    Gates PR creation on a recorded run of the change on real hardware. Off by
    default, so no existing repository changes behavior.

    - `record_dogfood` records a run as `dogfood` evidence bound to the workspace,
      commit hash, and tracked-content worktree fingerprint. A tracked edit or new
      commit after the run makes the evidence stale.
    - Only a `pass` is durable, and only the newest record per workspace and host
      is kept. A `hold` stays diagnosable in memory with its taxonomy class and
      never becomes evidence. Recording a `hold` also discards that host's cached
      passes, so a process restart cannot re-open the gate on an older green run.
    - A `pass` requires every check row to be `pass` and at least one check row
      to exist, so the gate cannot be satisfied by a skipped check or by an empty
      observation. A `hold` must name a taxonomy class.
    - `requireDogfood` and `dogfoodDeployMatrix` (or `WORKFLOW_GUARD_REQUIRE_DOGFOOD`
      and `WORKFLOW_GUARD_DOGFOOD_DEPLOY_MATRIX`) enable the gate and declare the
      host labels that each need a passing run. Retention and hold eviction are per
      host and scoped to the workspace, so repeated runs in one repository or on one
      host cannot evict another repository's or host's only pass.
    - `WORKFLOW_GUARD_DOGFOOD_ACTOR`/`WORKFLOW_GUARD_DOGFOOD_DEPTH` mark a session
      spawned by a repository runner. Every policy still applies there, and the
      marker only refuses `record_dogfood`, so a tested session cannot certify
      itself.
    - `guard_status` reports `lastDogfood` and adds `dogfood` to
      `outstandingRequirements` when the gate is unsatisfied.

## 1.18.1

### Patch Changes

- c983c70: Report a verification timeout as a timeout, not as a failing test.

    Finalization runs the verify command with a bounded timeout. When the command
    exceeded it, the guard killed the process tree and then reported the outcome
    with the same message it uses for a failing assertion: "all tasks marked done
    but verification is failing". That wording sent the agent looking for a test
    that failed. Nothing had failed; the suite never finished, so the result was
    unknown.

    The two conditions now carry separate codes and reasons. `runVerify` returns
    `timedOut` and the limit that was hit, and the dispatcher emits
    `verification_timed_out` with a message naming the elapsed limit and the remedy
    (`verifyTimeoutMs` in `.opencode/workflow-guard.json`, or
    `WORKFLOW_GUARD_VERIFY_TIMEOUT_MS`). A genuine failure keeps
    `verification_failed` and its output tail unchanged.

    Both still block finalization. A timeout is not evidence of passing work, so
    allowing it through would be a silent weakening of the verification gate. Only
    the attribution changed.

    Regression coverage asserts five things: a timeout blocks finalization, the
    block reason does not claim a failure, the snipped tail carries no "Verification
    Failed" header, the limit is named at the precision it was set, and the reason
    names a remedy. Four of those fail against the previous message; the block
    itself already held, and must keep holding.

    The remedy is the one lever the agent cannot pull. `.opencode/workflow-guard.json`
    is tamper-protected, so the reason names both the project setting and the
    environment variable, and the operator applies it. That is deliberate: the guard
    reports what it knows, and does not pretend the agent can widen its own gate.

## 1.18.0

### Minor Changes

- 2a68c41: Qualify against OpenCode 2.2.0.

    OpenCode 2.2.0 reorganizes the `@opencode/ai` export surface. `Message` is no
    longer reachable from the package root there, and a root named import throws
    `SyntaxError: The requested module '@opencode/ai' does not provide an export
named 'Message'`. A V2 plugin that cannot be evaluated registers no hooks, so
    every policy would be inert while the host looks healthy. This release moves the
    import and the pins to the 2.2.0 package set.

    - **Import path.** `Message` moves from the `@opencode/ai` root to
      `@opencode/ai/effect`. On 2.2.0 the root no longer re-exports the schema
      surface, so a root named import throws, as quoted above; verified against the
      installed 2.2.0 dist. `@opencode/plugin@2.2.0` itself imports `Message` from
      `/effect`, so this is the host's own sanctioned path. No call site changes:
      `Message.user` is still the constructor used at `src/lib/v2-plugin.ts:542`.
    - **Pins.** `@opencode/plugin` and `@opencode/ai` move to `2.2.0`, and
      `@opentui/solid` to `0.7.0`, which `@opencode/plugin@2.2.0` declares as an
      exact peer requirement. `@opentui/core` is deliberately not added as a direct
      dependency: `@opentui/solid@0.7.0` already declares it as an exact dependency,
      so an extra pin would duplicate a resolution the tree already settles. The
      `@opencode-ai/plugin` `1.19.3` V1 pin is unchanged. Of the existing `overrides`
      entries, `solid-js` `1.9.17` still applies because `@opentui/solid@0.7.0` still
      peer-pins exactly `1.9.12`; `toml` `5.0.1` is unaffected.
    - **Todo capability.** The registry probe already covers this host, so 2.2.0
      needs no version check. Verified on the live 2.2.0 binary: `available` with
      `experimental.todo: true`, `unavailable` without it.
    - **Docs.** `docs/installation.md` carries a 1.18.x / 2.2.0 qualification row
      listing only the seats actually exercised, and the pin-set paragraph now
      explains the `@opencode/ai` root-versus-`/effect` boundary and why
      `@opentui/core` needs no direct pin.
    - **Test coverage.** `test/test-e2e.mts` gains two canaries that need no model
      provider: the permission seat denies a real finding and abstains on an
      undecidable push. They run inside the real host setup with the workspace taken
      from the host's own `location.directory`; the push case passes no client,
      because the point is that simulation skips the remote PR probe. The deny
      canary asserts policy identity (`secrets` / `secret_read`), not message prose.

    Verified on OpenCode v2.2.0: `npm run typecheck` clean, `npm test` 1370 passed /
    0 failed, `npm run test:install` 32 passed / 0 failed. The opt-in model-driven
    probes remained unavailable because the provider returned
    `Model unavailable` before guard behavior could run, which that harness reports
    as `live unavailable` rather than as a guard failure.

    The `zod` advisory is also cleared here. `GHSA-mrhx-c7xc-m3w5` covers
    `zod <4.6.6`, and the vulnerable `4.1.8` copy arrived through the exact
    `@opencode-ai/plugin@1.19.3` V1 pin while the V2 entrypoint imports `zod`
    without declaring it. A new `zod: 4.6.6` override dedupes both onto one patched
    copy, and `npm audit` now reports zero vulnerabilities. That override must be
    applied with a clean reinstall: an incremental `npm install` leaves the old
    resolution in place and fails 14 `test:install` checks, which reads as an
    incompatibility but is a stale tree.

    One pre-existing issue is deliberately not fixed here, because it needs a real
    binary probe and changes behavior beyond a host qualification:
    `src/lib/policy-posture.ts` describes the `code-mode-surface` rule as inert on the
    qualified hosts because they "register no `execute` tool". That rationale is not
    accurate: the tool is registered, and this repository's own session calls it on
    2.1.3.

### Patch Changes

- 2a68c41: Let the V2 permission seat abstain when remote PR state is unverified.

    Every non-protected `git push` was denied on OpenCode 2, with a message that contradicted itself. The seat always evaluates the policy core with `simulate: true`, which deliberately skips the remote GitHub/Azure PR probe. The core then reports `needs_approval` (`remote_state_unchecked`), and the seat collapsed every non-`allowed` status into `effect = "deny"`. The denial therefore demanded the result of a probe the same code path had just skipped.

    `needs_approval` is a third state meaning "cannot decide here", not a finding. `PermissionSeatResult.effect` now carries `abstain` alongside `allow` and `deny`. Only a `blocked` decision denies. An abstention leaves the host's configured effect and message untouched, so a configured `ask` stays `ask`, and `execute.before` runs the real check with the probe. The seat still cannot upgrade an effect.

    The abstention is journaled with `decision: "abstain"`, `reason: "deferred_to_execute_before"`, and the preserved `needs_approval` decision, so a skipped probe stays readable in the audit trail instead of appearing as a plain allow. The seat's fail-closed `catch` block is unchanged. `guard_why` still reports `needs_approval`, because that is the honest answer for a simulation; this changes the seat, not the policy core.

## 1.17.0

### Minor Changes

- 495ba8a: Add Policy 25, the live-documentation research floor. After repeated tool failures (default 3) with no live-documentation lookup since, the guard blocks the next mutation or shell call and directs the agent to consult a current source (`websearch`/`webfetch`, or an MCP documentation tool) instead of guessing from training data. Reads, greps, and research tools are never blocked.

    The floor is debt-based rather than success-based: an unrelated successful tool does not clear the debt, so a benign command cannot slip a guessed change back through. Only a successful research call clears it. It is enabled by default to force the failover and can be disabled with `requireLiveDocs: false` / `WORKFLOW_GUARD_REQUIRE_LIVE_DOCS=0`, or retuned with `liveDocFailureThreshold` / `WORKFLOW_GUARD_LIVE_DOC_THRESHOLD`. Decisions are audited (`reason: live_docs_research_floor`) and block feedback flows to the app log at warn level.

    Note for operators: the acting agent must be permitted to call a research tool, or the floor will (correctly) stall it. Agents whose toolset denies `websearch`/`webfetch` and exposes no MCP docs server should be granted one. Both the V1 and V2 entrypoints enforce the floor in parity.

    The gated surface is every mutating call, not just edits and shell: it includes `guard_worktree_create`, `guard_worktree_cleanup`, and `guard_recovery_restore`, so a guard-provided tool cannot be the way past a guard gate. Research recognition matches documented MCP server names (`mcp__context7__*`, `mcp__deepwiki__*`, `mcp__tavily__*`, `mcp__brave__*`), so a guard inspection tool or generic file reader cannot clear the debt by name accident. An unrecognised docs server can be declared with `researchTools` / `WORKFLOW_GUARD_RESEARCH_TOOLS`. A failed research attempt never accrues debt, so a flaky network cannot deepen the block it was meant to clear. An unparseable or non-positive threshold falls back to the default of 3 instead of silently disabling the floor.

    Also add Policy 26, sweeping repository claims vs read coverage. It is observability-only (like Policy 24): when the final response asserts a whole-repository fact ("the entire codebase uses X", "no other callers reference this") but the session has read or authored fewer than 2 distinct files, the mismatch is journaled and logged at info level. The response is never blocked or rewritten, since a search-heavy investigation can legitimately back such a claim with little read coverage. Both entrypoints report it in parity.

## 1.16.0

### Minor Changes

- e5fd6a1: Enforce per-task completion evidence for `todowrite`.

    A task may now enter `completed` only when the session recorded at least one file mutation inside that task's active window. Previously, a list-wide `todowrite` could flip every item to `completed` with no work behind it; the guard only journalled a `completion_claim_mismatch` audit record and allowed it. That signal is now an enforced policy.

    - **Per-task windows, not a session baseline.** Each active task records the session mutation count when it entered its current window. One mutation cannot vouch for several completions, so N completions need N mutations counted from the earliest of them, and work done before a task became active never counts toward it. A finished or dropped task releases its window, so reusing a task's text starts clean. Task identity is the task text with the read-only marker stripped, and occurrences are counted rather than matched by last write, so duplicate text cannot hide a new completion.
    - **`[read-only]` escape for review and investigation.** Tasks that legitimately change no file carry `[read-only]` in their text (also `[read_only]` / `[read only]`) and complete freely. Because the marker is an annotation rather than part of identity, it can be appended to an already-planned task instead of forcing a re-plan. Every use is journaled as `todo_completed_read_only`, so relabeling real work as read-only is visible in the audit trail instead of passing silently. Deliberately dropped work uses `cancelled`.
    - **Planned late.** A task first observed already `completed` has no window, so it is scored against the session's mutation history, bounded by the one-mutation-per-completion rule.
    - **Block message names the remedy.** A rejected write names the offending tasks and states the three legitimate paths: do the work, mark it `[read-only]`, or mark it `cancelled`.
    - **Simulation predicts the gate.** `guard_why` now reports the same verdict the enforcement path would, and does not move any task window.
    - **Steering, not just enforcement.** The `todowrite` tool description, the system-prompt guidance, and the compaction injection now state the lifecycle contract: plan before working, keep the list truthful, complete a task only after its work is done, and use the marker for genuinely read-only tasks.
    - **`guard_status` reports `taskEvidence`** (`active`, `completed`, `tasksWithoutRecordedWork`, `readOnlyTasks`), so the requirement is visible before it blocks anything.

    Todo state is per session and cleared on `session.deleted`. The completion check never replaces the finalization gates: fresh verification evidence and the review gate remain the authority on whether the work is done.

- 2818ad0: Adopt five OpenCode 2 plugin APIs that were previously unused, and correct documentation that had drifted from the host.

    `ctx.command.transform` now registers a server-side `/guard-status` command, so guard state is readable from every V2 client without the separately installed TUI companion. The report is delivered as a synthetic message, which costs no model turn.

    Read-only subagent roles now lose the mutating tools from their per-request tool snapshot in `session.hook("context")` (`write`, `edit`, `patch`, `apply_patch`, `shell`, `bash`, `execute`, `todowrite`, `subagent`/`task`, and the worktree lifecycle tools). Previously they received guidance text and were denied late in `execute.before`; now the model cannot plan the call at all. The `execute.before` seat is unchanged and remains the backstop for tools supplied outside the host snapshot. Every pruning is journaled as `session.context` / `read_only_role_tools_pruned`.

    `guard_worktree_create` uses the host worktree API when the host exposes a project id, so the worktree lands in the operator's configured `worktree.directory` and appears in host inventory. The host's answer is validated independently (existing directory, a registered worktree of this repository, never the primary tree) and any failure falls back to the existing git path. `guard_worktree_cleanup` still owns removal, because the host's `remove` has a `force` flag and no snapshot step, so delegating it could destroy uncommitted work the guard preserves. Cleanup accepts a directory outside the guard's storage only when the host declares it, and it asks the host to refresh its inventory afterwards.

    The MCP policy now widens its guarded server tokens from `ctx.mcp.list()`, refreshed on `mcp.tools.changed`. A renamed or enterprise instance of a guarded product is matched without a code change. Widening is one-way: removing a server adds nothing and the static token list stays the floor, because tool names are model-supplied text and the MCP policy is a live-system rail.

    `command.executed` is now journaled. The previous comment claimed V2 had no such event; the installed 2.0.10 schema has it, and the 2.0.15 host emits it.

    Docs corrected in the same pass: `docs/policies.md` now lists the V2 hook names alongside the V1 ones (V1 plugin implementations do not run on OpenCode 2), qualifies the `todowrite` version boundary (absent through 2.0.15, reintroduced in 2.1.x behind `experimental.todo`), and names `session.hook("compaction")` as the V2 compaction seat. Stale comments in `src/lib/v2-todo.ts` and `src/lib/v2-plugin.ts` now state the version boundary instead of asserting that no `todowrite` exists.

- 7842250: The V2 `permission.hook("evaluate")` seat now enforces instead of only journaling. It maps the host's normalized permission `action`/`resources` back onto the policy core and sets `effect = "deny"` with an attributable message, so a denied shell command or file mutation never starts. Shell resources feed the shell, git, destructive, and workspace policies, `read` resources feed the secret policy, `edit`/`write`/`patch`/`apply_patch` resources feed the boundary, tamper, secret, protected-branch, and todo policies, and guarded MCP servers feed the MCP policy. The seat only tightens: an explicit configured `deny` stays final, unmapped host actions remain with host policy, and a seat failure fails closed. `execute.before` is kept as the last-resort seat because it is the only one that sees raw tool input.
- f320ecf: OpenCode 2 policy posture: close a write-confinement escape, add the permission
  seat, ship installable static policies, restore the task/todo distinction, and
  pin the host dependency.

    **Security fix.** A session could widen its write boundary into another
    repository through a single allowed read, because a path-derived workspace
    candidate was adopted even for an already-bound session. That is the one change
    in this release with a security impact; see the dedicated write-confinement
    changeset for the mechanism and its regression checks.

    The rest:

    - **Permission seat.** `ctx.permission.hook("evaluate")` now denies before a
      tool starts, tightening only: a configured `deny` is already final, so the
      hook never re-permits one.
    - **Static policy posture.** `opencode-workflow-guard policies --print` emits a
      host-level policy block for invariants a repository cannot lift. It prints and
      refuses to install, because a plugin that writes the config holding its own
      static rails has moved them back inside the plugin.
    - **Todo capability.** The `todowrite` capability is probed from the tool
      registry instead of inferred from history, so OpenCode 2.1.x gates a session
      that never planned while 2.0.x still fails open, now with a once-per-session
      warning and a `todoCapability` field in `guard_status`.
    - **Pinned host dependency.** Direct dependencies no longer float on `latest`,
      and `guard_status` reports the qualified host version next to the loaded one.
    - **`setup` writes the right key.** OpenCode 2 reads `plugins`, not the singular
      `plugin`; the old writer produced a config that looked configured and loaded
      nothing on 2.x. The TUI file is the exception: `tui.json` keeps singular
      `plugin` on both majors, because 2.x reads that key and migrates it into
      `cli.json.plugins`.
    - **Subagents inherit the parent's write boundary.** A subagent has no direct
      binding of its own, so a path-derived candidate used to look like a first bind
      even when its parent was confined: one allowed foreign read moved the child
      into another repository. Registration now resolves the nearest bound ancestor
      first, so the child stays inside the parent's boundary and the refusal is
      journaled.
    - **Adopted current plugin APIs.** Server-side `/guard-status` command, read-only
      tool pruning from the per-request snapshot, native worktree creation with
      host-declared cleanup, and a widen-only MCP inventory.

    ## Verification status

    Probe-gated, not date-gated. Verified on the installed host:

    | Gate                                             | Result                                                                                                                                                                                                         |
    | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
    | `npm run typecheck`                              | clean on the final tree                                                                                                                                                                                        |
    | `npm test`                                       | 1261 passed, 0 failed                                                                                                                                                                                          |
    | `npm run test:install`                           | 27 passed, 0 failed, on OpenCode v2.0.15                                                                                                                                                                       |
    | `WORKFLOW_GUARD_LIVE_E2E=1 npm run test:install` | 29 passed, 0 failed, 3 live unavailable. All three model-driven probes reached the provider, got `Model unavailable: openrouter/openrouter/auto`, and were classified unavailable rather than passed or failed |
    | Static-policy denial canary                      | **NOT RUN**: needs a live session and an operator-installed config; the guard's tamper rail correctly blocks an agent from writing a live control-plane path                                                   |
    | OpenCode 2.1.x todo acceptance                   | **NOT RUN**: the installed host is 2.0.15 and has no `todowrite` to probe. Covered by synthetic registry and session data only                                                                                 |

    Do not read the unrun rows as passes. They are recorded gaps, and each names the
    condition that would close it.

- 4540e9c: Add `opencode-workflow-guard policies --print`, which emits a static host-level policy block for invariants a repository cannot lift: protected-trunk pushes, live control-plane edits, secret reads, external-directory widening, and the Code Mode surface. The command prints JSONC to stdout and refuses to install it, because a plugin that writes the config holding its own static rails has moved them back inside the plugin.

    **The default emits both host envelopes.** OpenCode 2.0.x evaluates `experimental.policies` with `action: "permission"`, and OpenCode 2.1.x evaluates a top-level `policies` array with `action: "tool.use"`. Each host ignores the key it does not read and reports no error, so a single-key block loads cleanly on the other host and enforces nothing. Live denial canaries confirmed both silent no-ops: the `2.0` block executed a denied command on 2.1.3, and the `next` block executed it on 2.0.15. `--print` therefore defaults to `both`, and `--format 2.0` / `--format next` remain for pinning one host.

    The same canaries confirm the default block denies on both hosts with `Blocked by configuration policy`. The `execute` invariant is documented as inert on both qualified hosts, because neither registers an `execute` tool.

    See [docs/policy-posture.md](docs/policy-posture.md) for precedence, the two rules that are judgement calls, the acceptance matrix, and the residual risk: whole-string shell globs do not cover compound command lines, and a config that can be written can be edited.

- 19b846b: Probe the host's `todowrite` capability instead of inferring it from session history. OpenCode 2.1.x reintroduces `todowrite` behind `experimental.todo: true`, and on that host a session with no todo list has never planned, which must gate mutations. On 2.0.x the tool does not exist, so the gate still fails open; that path now logs once per session, journals an audit record, and reports `todoCapability` in `guard_status` instead of staying silent.

    Also add a completion-laundering audit signal. Marking a task `completed` with no mutation since the previous `todowrite` writes a `completion_claim_mismatch` record. The signal alone never blocked. A later policy enforces per-task completion evidence; see the `todowrite` per-task completion evidence changeset for the enforced form and the `[read-only]` escape.

    Live acceptance on OpenCode 2.1.3: `ctx.tool.list()` at setup exposes
    `todowrite` when `experimental.todo: true` is set and omits it when the flag is
    false, so the probe reports `available` and `unavailable` against the real host
    registry rather than synthetic data. The capability probe, the gate inversion,
    and the fail-open path are also covered by unit tests.

### Patch Changes

- ca914cb: Clear the dependency audit so a release can ship clean.

    `npm audit` reported 10 vulnerabilities (4 high, 6 critical). Three are leaf packages with direct fixes, applied by `npm audit fix`: `launch-editor` 2.14.2, `shell-quote` 1.12.0, and `brace-expansion` 2.1.7.

    The remaining five are nested inside the OpenCode host dependency tree, where the parent packages hard-pin the vulnerable ranges. Two `overrides` entries clear them:

    - `solid-js` 1.9.17: `@opentui/solid@0.6.6` peer-pins exactly `1.9.12`, which requires `seroval ~1.5.0` and carries memory-exhaustion and thenable-assimilation advisories. `1.9.17` requires `seroval ~1.6.8`, which is patched. The TUI imports `solid-js` directly, so this is the version the guard actually runs.
    - `toml` 5.0.1: `effect@4.0.0-beta.83` (via `@opencode-ai/plugin`) requires `^4.1.1`; `toml <=5.0.0` carries three quadratic-complexity denial-of-service advisories. `5.0.1` keeps the single `parse` export the caller uses, and the guard never parses TOML itself.

    `npm audit` now reports zero vulnerabilities. Note that `npm overrides` apply only to the root project, so this protects this repository's install and CI, not a consumer's transitive tree; a consumer resolves the parent-declared ranges unless it declares the same overrides. Both entries are documented in `docs/installation.md` and should be dropped once the parent packages widen their ranges.

- 0467945: Settings tamper now flags `patch` and `perl -i` / `perl -pi` in-place editors when their target is protected OpenCode config (`opencode.json`, `.config/opencode/**`, `.opencode/**`). Previously `V_LIST` in `src/policies/tamper.ts` omitted these verbs, so they could rewrite guarded settings without tripping the tamper policy. Regression tests cover the blocked targets and the allowed normal-file cases.
- 1a76df9: Pin every direct dependency to the exact version this build is qualified against instead of `latest`. A floating host API lets a new major load and silently no-op, which is the failure mode the migration guide names. `guard_status` now also reports `qualifiedHostVersion` next to the live `hostVersion`, so a mismatch is visible before it becomes an inert hook.

    Qualify OpenCode 2.1.3 and move the host pins with it: `@opencode/plugin` and `@opencode/ai` to `2.1.3`, and `@opentui/solid` to `0.6.6` (the 2.1.3 peer floor). A 2.0.x pin set on a 2.1.x host does not degrade gracefully: the plugin imports an `effect` path the host no longer provides, so the host reports `failed to load plugin` and every policy is inert. This was reproduced, then fixed by moving the pins.

    Fix `opencode-workflow-guard setup`, which wrote the singular `plugin` key unconditionally. OpenCode 2 reads only `plugins`, and its config schema drops the singular key without an error, so setup on a 2.x install produced a config that looked configured and loaded nothing. Setup now detects the target from the existing config, defaults to OpenCode 2, and accepts `--major 1|2` to state it explicitly.

- bdea302: Security fix: a session could widen its write boundary into another repository through a single allowed read. `registerSessionWorkspaceFromToolCall` adopted the git root of any `workdir`/`filePath` argument, even when the session already had a bound workspace, so reading a file in a foreign repository moved the boundary there and later writes into that repository were allowed. A path-derived candidate now binds only an unbound session. Widening a bound session requires an explicit host-declared per-call worktree (worktree isolation and relay flows), and every granted or refused widening is journaled as `workspace.binding`. Regression checks cover the foreign-read, foreign-write, and legitimate host-worktree cases.

## 1.15.5

### Patch Changes

- aeadda1: Reap stale project-memory coordination markers during the daily maintenance pass: markers (`*.sqlite.active.*`) left behind by processes that died without closing their store previously accumulated until the 100 MB storage ceiling triggered eviction, so a healthy machine collected unbounded zero-byte files. Maintenance now removes provably dead owners opportunistically, keeping the project-memory directory's file count bounded without storage pressure. Markers owned by live or unidentifiable processes are never removed.

## 1.15.4

### Patch Changes

- 383f50c: Document the proactive workflow-tool surface in the README: a Proactive Workflow Tools section covering task planning (`guard_next_tasks`, `guard_status`), the secondary review gate (`guard_review_rubric`, `record_review`), worktree isolation (`guard_worktree_create`/`guard_worktree_cleanup`), review follow-up debt (`guard_review_followups`/`guard_review_followup_resolve`), policy simulation (`guard_why`, `guard_audit`), project memory, and Socratic learning, with refreshed test-count badge and links to the tool specifications.

## 1.15.3

### Patch Changes

- d786bd5: Accept workspace-symlink-aliased absolute paths in the workspace boundary: a target that lexically looks outside the workspace root (for example `/home/hunter/...` where `/home` is a symlink to `var/home` and the workspace root lives under `/var/home/hunter/...`) is no longer blocked as `workspace_escape` when its canonical resolution is inside the root. Symlinks inside the workspace that point outside stay blocked (including new files under them, via the nearest-existing-ancestor walk), and indeterminate canonicalization still fails closed to the lexical verdict.
- 35871df: Fix branch-creation staleness classification when the command carries shell redirections: `git switch -c feat/x 2>&1` (or `2>/dev/null`, `> /dev/null`) no longer misclassifies the redirection token as an explicit start point and fails closed; redirections are ignored and the HEAD-based or explicit start-point check applies as intended.
- 93bc6bf: Expand the provider-free e2e harness to verify guard policy decisions via `guard_why` simulate (protected-branch push, secret-file reads, workspace boundary escape, interactive TTY shell-safety), project configuration loading from `.opencode/workflow-guard.json`, and the full config-gated 18-tool registration surface through the real OpenCode runtime. Test-only change; no runtime behavior changes.
- c8021fd: Dynamic shell syntax blocks now name the detected construct and a concrete remedy instead of a generic message: command/process substitution ($( ), backticks, <( ) / >( )) points to rewriting with literal values or separate literal commands and to simulating with guard_why, malformed quoting points to simple balanced quoting, and the IFS/ambiguous-whitespace variants name their construct. The fail-closed decision, block code, and all detectors are unchanged.
- 0c21118: Seed stale-write freshness observations from allowed shell redirect writes: a file the session just created or rewrote via `cmd > file` can be edited without a redundant re-read, extending the existing edit/write seeding (LL-003) to shell writers. Redirects to `/dev/null`, the `/tmp/opencode` scratch directory, or outside the workspace seed nothing, identical-byte (no-op) redirects do not seed, and the not-read block message now also suggests coordinating when another session may own the file.

## 1.15.2

### Patch Changes

- ec96e30: Resolve every workspace-dependent guard decision from the call's own context and the session's own workspace binding instead of one process-global slot: concurrent loop sessions sharing a single guard process no longer re-anchor each other's boundary checks, git push/branch evaluation, `guard_status`, or `record_review` bindings (session workspaces are registered from tool-call arguments or host-provided per-call worktrees, and a plugin-instance default can no longer re-anchor an already-bound session).

    Bind secondary-review verdicts per exact worktree: `getLastReviewResultForWorkspace` prefers an exact worktree-path match, then a same-repo review whose tracked-content fingerprint matches the consuming worktree, and only then falls back to repository-level recency — so two loops sharing one repository stop displacing each other's approvals between `record_review` and `gh pr create`. `record_review` without any resolvable reviewed workspace (no explicit `directory`, no session binding, no per-call worktree) is now rejected with an actionable cause instead of silently binding to a latched root.

    Make the PR-creation lockfile gate section-aware for `package.json`: it fires when a section the lockfile records changed (`dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies`, `peerDependenciesMeta`, `engines`, `packageManager`, `overrides`, `resolutions`, `workspaces`, `pnpm`, `name`, `version`). Scripts-only or metadata-only manifest edits — which regenerate `package-lock.json` byte-identical — no longer block PR creation with an unsatisfiable demand. `Cargo.toml`/`go.mod` keep the conservative manifest-changed trigger.

## 1.15.1

### Patch Changes

- 14a07f1: Branch creation freshness gate honors explicit fresh start points

    `git switch -c <name> origin/main` (and `git checkout -b <name> origin/main`)
    no longer fails when the current branch is behind the remote default: a start
    point that already contains `origin/HEAD` makes the new branch fresh by
    construction, so the HEAD-based staleness check does not apply to it.
    Classifiable start points are the literal ref or SHA operand of the creation
    flag (including `-c<name>`-style attached forms and valueless flags around
    them); variables, quoted or otherwise indeterminate tokens, and unknown or
    value-taking flags fail closed to the previous check. Creations without a
    start point are unchanged.

    Block reasons now name what was actually checked — the current branch and its
    distance from the remote default — and remedies that work under the guard
    (rebase or ff-merge the branch, or branch from the remote default directly),
    instead of suggesting `git pull` on main, which does not address a stale
    non-main branch and previously kept the block in place even after the local
    `main` ref was updated.

- 2cbeab1: TUI companion: drop the duplicate home-footer badge on OpenCode 2

    The V2 companion claimed both `home.footer.status` and `prompt.footer.status`,
    and OpenCode 2 mounts both footers on the home screen, so the
    `Workflow Guard 🛡️` badge rendered twice there (once in the prompt footer row
    next to the location path, once in the bottom status bar next to the version).
    The companion now claims only `prompt.footer.status`, which is mounted on every
    screen (home and session composers), so the badge renders exactly once; the
    home footer bar returns to its builtin contents (MCP/plugin indicators,
    version).

## 1.15.0

### Minor Changes

- 4797e62: The loaded guard version is now visible: `guard_status` reports it as `pluginVersion`, and the startup app log states `Workflow Guard v<version> plugin initialized`. This closes the silent-stale-installation trap where OpenCode resolves a configured bare plugin name through Node's parent-directory lookup from its configuration location — a copy in a parent `node_modules` (for example a pnpm-managed home directory) shadows both OpenCode's plugin cache and a global `npm install -g`, so updates to the wrong surface leave an old version running. `docs/installation.md` and `docs/troubleshooting.md` now document the shadowing behavior, how to verify which copy actually loaded, and how to update it (`opencode service restart` reloads the background service).
- 3ec7161: `record_review` supports an opt-in strict recorder mode: setting `requireSubagentReview: true` in `.opencode/workflow-guard.json` (or `WORKFLOW_GUARD_REQUIRE_SUBAGENT_REVIEW=1`) rejects approvals recorded by the root session itself, so a passing verdict must be recorded from a subagent session with a parent. This closes the root-session self-approval path that content binding intentionally leaves open for relay flows with read-only reviewer toolsets; changes-requested findings remain relayable, the default behavior is unchanged, the audit entry records reason `subagent_recorder_required`, and `WORKFLOW_GUARD_REQUIRE_SUBAGENT_REVIEW=0` disables the requirement even when project config enables it. `guard_status` echoes the effective requirement in its `projectConfig` summary.
- aae4ca6: `guard_status` now includes a read-only `gitHygiene` snapshot: local branches already merged into the mainline (capped list plus true count, excluding the current and unmerged branches), prunable worktree admin entries (clearable with `guard_worktree_cleanup` / `cleanupGitWorktree` or `git worktree prune`), and the current branch's base-behind distance when a remote base exists. Hygiene itself stays manual — the guard reports accumulated git state, it never prunes, fetches, or deletes branches on its own.

### Patch Changes

- 99dd23f: Workspace-boundary blocks now attribute the unresolvable-variable cause: a mutation, redirect, or patch target containing an unresolvable `$VARIABLE` reference (for example `mkdir -p $D/sub` or `> $CACHE/out.txt`) is indeterminate without executing shell semantics and is treated as outside the workspace, but the block message now says so — "contains an unresolvable variable reference … use a literal workspace-relative path" — instead of the generic escape message, across the edit/write path, `apply_patch`, and shell mutations. Deterministically expandable forms (`~`, `$HOME`) and literal paths inside the workspace keep the generic messages; the fail-closed behavior itself is unchanged. docs/policies.md and docs/troubleshooting.md document the rule and the remedy.
- e1065bf: `guard_review_rubric` diff invocations keep a trailing `--` after the revision so a configured base ref can never parse as a pathspec (defense-in-depth on top of the revision-before-`--` fix), and the default-bases fallback loop (origin/main → origin/master → main → master, then HEAD~1) is directly asserted: a repository with no origin remote embeds the real branch diff from the local main branch.
- 634d748: Scratch-directory cause attribution: `/tmp/opencode` is the OpenCode environment's designated agent scratch space, but the workspace boundary is workspace-absolute and does not cover it, so writes there stay blocked. Block messages for targets under it (edit/write, apply_patch, and shell mutations) now name the directory and point to the remedy — write scratch as an untracked file inside the workspace instead of outside it — instead of the generic escape message that read as a guard bug (six of the device audit's boundary blocks were this class). The enforcement decision is unchanged.
- 2cb9fd8: Stale file-claim takeover for a missed idle release: a direct-edit claim created before its owner's last recorded idle timestamp cannot belong to an in-flight tool call, so when another session hits that conflict every provably stale claim of that owner is released (each re-checked after the owner lookup) with an audited `stale_claim_takeover` entry instead of blocking every session until the owner is deleted or the service restarts. Owners still mid-session (no idle timestamp), clients without a session lookup, and failed lookups keep the block (fail-closed), and `guard_why` remains read-only. Claims now record their creation timestamp, and a same-session re-claim refreshes the stored claim so its release matches the in-flight call.

## 1.14.1

### Patch Changes

- 7342e5d: Fix the review→PR preflight so its documented flow can satisfy itself, and scope review freshness to the reviewed content.

    - **PR preflight binds reviews to content, not session identity.** A passing secondary review now satisfies `gh pr create` / `az repos pr create` when its binding (same repository, same commit hash, same tracked-content worktree fingerprint) matches the tree the PR publishes, regardless of which session records the verdict or creates the PR. The gate previously also required the review's target session to equal the PR-creating session's ID; since `record_review` records from a secondary session and sessions can move between directories (`session_move`) or spawn subagents from other roots, a review recorded from a subagent rooted in a linked worktree could never satisfy a PR created there. The review-before-PR requirement itself is unchanged, and the failing preflight now names the actual cause (changes requested / unreadable worktree / tracked content changed after review / commit hash drifted while tracked content stayed identical).
    - **Review freshness is scoped to the reviewed diff.** Recorded approvals are bound to tracked repository content (index + worktree-vs-index fingerprint + commit hash) instead of the full worktree fingerprint that also hashed untracked file contents. Creating, editing, or deleting an untracked scratch file no longer invalidates an approval, and mutations (including in sibling worktrees) no longer erase the whole review record; any tracked edit or new commit still does. Untracked scratch cleanup therefore keeps `guard_status` fresh and the PR preflight passing.
    - **`record_review` accepts recorders of any session type and reports its binding.** Reviewer agents are commonly configured with a read-only toolset (glob/grep/question/read/webfetch/websearch) that excludes `record_review`, while the tool previously rejected root/orchestrator sessions - leaving no session type able to both produce the verdict and record it. The tool now accepts any recorder session, binds the verdict to the recording session's resolved directory, echoes that binding (directory, commit, fingerprint) in its result, and audits the binding key plus recorder lineage (`recorderRole: root | subagent`) on every `record_review.verdict` entry. Relaying a verdict through a root session is allowed but flagged in the result; independent secondary reviewer subagents remain the recommended flow. A verdict whose directory has no computable tracked fingerprint (not a git repository) is rejected loudly with the exact reason instead of silently not binding. If your reviewer agent's toolset can include plugin tools, prefer adding `record_review` (and `guard_review_rubric`) to it so the reviewer records directly.
    - **`pr create` preflight acceptance is audited.** When a PR preflight accepts a review, an auditable `pr-preflight.review-binding` entry records the evidence ID and binding key so mismatches are diagnosable from `guard_audit`.
    - **`guard_worktree_create` reports git exit status and rolls back partial failures.** `git worktree add` creates the branch ref before the checkout, so failures after that point (path collisions, killed checkouts on large repositories) previously surfaced only stderr progress text and left the created branch behind. Failures now include the exit status (null/timeout/signal when killed), the branch created by the failed call is deleted (branches that already existed are preserved), a pre-existing target path is left intact (including a live registered worktree whose sanitized name collides, which must never be force-removed as rollback), and stale worktree admin entries are pruned only for the new-path case so a retry starts clean. Large checkouts can raise the timeout with `WORKFLOW_GUARD_WORKTREE_TIMEOUT_MS` (default 15s).

- 776913f: `guard_review_rubric` now embeds the real branch diff. The tool passed `--` before the revision (`git diff -- <base>...HEAD` and `git diff -- HEAD~1`), so git parsed the revision as a pathspec and every rubric prompt carried an empty "Code Diff Under Review" block — reviewers were handed the 5-axis rubric with no diff to evaluate. Fix the argument order (revision before `--`) and add `--no-ext-diff`, matching the verification fingerprint convention. A regression test pins that a real change's content and path appear in the rubric.
- ea3cab7: Interactive monitor detection now only flags a monitor in command position, so a monitor name used as an argument no longer blocks a benign command. The detector matched `top`/`htop`/`btop`/`atop`/`glances` anywhere as a whitespace-delimited token, so `az keyvault secret show --vault-name x --name top` (observed live in the device audit) and `echo top` were rejected as an "interactive process monitor".

    It now unwraps shell wrappers (`sudo`, `env`, `timeout`, `command`, …), splits quote-aware, and checks each segment's executable: `top`, `htop`, `… | top`, `sudo top`, `timeout 5 top`, `busybox top`, `eval top`, and `sh -c top` are still blocked, while `az … --name top`, `echo top`, `ls top-level-dir`, `top -b`, and `sh -c '… top …'` quoting stay allowed. `top`'s batch-mode exemption is scoped to its own arguments so `sudo -b top` is not mistaken for batch mode. Indirection this does not model (`watch`/`xargs`/`man`, `find -exec`/`su -c`, and shell loop bodies such as `while true; do top; done`) is a known limitation, documented in the policy doc alongside the existing "pager names in arguments are not execution" rule.

- 75d233c: A successful `edit`/`write` now records the session's stale-write observation of the bytes it just authored, so iterating on a file the session created or modified no longer demands a redundant re-read. Previously only `read` seeded the observation, so a follow-up `edit` to a just-written file was blocked with "has not been read by this session" (the most common guard block in local audit logs, including agent-authored temp scripts).

    - The observation is seeded only when the file content actually changed (the pre/post digest differs), so a no-op or failed mutation seeds nothing; an external change after the mutation still fails the next comparison and blocks the edit. V2 additionally skips errored calls outright.
    - Observations remain per-session and are cleared on session idle/deletion. `apply_patch` results also seed the session observation, while its clobbering pre-check remains outside this bounded mechanism as documented.

- 009bf78: `guard_worktree_cleanup` / `cleanupGitWorktree` is now idempotent for a registered worktree whose directory is missing — the prunable admin entry that `git worktree list` shows after a manual removal, a crashed add, or external cleanup. It deregisters the stale entry instead of failing with "does not exist". Paths outside the configured storage directory, and paths that are not registered worktrees of the repository, are still refused; a failed prune is reported with its git exit status.

    The deregistration runs a repo-wide `git worktree prune` for the current repository: every worktree whose directory is missing at that moment is deregistered, so a temporarily unavailable path's admin entry can be dropped. Worktree contents are never touched, and `git worktree repair` restores admin entries if a path returns.

## 1.14.0

### Minor Changes

- d240134: Add opt-in `liveControlPlanePaths` (project config `.opencode/workflow-guard.json`, or the `WORKFLOW_GUARD_LIVE_CONTROL_PLANE_PATHS` env override). When set, the Settings Tamper Guard classifies by runtime consumption instead of filename segments: only targets that resolve under a declared live control-plane root are protected (symlink-aware), so copying **from** a live config path into a sanctioned workspace draft is no longer blocked, and versioned drafts (a project `.opencode/`, a dotfiles `.config/opencode`, a worktree) are editable. Roots must be absolute (`~`/`$HOME` are expanded); an unusable root rejects the whole set and falls back to the legacy fail-closed segment matching. Unset keeps the legacy behavior.

## 1.13.6

### Patch Changes

- 0724061: Fix evidence freshness in worktrees containing untracked special files: `getGitWorktreeFingerprint` no longer voids on a single unreadable or unopenable untracked entry. Directory symlinks hash their link string (git semantics - re-pointing a link moves the fingerprint, changing the link target's contents does not), FIFOs/sockets hash path and mode, and unopenable files are skipped with a `worktree-fingerprint` entry naming them in the durable audit trail instead of returning `undefined` for the whole fingerprint. PR preflight now names the actual cause when an existing approval cannot be matched (missing fingerprint binding, fingerprint mismatch, or uncomputable fingerprint) instead of the misleading generic "review approval required".

    Also changes the `.gitignore` pattern from `node_modules/` to `node_modules`: the directory-only pattern does not match a `node_modules` symlink (as created in isolated worktrees), which previously let `git add -A` stage it.

## 1.13.5

### Patch Changes

- 15876c0: TUI companion: degrade gracefully when a V2 slot render fails

    V2 slot renders (home/prompt footer badge) no longer rethrow when the TUI
    render context is unavailable. Previously the host error boundary toasted
    "workflow-guard-ui crashed in slot home.footer.status: No renderer found" on
    every retry after a plugin version swap inside a long-running session. A
    failing slot now renders nothing and retries on the next render pass, while
    failures are logged with full context (stack, solid owner context keys,
    `RendererContext`/`usePlugin` probes) to
    `$XDG_STATE_HOME/opencode/workflow-guard-ui.log` (default
    `~/.local/state/opencode/workflow-guard-ui.log`, size-capped). Logging is
    bounded to the first 3 failures per slot between successes, with recovery
    logged again; every setup and module load is logged for easier bug reports.

## 1.13.4

### Patch Changes

- 82501e7: Settings-tamper and shell-redirect detection run on the quote-stripped residue of each command segment: self-contained quoted spans are command data and their ">" characters are not redirects, while redirect targets keep their value whether quoted or not and quote-concatenated paths keep normalizing.

## 1.13.3

### Patch Changes

- cd2448e: Fix a V2 todo-gate deadlock: OpenCode V2 has no builtin `todowrite` tool, so sessions driven by builtin tools could never satisfy the Policy 1 active-todo gate and every `edit`/`write` was blocked forever. Todo reconstruction now distinguishes "no todo capability" (history contains no `todowrite` part → unknown → the gate is skipped) from "definitively empty" (a `todowrite` part exists and reports no active tasks → still enforced). The parent-chain walk continues past unknown links and fails open only when no ancestor supplies a list, so a subagent still attributes mutations to a parent that owns the todo list. Fixes #148.

## 1.13.2

### Patch Changes

- dd4ce6d: Fix V2 runtime compatibility: register the TUI companion's keymap layer from an app-slot render instead of plugin setup (`ctx.keymap.layer` resolves only inside the TUI's provider render tree; setup crashed with "Keymap.Provider is missing" on opencode v2.0.10), read the V2 `tool` field (with `name` fallback) when reconstructing todos and tool outcomes from message parts, and stop treating numeric SQL/awk comparison operands (`WHERE count > 5`, `n >= 10`) as shell file redirects.

    Backwards compatible: the OpenCode 1.x server and TUI entrypoints are byte-identical, no config schema changes, and the dual default export is retained (patch bump). The only semantic change is the redirect relaxation above; real redirects (`> src/a.ts`, `>>`, fd forms, `/dev/null`) are unchanged.

- Documentation: `docs/installation.md` now shows the OpenCode 2 targets (`opencode plugin add`, native `plugins` key, TUI companion in global `cli.json`) alongside the OpenCode 1.x forms, and the companion permission example covers both the V2 `permissions` array and the V1 `permission` map.

## 1.13.1

### Patch Changes

- b003082: User-initiated interrupts (Esc) no longer trigger automatic continuation: the guard marks the session interrupted on MessageAbortedError (session.error or the aborted assistant message) and resumes its no-silent-early-exit behavior only after genuine user input, mirroring the ralph user_stopped semantics.
- 75847e4: Settings-tamper scan no longer blocks collaboration commands (`gh`/`glab` issue|pr, `az repos pr`) or document content mentioning guarded paths; the redirect heuristic is shell-only.
- dd01be6: Verification timeout is configurable: set `verifyTimeoutMs` in the project config or `WORKFLOW_GUARD_VERIFY_TIMEOUT_MS` in the environment (env wins) to raise the 30-second default for suites that legitimately exceed it.

## 1.13.0

### Minor Changes

- a5bd462: Add OpenCode V2 support through the `@opencode/plugin` API. The package now ships both entrypoints from one default export: OpenCode 1.x keeps loading `server()`, and OpenCode 2.x loads `setup(ctx)`, which registers the same policies through V2 domains (`ctx.tool.hook`/`transform`, `ctx.session.hook`, `ctx.permission.hook`, `ctx.shell.hook`, and `ctx.event.subscribe`). The TUI companion gains a V2 CLI-plugin implementation (`ctx.keymap.layer`, `ctx.ui.slot`) alongside the V1 `tui()` export.

    V2 notes:
    - V2 has no todo endpoint, so the current todo list is reconstructed from the newest `todowrite` tool call in the session message history; enforcement semantics are unchanged.
    - Builtin tool description enrichment (todowrite/edit/subagent notes) is best-effort under V2: builtin tools are not visible to the plugin tool editor during setup, so the notes may not appear until a later registration phase.
    - V1's `command.executed` audit event has no V2 stream counterpart and is dropped (observability-only); permission journaling uses the V2 `permission.asked`/`permission.replied` events.

### Patch Changes

- f7464db: Allow tag publish flows: `git tag <name>` creation no longer counts as a protected-branch mutation, and tag push refspecs (`git push origin v1.2.0`, `git push origin refs/tags/v1.2.0`) are exempt from the protected-branch and merged-branch push rules. Tag deletions (`git tag -d`, `git push origin :refs/tags/v1.2.0`, `--delete`) remain blocked. Fixes #134.
- 6c8cac7: Tamper guard exempts plan files: writes under `.opencode/plans/` are allowed (plan markdown is not configuration).

## 1.12.1

### Patch Changes

- 1997922: Fix secondary review approval handoff and durable review persistence:
    - Adds durable review approval disk caching (`last-review.json`) so passing secondary reviews persist across session restarts and multi-agent handoffs.
    - Implements active repository resolution for `guard_status`, `guard_review_rubric`, and `record_review` so secondary reviewer subagents automatically inherit their parent session's active repository rather than failing against the host filesystem root.
    - Adds worktree/git-common-dir compatibility (`isSameGitRepo`) so reviews recorded in isolated worktrees satisfy the main repository gates.
    - Filters out negative/empty statements in `extractReviewFollowups` (e.g. `P2: None`, `P3: 0`, `P2: N/A`, `P2: No issues`) to prevent recording bogus open technical debt items.
    - Fixes synthetic session continuation `messageID` prefix in `continuation.ts` to `msg_wg_` to conform to OpenCode's message ID schema.

## 1.12.0

### Minor Changes

- 0d32dd3: Encourage open models, Gemini, and Claude to actively utilize Workflow Guard features:
    - Injects operational workflow tool guidance via `experimental.chat.system.transform` so models discover and actively use planning, review, memory, learning, and isolation tools.
    - Enriches `task` tool definitions via `tool.definition` with subagent isolation (`guard_worktree_create`) and secondary review guidance (`guard_review_rubric`).
    - Adds proactive action triggers to custom tools (`guard_next_tasks`, `guard_status`, `project_memory_*`, `learning_*`, `guard_review_*`, `guard_worktree_*`).
    - Emits actionable `recommendedActions` in `guard_status` directing models to the next required verification or review step.
    - Reinforces `guard_status` and `guard_review_rubric` guidance in synthetic session continuation prompts and circuit breaker block feedback.

### Patch Changes

- 5c09afb: Bound compaction continuity context with operational-state-first priority and project-memory retrieval guidance.

## 1.11.0

### Minor Changes

- 187892b: Enforce secondary review approval (`requireReview: true`) by default during PR creation (`gh pr create` and `az repos pr create`). Before a pull request can be created, a secondary review subagent must evaluate the changes with `guard_review_rubric` and record approval using `record_review`. Projects can opt out via `.opencode/workflow-guard.json` (`{ "requireReview": false }`) or environment variable `WORKFLOW_GUARD_REQUIRE_REVIEW=0`.

## 1.10.1

### Patch Changes

- dfb1e73: Prevent false-positive shell file mutation blocks when mutation keywords appear in arguments to read-only inspection commands (`grep`, `strings`, `git log`), and make circuit breaker failure tracking escalate across consecutive diverse failures in a session.

## 1.10.0

### Minor Changes

- 42d5aef: Improve multi-model workflow adherence by enriching mutating tool definitions (`edit`, `write`, `apply_patch`) with operational preconditions, grounding synthetic continuation prompts with remaining active tasks, and adding in-context circuit breaker steering on repeated blocked operations.

## 1.9.3

### Patch Changes

- 8008205: Fix releases failing after publish when the newly created Git tag already exists remotely.

## 1.9.2

### Patch Changes

- 7a1a80b: Fix the release workflow configuration for `changesets/action@v2`.
- e33f204: Fix the TUI project-options menu so selecting an option actually toggles and persists the setting, and enable the title-settle workaround by default while preserving `titleSettleWorkaround: false` as an explicit opt-out.

## 1.9.1

### Patch Changes

- 25fbea6: Include tests, documentation, and TypeScript configuration in the published npm artifact.

## 1.9.0

### Minor Changes

- dcac5fe: Add structured policy decisions, provenance-bound accountability evidence, machine-readable guard status/why tools, opt-in operation profiles, and disabled-by-default bounded Ralph continuation while preserving existing human-facing guard behavior.

## 1.8.7

### Patch Changes

- 94072ed: Keep the Workflow Guard TUI badge static when actions are blocked, relying on the existing toast for block details.

## 1.8.6

### Patch Changes

- 549e8b8: Harden review todo lifecycle tracking and add an opt-in bounded wait for OpenCode's native asynchronous session-title generation before automatic continuation, without changing title or model/provider parameters.

## 1.8.5

### Patch Changes

- d7d4f37: Allow project-memory coordination to tolerate longer bounded cross-process maintenance contention.
- 1873a57: Apply the project-memory database busy timeout before switching journal mode so concurrent first opens can wait for ordinary SQLite contention.
- 212baed: Avoid treating pager names in command arguments as interactive pager execution while preserving detection through shell wrappers.

## 1.8.4

### Patch Changes

- 066b715: Bound local project-memory storage with opportunistic retention cleanup and least-recently-used inactive-project eviction.
- 066b715: Tidy block feedback by removing duplicate desktop notifications, de-duplicating the TUI badge text, and restoring the normal shield badge after five seconds.

## 1.8.3

### Patch Changes

- 960a59f: Block PR descriptions with literal newline escapes that would render as text, direct callers to shell-safe multiline forms, and load SQLite through Bun when running inside OpenCode so durable guard state initializes correctly.

## 1.8.2

### Patch Changes

- e4fa9c7: Avoid blocking automatic compaction on sequential project-memory Git freshness checks and remove duplicate tool outcome audit entries.
- 2d352a2: Mark automatic unfinished-todo continuation prompts as synthetic so OpenCode can continue generating titles for new sessions.

## 1.8.1

### Patch Changes

- 3158e12: Clarify Workflow Guard's role as a deterministic policy and enforcement layer rather than an agent harness, and distinguish optional memory and learning context features from core guardrails.
- b8c3b06: Document the roadmap for configurable interactive and unattended plugin operation.

## 1.8.0

### Minor Changes

- 6ff6e86: Add an idempotent `opencode-workflow-guard setup` CLI that registers both the server plugin and TUI companion in their respective OpenCode global configuration files, using the package spec OpenCode expects for TUI entrypoint resolution.

### Patch Changes

- 6ff6e86: Document OpenCode's supported plugin install and upgrade command with explicit package versions so upgrades do not remain on a previously cached `@latest` release.
- 6ff6e86: Correlate explicit OpenCode tool outcomes in local audit telemetry and report three consecutive equivalent tool failures without persisting raw error text.

## 1.7.2

### Patch Changes

- e729258: Track latest npm releases for direct dependencies and OpenCode CI installs instead of capping updates with version ranges.

## 1.7.1

### Patch Changes

- f6278b0: Fix TUI setup to use OpenCode's package-root resolution, migrate legacy TUI specs, and update the active badge and stale-cache guidance.

## 1.7.0

### Minor Changes

- 9478f2a: Add an idempotent `opencode-workflow-guard setup` CLI that registers both the server plugin and TUI companion in their respective OpenCode global configuration files. PR preflight checks now honor an explicit shell workdir so changesets in isolated worktrees are detected correctly.

## 1.6.0

### Minor Changes

- cbfbb41: Block concurrent direct edits from separate sessions when they target the same canonical file.
- a4a6f2f: Add opt-in durable per-run recovery checkpoints with conservative same-session restoration.
- 1cb9cee: Persist P2/P3 review follow-ups locally across sessions and add privacy-safe, call-correlated tool timing telemetry.
- 8ed5bb4: Document administrator-managed OpenCode deployment and report observational managed-configuration status at plugin startup.
- e169510: Require a fresh same-session read before edit or write can replace an existing file.
- f72040c: Add configurable targeted post-edit validators for fast advisory feedback after matching files change.
- b6ca048: Add a TUI project-options command for toggling durable recovery checkpoints, project memory, and learner mode, correct TUI installation to use the `/tui` package entrypoint, and document OpenCode provider timeout ownership.

### Patch Changes

- d7df6fe: Refactor workflow guard internals into focused shared services without changing guard behavior or the public API.
- 52d3f6c: Raise the default subagent mutation budget to 100 and accept conventional release-information headings in PR descriptions without requiring the literal word `Changelog`.
- 4b6eac1: Extract shell utilities and project configuration storage into focused modules, and reuse the shared todo-owner traversal.
- 5fe6361: Correlate explicit OpenCode tool outcomes in local audit telemetry and report three consecutive equivalent tool failures without persisting raw error text.

## 1.5.1

### Patch Changes

- e0d04f7: Resume owning sessions that become idle with unfinished todos while preserving native question waits and subagent handoffs, and add `guard_next_tasks` to discover durable TODO, roadmap, and plan context.
- d9b4863: Accept multiline ANSI-C quoted PR descriptions when checking for required changelog sections.
- e0d04f7: Prefer OpenCode's project worktree when identifying the guarded repository so broad host workspace roots do not hide the current Git branch.

## 1.5.0

### Minor Changes

- 9da1ed5: Add durable local project memory with SQLite full-text retrieval, explicit human-readable repository promotion, provenance, supersession, and bounded freshness-aware compaction context.
- 9da1ed5: Add an opt-in Socratic learning prototype with adaptive checkpoints and a local evidence-based learner profile.

### Patch Changes

- 9da1ed5: Clarify todo replacement-list semantics and report all detected PR preflight failures in one actionable block.

## 1.4.1

### Patch Changes

- 717d986: Harden workspace boundary mutator scanning, review fingerprinting, and OpenCode 1.18.21 package entrypoints:

    - Expose native `./server` and `./tui` package entrypoints in `package.json`, removing the ambiguous `./ui` export that npm parsed as GitHub shorthand.
    - Add `dd of=` and `truncate` to recognized workspace file mutations under Policy 8.
    - Scan every destination in multi-redirection commands rather than only the first redirect match.
    - Preserve TTY hang protections for interactive monitors while permitting batch top commands (`top -b -n 1`).
    - Bind secondary review approvals to worktree SHA-256 diff fingerprints covering staged, unstaged, and untracked file content.
    - Clarify command-level guardrails vs OS kernel sandboxing in documentation.

- dc1b33c: Consolidate process-monitor detection into one token-scoped check, make the review
  fingerprint commit-independent (index blob hashes + worktree-vs-index diff + untracked contents), and
  evaluate the boundary fallback lazily only when specific detectors miss.

- Harden shell, Git, secret-file, interpreter, and destructive-command parsing against option and quoting evasions; make CI/release failures propagate instead of reporting false success.
- Keep deterministic OpenCode package/load E2E checks required while making external-provider model probes explicitly opt-in.

## 1.4.0

### Minor Changes

- d9e3d65: Harden shell command parsing with subshell/grouping and multi-wrapper unwrapping, block low-level disk wipes, reverse shell sockets, and recursive root/home permission clobbering, add lockfile synchronization and manifest drift pre-flight checks before PR creation, enforce subagent read-only role confinement (reviewer/planner/advisor), add subagent mutation budget protection, isolate subagent worktree boundaries in tool hooks, add multi-ecosystem compiler/test verification auto-detection, and introduce P0-P3 severity ranking and blocker gates for secondary review.

## 1.3.8

### Patch Changes

- 78571e3: Exclude `GITHUB_TOKEN` and `GH_TOKEN` from `SENSITIVE_ENV_RE` so GitHub CLI (`gh`) and Git subshells preserve authorization and do not prompt for login.

## 1.3.7

### Patch Changes

- b8f9d32: Fix TUI plugin failing to load when installed via npm: move `@opentui/solid` from devDependencies to dependencies so it is installed automatically alongside the package. OpenCode resolves the `./ui` entrypoint's imports from the config directory's `node_modules`, not its own runtime, so the package must declare the dependency itself.

## 1.3.6

### Patch Changes

- 63338ad: Stop stripping GITHUB_TOKEN/GH_TOKEN from shell env to prevent gh CLI login prompts

## 1.3.5

### Patch Changes

- 3584fc9: Add exports map to package.json for seamless plugin + TUI loading

## 1.3.4

### Patch Changes

- 2e0f0be: Streamline README with punchy 4-pillar summary, documentation index table, and clean repository tree.

## 1.3.3

### Patch Changes

- 6e7373f: Fix release workflow git tag push & GitHub Releases generation, and exempt automated changeset release PRs from changelog gate.
- 7c4cfe6: Security hardening and parser fixes:
    - Catch global option flags before subcommands in `SETTINGS_TAMPER_PATTERNS` (`opencode --dir . auth ...`)
    - Target-specific destination extraction in `outsideWritePathInPayload` avoiding false positives on data payloads containing path strings
    - Strip comments and trailing commas in `loadProjectConfig` so `.jsonc` configuration files parse reliably

## 1.3.2

### Patch Changes

- 7c5df68: Harden workspace boundary and secret-read policies against shell evasion patterns:
    - Expand `~`, `~user`, `$HOME`, and fail closed on indeterminate `$VARIABLE` references in boundary targets
    - Support `&>`, `&>>`, `>&`, `>>&`, and attached redirects in shell mutation parsing while filtering fd duplication (`2>&1`, `>&2`)
    - Generic `tee` flag skipping (`-a`, `--append`, `-ai`, `--`) and multi-target boundary validation
    - Enforce external-repository confinement on `GIT_DIR=` and `GIT_WORK_TREE=` environment assignments
    - Scan inline interpreter payloads (`python -c`, `node -e`, `bash -c`, `sh -c`, `zsh -c`) for secret-file reads and out-of-workspace writes
- 591959b: Security hardening and operational optimizations:
    - Sanitize desktop notifications against AppleScript command injection on macOS
    - Redact multiline secret value continuations completely in `.env` schema masking
    - Bounded tail buffering in `getRecentAuditEntries` to prevent memory spikes on long-lived logs
    - Sanitize base reference inputs in `guard_review_rubric`

## 1.3.1

### Patch Changes

- 52e33f0: **GitHub Releases now created on publish.** The Release workflow passes `createGithubReleases: true` to `@changesets/action`, so each merged version PR publishes to npm, pushes the git tag, and opens the matching GitHub Release automatically. Previously npm publishes succeeded (1.2.1, 1.3.0) but tags/Releases were only created locally on the CI runner and never pushed, leaving the GitHub Releases page stale at v1.1.5. Those two versions still need a one-time manual `gh release create` backfill.

## 1.3.0

### Minor Changes

- 56a26be: **Completion claims vs evidence (Policy 24, observability).** A new `experimental.text.complete` hook compares the assistant's final wrap-up text against recorded verification evidence. When the response asserts completion or passing tests but the session's verification is failing, stale (mutations after the verify run), or missing entirely, the mismatch is journaled to the audit trail and logged at warn level. This is observability, not gating — responses are never blocked — but confident wrap-ups can no longer silently contradict the evidence trail.

    **Honest tool descriptions.** A new `tool.definition` hook enriches the `todowrite` tool description with the finalization-gate note (fresh verification evidence required after the last mutation), so the model is not surprised by blocks at completion time. Other tools are untouched and the enrichment is idempotent.

### Patch Changes

- 8fd23c0: **Policy 8 boundary fix.** Removed the `WORKFLOW_GUARD_ALLOW_LIVE` bypass from the external `git -C <repo>` workspace-boundary check. The docs and `guardShellMutation` have always stated the boundary has no allow-live override; the orchestrator's external-git branch was the one inconsistent path, now aligned. Added a regression test asserting external git writes stay blocked under allow-live.

    **Review rubric is now a real flow.** `buildReviewRubric` is no longer a dead export: a new `guard_review_rubric` tool emits the rubric with the current branch diff for the orchestrator to hand to a reviewer subagent, and `record_review` rejects summaries that don't reference the review axes.

    **Docs drift cleanup.** `docs/testing.md` no longer references the removed single-focus rule; `docs/policies.md` names the full hook surface; the stale `## Unreleased` block in CHANGELOG.md (content that shipped in 1.2.0) is removed.

## 1.2.1

### Patch Changes

- 1e49142: **Publish pipeline fix.** Restored the `repository` field in `package.json` (accidentally dropped during a merge-conflict resolution), which npm OIDC trusted publishing requires for sigstore provenance verification. Also added a release-CI step that validates publish-critical package metadata (`repository.url`, `main`, `files`) and runs `npm pack --dry-run` before changesets contacts the registry, so this class of failure fails fast in CI instead of at publish time.

## 1.2.0

### Minor Changes

- **Modular codebase architecture.** Split the ~3.3k-line `src/workflow-guard.ts` monolith into per-policy modules under `src/policies/` and engine services under `src/lib/` (state, utils, audit, verify, review, worktree, types), with `src/workflow-guard.ts` as the orchestrator re-exporting the full public helper surface.

    **Permission prompt journaling (Policy 14).** Permission requests are now captured via the typed `permission.ask` plugin hook and replies preserve the actual outcome (including rejections) in the audit trail, instead of labeling every permission event as allowed.

    **Runtime instance isolation.** Per-invocation workspace root, SDK client, and project config now flow through `runWithRuntimeState` (AsyncLocalStorage), so co-hosted plugin instances cannot read each other's runtime context.

    **Dynamic session-scoped TUI badge (Policy 16).** The TUI companion now shows the last block reason (`Active` vs `Blocked: <reason>`) scoped to the triggering session, sourced only from guard-originated toasts.

    **Testing & docs.** `test/test-e2e.mts` now packs and installs the npm tarball to verify the modular entrypoint resolves, in addition to the live local-copy plugin-load checks. `AGENTS.md`, README, and policy/testing/installation docs were synchronized with the new layout and hook contracts.

## 1.1.5

### Patch Changes

- d65e5eb: Use `changeset publish` in release workflow to ensure git tags and GitHub Releases are created automatically upon publish.

## 1.1.4

### Patch Changes

- bdb0796: Upgrade Release workflow to Node.js 24 (npm >= 11.5.1) required for npm OIDC Trusted Publishing.

## 1.1.3

### Patch Changes

- 1c515ae: Align repository.url format with npm git+https convention for Trusted Publishing OIDC claim validation.

## 1.1.2

### Patch Changes

- 2644db7: Switch npm release workflow from legacy token to OIDC Trusted Publishing.

## 1.1.1

### Patch Changes

- dfa60a2: Fix npm packaging so the package is installable and resolvable as an OpenCode plugin:
    - Add `main` entry point (`src/workflow-guard.ts`) so the plugin resolves when listed in `opencode.json`'s `plugin` array
    - Move `@opencode-ai/plugin` from devDependencies to runtime dependencies (`^1.18.21`) so Bun installs it alongside the plugin at startup
    - Add `publishConfig.access: public` and a `prepublishOnly` typecheck guard
    - Document npm as the recommended installation method in docs/installation.md

## 1.1.0

### Minor Changes

- b51ace8: Ecosystem-inspired DX and safety enhancements across verification, secret inspection, and multi-agent coordination:
    - **Safe .env Schema Masking (Policy 17):** Reading `.env*` files returns a sanitized variable schema mask (`KEY=********`) allowing agents to discover required environment variable names without exposing live secret values.
    - **Verification Output Snipping (Policy 10):** Truncates verbose passing/failing verification stdout/stderr (`snipVerifyOutput`) prioritizing error keywords and stack traces to minimize context bloat.
    - **Git State & Snapshot Binding (Policy 10):** Verification results now capture git commit hash (`git rev-parse HEAD`) and working tree status (`git status --porcelain`) to invalidate stale verification on external changes.
    - **Durable Verification Disk Cache (Policy 10/14):** Passing verification results are cached to disk (`~/.local/state/opencode/workflow-guard/last-verify.json`) across session restarts and multi-agent handoffs.
    - **Subagent Attribution & Breadcrumb Tagging (Policy 1/14/15):** Compaction hooks and audit trail entries now preserve subagent role identity and parent hierarchy links.
    - **Mutation Accounting (Policy 10):** Added `getMutationCount()` tracking for audit and lifecycle verification.
- b338d86: Enrich Policy 15 compaction hook with full operational guard state:
    - Injects active tasks with status badges and subagent/parent session attribution
    - Injects active Git branch name and protected branch status
    - Injects test verification evidence (status, verify command, and commit hash)
    - Injects secondary review verdict (reviewer name and approval status)
    - Injects session mutation count
    - Ensures complete context continuity across OpenCode session compactions
- 68d8a14: Harden guard boundaries and evidence integrity:
    - `mv` source validation: moving files from outside the workspace, or moving protected settings/plugin files to innocuous names, is now blocked (mv mutates its sources)
    - The workspace boundary (Policy 8) has no override: `WORKFLOW_GUARD_ALLOW_LIVE=1` no longer weakens shell or external-repository git confinement
    - The exact `.opencode` directory itself is protected, not only paths nested inside it
    - Durable verification evidence is workspace-bound: a cached passing run from one project can no longer satisfy finalization in another (critical for non-git workspaces)
    - Policy 21 documentation gate accepts only README.md and `docs/` changes; changeset fragments and other markdown no longer satisfy it
    - Audit-trail and command-event tests now assert real behavior instead of unconditional `true`
- e36b48d: Integrate Changesets (@changesets/cli) for fragment-based changelog and version management:
    - Policy 3 now accepts `.changeset/*.md` diffs in addition to `CHANGELOG.md` and PR body `Changelog:` sections
    - CI changelog check accepts `.changeset/*.md` fragment files to prevent merge conflicts between parallel PRs
    - Added `package.json` scripts: `changeset` and `version-packages`
- 1f8b87f: Add native in-process Git worktree lifecycle tools:
    - `guard_worktree_create(branch, baseBranch?)`: creates an isolated git worktree under `~/.local/share/opencode/worktrees/<repo-name>/` (override with `WORKFLOW_GUARD_WORKTREE_DIR`), validates branch names via `git check-ref-format`, rejects built-in and config-defined protected branches, and symlinks the parent `node_modules` for zero-reinstall tooling
    - `guard_worktree_cleanup(worktreePath)`: commits a final auto-snapshot (excluding the plugin-created `node_modules` symlink) before removing the worktree; aborts with the worktree intact when the snapshot cannot be established
    - Cleanup is ownership-validated: only registered worktrees of the current repository under the configured storage directory are removed — arbitrary directories, other repos' worktrees, and the primary working tree are refused, and there is no raw-deletion fallback
    - Both tools enforce the todo gate and invalidate stale verification/review evidence on mutation
    - Spawned git commands run with a sanitized environment (git context variables such as `GIT_INDEX_FILE` are stripped), so the tools work reliably even when invoked from inside git hook contexts
    - Branches configured via `protectedBranches` in `.opencode/workflow-guard.json` now receive destination-side push protection, matching the built-in main/master rules (`git push origin feature/x:release/prod` is blocked)
    - Enables fully isolated concurrent subagent execution with no external dependencies or terminal spawning
- 150f40c: Implement Policy 22 (Non-Interactive Shell & TTY Hang Guard) and Native Desktop Notifications:
    - **Policy 22:** Deterministically blocks interactive text editors (`nano`, `vim`), pagers (`less`), process monitors (`top`), `sudo`, and package manager invocations lacking non-interactive flags (`npm init` / `apt-get` without `-y`) to prevent subshell freezes.
    - **Native OS Desktop Notifications:** Non-blocking notification dispatch (`notify-send` / `osascript`) on blocked actions and verification completions.
    - **CI & Package Audit:** Updated dependency tree and validated `npm audit` passing at high security threshold.
- 150f40c: Implement Policy 23 (Package Supply-Chain & Dependency Hygiene Guard):
    - Blocks destructive `npm audit fix --force` downgrades
    - Blocks global package installations (`npm i -g`, `pnpm add -g`) in agent sessions
    - Blocks direct CLI package publishing (`npm publish`, `pnpm publish`)
    - Blocks unpinned `pip --force-reinstall` commands
- a08c64f: Refactor repository folder layout and streamline documentation:
    - Shift production TypeScript plugin files into `src/` (`src/workflow-guard.ts`, `src/workflow-guard-ui.ts`)
    - Shift unit and runtime tests into `test/` (`test/test.mts`, `test/test-e2e.mts`)
    - Update `package.json` entry files and test script paths
    - Update `tsconfig.json` include patterns
    - Significantly streamline and shorten `README.md`, directing detailed policy references to standalone docs
    - Update repository documentation tree

### Patch Changes

- 8395c78: Add ACKNOWLEDGEMENTS.md to credit community projects and ecosystem inspirations.
- 1c89b23: Automate Changesets versioning and npm releases via @changesets/action in release.yml.

All notable changes to `opencode-workflow-guard` will be documented in this file.

## [1.2.0] - 2026-08-22

### Security & Invariant Hardening

- **Secret-File READ Block (Policy 17).** Blocks reading `.env*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `*kubeconfig*`, `*credentials*.json`, and `service-account*.json` via the `read` tool or shell inspection commands (`cat`, `less`, `grep`, `awk`, `head`, `tail`, `base64`). Non-secret fixtures (`.env.example`, `.env.sample`, `.env.template`) remain readable.
- **Interpreter Inline Evasion Scanner (Policy 18).** Decodes and scans inline interpreter payloads (`python -c`, `node -e`, `perl -e`, `ruby -e`, `osascript -e`, `powershell -enc`, `echo <base64> | base64 -d | sh`) to prevent smuggling destructive commands or settings tampering.
- **Conflict-Free Pre-Flight Guard (Policy 19).** Uses `git merge-tree` to verify the branch has zero merge conflicts with the base branch (`origin/main`) before PR creation or final task handoff.
- **Merged Branch & Base Freshness Guard (Policy 20).** Blocks pushing to branches already merged or associated with closed PRs (GitHub & Azure DevOps), and blocks creating fresh branches when the local base is behind remote.
- **Privilege-Isolated Verification Execution (Policy 10).** Verification runs with scrubbed credentials (`getCleanEnv()`), output caps, safety checks against destructive commands, and a 30s timeout to prevent process hangs or credential exfiltration.
- **Multi-Segment Shell Mutation Scanning (Policy 8).** Fixed compound command parsing in `guardShellMutation()` to inspect all segments rather than returning early on the first match.
- **Symlink-Aware Workspace Boundary Enforcement (Policy 8).** Uses `realpathSync` to ensure target paths and existing ancestor directories cannot traverse outside the workspace root via symlinks.
- **External Git Repository Protection (Policy 7/8).** Confines mutating Git operations (`git -C /other-repo commit`) to repositories within the workspace boundary unless `WORKFLOW_GUARD_ALLOW_LIVE=1` is set.

### Developer Experience & Multi-Agent Accountability

- **Azure DevOps & GitHub PR Parity (Policy 3).** Full PR changelog support for `az repos pr create` alongside `gh pr create`.
- **Secondary Review Spoke & Rubric.** Added `buildReviewRubric` and `recordReviewResult` integrating `code-review-and-quality` and `doubt-driven-development` skills to verify real behavioral tests and zero shortcut stubs.
- **Worktree & Devcontainer Root Resolution.** Initializes workspace root from `ctx.worktree || ctx.directory || process.cwd()`.
- **Project Configuration (`.opencode/workflow-guard.json`).** Supports repository overrides for custom protected branches, custom verify commands, and review enforcement.
- **Custom Inspection Tools.** Registers `guard_status`, `guard_audit`, `guard_why`, and `record_review` in OpenCode sessions.
- **Toast Notifications on Block (Policy 16).** Emits real-time warning toasts via `tui.showToast` on blocked actions.
- **Flexible Task Execution (Policy 1).** Relaxed strict top-down sequential completion blockers while maintaining single-task `in_progress` focus and silent deletion prevention.
- **Evidence-Based Verification Freshness (Policy 10).** Associates mutation timestamps with verification runs, ensuring test evidence is fresh before allowing finalization.
- **Documentation Synchronization Guard (Policy 21).** Verifies relevant documentation (`README.md` or `docs/`) is reviewed and updated when changes alter features or policies before PR creation.
- **Comprehensive Adversarial Test Suite.** 235 passing unit and adversarial tests covering all policies and evasion vectors.

### Fixed

- **README policy table now starts at Policy 1.** The "Summary of Enforced Policies" table omitted Policy 1 (Task Gate & Lifecycle) and began at 2; the row is restored. `docs/policies.md` also regains its missing Policy 9 (Script-Laundering Guard) section.

### Changed

- **Targeted `rm -rf` guard (Policy 4).** Recursive/forced deletion is now blocked only when it targets system/home/wildcard paths (`/`, `~`, `*`); workspace-local cleanup (`rm -rf node_modules`, `rm -rf dist/`, `rm -r build/`) is allowed, removing a routine false positive.
- **Verification runs at finalization, not per-edit (Policy 10).** The verify command (`WORKFLOW_GUARD_VERIFY` / auto-detected `npm test`) no longer spawns in the background after every edit - it runs once, on demand, when the agent attempts to mark every todo completed. This eliminates test churn on intermediate broken states and the CPU cost of per-edit runs.
- **Shell env scrub announces itself (Policy 12).** When the `shell.env` hook empties sensitive variables, a warning is logged naming the scrubbed keys so auth failures are diagnosable instead of silent.
- **Script-laundering scan skips comment lines (Policy 9).** Payloads are scanned line-by-line; lines starting with `#`, `//`, `/*`, or `*` are ignored, reducing false positives on documented cleanup commands while keeping executable lines covered.

### Changed

- **Dependency & CI updates:**
    - Upgraded GitHub Actions `actions/checkout` and `actions/setup-node` to v7 across CI and Release workflows.
    - Upgraded `typescript` to `^7.0.2` and `@types/node` to `^26.2.0`.
    - Configured Dependabot groups for npm and GitHub Actions dependencies to bundle automated updates.
    - Exempted `dependabot[bot]` from the PR CHANGELOG gate in CI.

### Added (DX improvements)

- **Post-edit verification gate (Policy 10).** After every successful `edit`/`write`/`apply_patch`, the guard runs `WORKFLOW_GUARD_VERIFY` (or auto-detects `npm test` from `package.json`) in the background. Marking every todo completed is blocked while the latest verify run is failing - the agent can no longer claim "done" over a red build.
- **Secret-content scan (Policy 11).** File payloads are blocked at write/edit when they carry AWS keys, private key headers, GitHub tokens (`ghp_`, `github_pat_`, …), LLM/API keys, Google/Slack tokens, or env-style assignments (`AWS_SECRET_ACCESS_KEY=…`).
- **Shell environment scrub (Policy 12).** `shell.env` empties sensitive vars (`AWS_*`, `KUBE*`, `OPENAI*`, `ANTHROPIC*`, `GH_/GITHUB_*`, `GOOGLE_/GCP_`, `AZURE_`, `SLACK_`, `NPM_`, `DOCKER_`, `KUBECONFIG`, plus fixed names like `GITHUB_TOKEN`, `OPENAI_API_KEY`, `NPM_TOKEN`) so the agent cannot carry live credentials into shell sessions by default.
- **Command-channel audit (Policy 13).** `command.executed` events are journaled to the durable audit trail alongside tool decisions.
- **Audit trail (Policy 14).** Every block/allow decision is appended as JSON to `~/.local/state/opencode/workflow-guard/workflow-guard.jsonl` (XDG_STATE_HOME respected), giving developers a durable, machine-readable record of guard activity for review.

### Security (Fixed Holes)

- **CI pipeline** (`.github/workflows/ci.yml`): typecheck → unit-test matrix (Node 20/22/24) → live plugin-load e2e → `npm audit` → CHANGELOG-updated PR gate. `e2e` skips cleanly when no `opencode` binary is installed.
- **Release workflow** (`.github/workflows/release.yml`): `v*` tag → re-verify → tag/version consistency check → `npm publish --provenance` → GitHub release with generated notes.
- **Dependabot** (`.github/dependabot.yml`): weekly npm + GitHub Actions updates.
- **README** CI/CD section documenting triggers and required branch protection checks.

### Security (Fixed Holes)

- **Removed `# allow-live` in-command override.** The marker let the agent grant itself live-system access, and the block message advertised how. The `WORKFLOW_GUARD_ALLOW_LIVE=1` environment variable (set by the user before launch) is now the only override.
- **Tamper guard closes edit-tool hole.** `edit`/`write`/`apply_patch` were unchecked on path tamper - a project-level `opencode.json`/`.opencode/` was directly editable. `isProtectedPath()` is now enforced on all edit-tool targets (not just shell).
- **Guard no longer defeats itself.** Tamper patterns now cover the guard's own plugin and TUI files (`~/.config/opencode/plugins/*`, `~/.config/opencode/ui/*`) with any extension, closing the `sed -i … workflow-guard.ts` hole.
- **Shell file mutations now gated.** The edit-tool gates (todo activity, branch, boundary) were bypassed by shell redirect (`>`), `tee`, `sed -i`, `cp`/`mv`, and `git apply`/`git am`. `guardShellMutation()` applies the same gates to those idioms.
- **Script-laundering guard.** `write`/`apply_patch` payloads are scanned for destructive patterns so `write deploy.sh` → `bash deploy.sh` no longer smuggles blocked commands.
- **Git global-flag evasion.** `-C`, `--git-dir`, `--work-tree`, `-c`, `--config-env` are parsed before matching, closing `git -C /repo commit` and `git -C /repo push origin main`.
- **Push refspecs blocked.** `git push origin HEAD:main`, `feature:main`, `:main` (delete) and `+main` (forced) are gated; previously only bare `main` matched.
- **History-changing commands extended.** `update-ref`, `filter-branch`, and `branch -D` are now in the branch guard.
- **MCP guard tokenization.** Server names are split on all non-alphanumerics, closing `mcp__azure-devops__*` and `mcp__gh__*` evasions; legacy flat names (`azure_devops_*`) still match.
- **Tamper evasion normalized.** Quote-concatenation (`open''code.json`), escapes (`open\c\ode`), and filename globs (`opencode.jso?`) are stripped before matching.
- **Destructive list expanded.** Now blocks `rm -rf`, `git clean -fdx`, `docker rm/prune`, `docker volume rm`, `gh repo delete|close`, and `prisma migrate reset`.
- **Read-only false positive fixed.** `cat opencode.json` (and `grep`/`less`/`head`/`tail`) now pass; only write verbs/redirects to protected paths trigger the tamper guard.
- **Adversarial regression suite.** Adds test coverage for every fixed evasion above (147 tests total).

### Changed

- Updated `docs/policies.md` with the new override model, policy numbering, and a "Known Limits" section clarifying pattern-matching is a deterrent, not a sandbox.

## [1.1.1] - 2026-08-21

### Fixed

- TUI badge now renders via `@opentui/solid` slot elements so `[Workflow Guard: Active]` actually appears in OpenCode 1.18+.
- Documented that the UI companion must live under `ui/` + `tui.json`, not `plugins/` (server loader rejects TUI-only modules).

### Changed

- Badge registers both `home_prompt_right` and `session_prompt_right`.

## [1.1.0] - 2026-08-21

### Added

- Persistent TUI status indicator slot on the bottom-left toolbar (`app_bottom`).
- Workspace boundary guard enforcing that edits and patch targets stay within the workspace root.
- Native OpenCode todo lifecycle validation with focus enforcement (single `in_progress` item, sequential progression, no silent deletion).
- Session compaction hook preserving active task lists across context compaction.

### Changed

- Removed intrusive session startup toast notifications in favor of the permanent bottom toolbar indicator.
- Routed plugin block warnings to the OpenCode app logger to avoid TUI screen pollution.
- Updated plugin export structure to V1 PluginModule format supporting both server hooks and TUI plugins.
