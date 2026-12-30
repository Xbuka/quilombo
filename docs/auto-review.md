# Auto review

`auto-review.yml` reviews every pull request of this repository against `lago/REVIEW.md`, with
`agy` on the owner's Mac runner (label `agy-judge`, `LAG-ADR-014`). The reviewer code is
`tempo-review-pr` in `tempo`.

- The comment is replaced on each run. Only a clean approval carries the rubric header.
- It is **advisory**: not a required check, and the artifact gate does not trust the
  reviewer app yet (`LAG-T-012-03`).
- What the model cannot see (binary files, unknown lockfile sources) is never approved.
- A run that stays queued means the runner is offline; the status stays `pending`.
