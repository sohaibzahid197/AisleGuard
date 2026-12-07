# Official rules: QNX Global Hackathon (read 7 Dec 2026)

Sources: https://qnx.devpost.com/rules (read in full on 7 Dec 2026), the Overview/Requirements tab, and Devpost Discussions (thread notes in `<QNX_HACKATHON_DIR>/research/04_topic_research.md`).
If anything in our plans conflicts with this file, the official rules win.

## Dates
| Item | Date |
|---|---|
| Submission period | 2 Nov 2026 11:00 ET to **15 Dec 2026 14:00 ET** (16 Dec 00:00 PKT) |
| Our internal target | **14 Dec 2026**, with 24 h of buffer |
| Judging and community voting | 15 to 29 Jan 2027 |
| Winners | around 4 Feb 2027 |

## Eligibility
- Individuals aged 18 or over, plus teams and organisations. Pakistan is not on the excluded list (Brazil, Russia, Crimea, Cuba, Iran, North Korea and other OFAC-sanctioned places are excluded).
- The project must be new (created 2 Nov to 15 Dec) or significantly updated in that time. AisleGuard is new, and the repo is created in this period.
- The project must not have had financial or preferential support from BlackBerry/QNX or Devpost. We have none; the free QNX Everywhere licence is the standard path that every entrant uses.
- Entrants may submit more than one project, but each must be substantially different.

## What to build
- A working project that runs on or targets QNX 8.0. QEMU is explicitly allowed as a target.
- Pick **one** category. Ours is **Robotics & Medical**: "real-time applications where timing, safety, or reliability is critical."
- It must install and run consistently, and work as the video and text describe.

## Required submission materials
1. A public repository on GitHub, GitLab or Bitbucket, with all source, assets and instructions, and an open-source licence file that shows in the repo's About section.
2. The repo must show that the project **genuinely builds for or runs on QNX 8.0**, not just name QNX in the README.
3. Build and run instructions naming the **QNX version, the target (hardware or QEMU) and the toolchain**.
4. An English text description of features and functionality. It should **point reviewers to the files, functions, output or demo that prove QNX use**.
5. A video **under 3 minutes**, public on YouTube, showing the project running on its target. It must have **no third-party trademarks and no copyrighted music** unless we have permission.
6. Optional: a codelab/tutorial URL for the Best Codelab bonus. It must be authored during the period and teach a task on or for QNX 8.0. It does not have to relate to the project. A PR to github.com/qnx/codelabs counts, per Discussions.

## Judging
- **Stage 1, pass/fail:** does it fit the theme and reasonably use the required SDK (QNX 8.0)?
- **Stage 2:** four equally weighted criteria:
  1. **Technological Implementation:** real engineering, non-trivial, genuinely builds for or runs on QNX.
  2. **Design:** a complete, coherent product experience, not just a proof of concept.
  3. **Potential Impact:** a credible, specific case in a market QNX serves, and why a real-time foundation like QNX is the right choice.
  4. **Innovation & AI Creativity:** a creative, non-obvious use of QNX and genuine understanding of the problem space.
- Ties are broken by the criteria in that order, so **Technological Implementation breaks ties**.
- Judging "may utilize ... automated AI-driven analysis". The README and description must be clear and easy to scan by machine, with explicit file and function references.
- Judges are not required to run the project and may judge only from the text, images and video. **The video and README carry most of the weight.**

## Prizes we target
| Prize | Amount | Fit |
|---|---|---|
| Grand Prize | $10,000 + podcast + CEO chat | stretch |
| Best of Robotics & Medical | $4,000 | primary |
| Robotics & Medical runner-up | $2,000 | primary |
| Honourable mention (×3) | $1,000 | fallback |
| Bonus: Best use of QNX-specific technologies | $3,500 | strong fit: "native message passing, resource managers, microkernel architecture, startup and boot customization, real-time services, and security policies" |
| Bonus: Best Codelab/Tutorial | $3,500 | only after the product is done |
| Community Choice | swag and blog | depends on votes |

One project can win at most one overall prize, one bonus prize and one community prize.

## Licence and clarification constraints
- **QNX Everywhere licence §4.6(i)**, with QNX staff clarification in Discussions thread 45882: **do not publish performance or functional evaluations of QNX itself and do not compare QNX with Linux.**
  - Allowed: numbers about **our own** software (own test pass/fail counts, own deadline-miss counts, own fault-injection results) and showing a QNX feature doing its job, with no timing claims about QNX.
  - AisleGuard therefore publishes **functional outcomes only** (state transitions, pass/fail). No latency or jitter charts, and no "QNX is faster than X".
- The QNX SDK, licence files and the `~/.qnx` licence data must never go into the public repo.
- Third-party code must be used under its licence. The project must build on it, not just repackage it.
- Submissions stay our IP. The sponsor gets a non-exclusive licence for judging and promotion.

## Common failure modes named by organisers
- Naming QNX without showing it running (fails Stage 1).
- A private repo, or no licence visible in the About section.
