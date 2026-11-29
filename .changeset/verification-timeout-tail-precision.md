---
"opencode-workflow-guard": patch
---

Render a verification timeout honestly in its output tail as well as its block reason.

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

