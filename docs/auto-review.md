# Auto review

`auto-review.yml` reviews every pull request of this repository against `lago/REVIEW.md`, with
`agy` on the owner's Mac runner (label `agy-judge`, `LAG-ADR-014`). The reviewer code is
`tempo-review-pr` in `tempo`.

- The comment is replaced on each run. Only a clean approval carries the rubric header.
- The `auto-review` status is not a required check. The `pr-artifacts` gate reads the
  review itself: it trusts `boiuna-reviewer[bot]` and reads its verdict for HEAD: `approve` passes,
  `needs the owner` also needs the owner's approval, `changes requested` fails. One
  reviewer's approval never lifts another's objection to the same commit.
- A person with write access, other than the PR author, can post the same review by hand
  when the reviewer is down: `### Review: rubric v1`, ``Reviewed SHA `<sha>` `` and the
  verdict line.
- What the model cannot see (binary files, unknown lockfile sources) is never approved.
- A run that stays queued means the runner is offline; the status stays `pending`.

## pr-artifacts gate
Every PR needs `Contract`, `Proof`, `Review` and `Decisions`. A `needs-owner` PR also needs
the owner's GitHub approval of HEAD; the owner cannot approve their own PR, so those are
merged by the owner with the ruleset bypass. `pause: true` in the lago intent keeps update
PRs red.
