# Game audit

Audit of tasks physics-01, physics-02, physics-03, tracks-01, render-01, render-02 and game-01
against their task files and the domain documents in docs/spec. Report only. The code and the
task files stand unchanged. `/design` and `/execute` make the fixes.

## Scope

- Files: `src/inputs.ts`, `src/physics.ts`, `src/tracks.ts`, `src/render.ts`, `src/shell.ts`,
  `index.html`, `Makefile`, `package.json`, `tsconfig.json`, `scripts/physics-check.mjs`,
  `scripts/tracks-check.mjs`, `scripts/render-check.mjs`, `scripts/game-check.mjs`,
  `scripts/shot.mjs`.
- Surface: the four layers of architecture.yaml and the game rules of game.yaml. The physical
  inputs table, the endless track generator, the line-art renderer and the browser shell.
- Documents: architecture.yaml, physics.yaml, tracks.yaml, render.yaml, game.yaml,
  documentation.yaml, and the three rationale documents.
- Evidence: `make test` (27 + 20 + 14 + 4 headless checks, 0 failures), `make lint` (0 findings,
  exit 0), `npm run build` (clean), browser screenshots at rest, on gas, in the air, after a click
  ride and of a live head crash showing Crashed mid-fall with the restart, and headless probes for
  determinism, a 120 s random-control fuzz, rest over 60 s, axle play and the brake stop at each
  gravity level.
- Outside the surface: `scripts/swarm-agent.mjs` and `scripts/gravity-defied-levels.mjs` are bench
  infrastructure, not the game. The levels script pins its upstream commit and checks a sha256
  before decoding; the agent script only drives pi turns.

## Rule compliance

### architecture.yaml

| Rule | Kept | Code |
| --- | --- | --- |
| "Physics and tracks do not read the clock or the DOM. Tracks takes its random numbers from its seed only." | Yes. No clock or DOM symbol in either file; Rand takes the seed. | src/tracks.ts:118-131 |
| "The same control sequence gives the same ride on one browser." | Yes. A probe replayed one 60 s random sequence twice: final states equal to the last bit. | src/physics.ts:177 |
| "Render does not change the ride." | Yes. draw reads the ride and world, and writes only its own camera and rider state. | src/render.ts:246-267 |
| "Only the shell owns the loop. No other layer calls the animation frame or a timer." | Yes. The two requestAnimationFrame calls sit in the shell. | src/shell.ts:193,222 |
| "No step of the work depends on a person who plays the game." | Yes. Each task confirms in headless checks and screenshots. | scripts/*.mjs |
| "Do not add a runtime dependency." | Yes. package.json has devDependencies only. | package.json:11-19 |
| Source layout: one file per layer, physical inputs in their own file. | Yes. | src/inputs.ts |
| Loop, frame drop, interpolation. | Yes. Accumulator, 16-step cap with drop, from/to poses with the fraction. | src/shell.ts:192-215 |
| Ride: world, distance, best, message. | Yes. | src/render.ts:8-13 |

### physics.yaml

| Rule | Kept | Code |
| --- | --- | --- |
| "Do not move the frame shape. Only the two wheels move relative to the frame." | Yes. One rigid frame; wheels move on the strut and axle springs. | src/physics.ts:203-215 |
| "Do not change a sourced input to fix the feel." | Yes. Every sourced value matches the document. | src/inputs.ts:11-18,82-119 |
| "Do not add a hidden force toward an upright frame, a target speed or a target angle. The top spin and the lean spin limit only stop the push." | Yes. Lean and top-spin terms scale the push to zero; nothing drives a target. | src/physics.ts:247,264-268 |
| "Only the rider head point ends a ride by contact." | Yes. crashCause is set at HEAD_POINT only. | src/physics.ts:444,503 |
| "A body never ends a step inside the solid side of the track." | Yes. Projection after positions; a 120 s fuzz found no body inside at 3 mm. | src/physics.ts:472-524 |
| "Physics reads no game setting." | Yes. League and gravity arrive as inputs. | src/physics.ts:119-121 |
| Brake: "The brake torque is the grip force at the full bike weight on one wheel radius." | No at gravity ≠ 1G. See bug 1. | src/physics.ts:12-16 |
| Suspension: fork and swingarm axes. | Not built; the document records it as an issue, and the code matches the record. | src/physics.ts:203-215 |

### tracks.yaml

| Rule | Kept | Code |
| --- | --- | --- |
| "Do not draw, edit or store the points of a track. The generator gives them." | Yes. | src/tracks.ts:262-277 |
| "Do not build a feature from smooth curves, sine waves or many equal small segments." | Yes. Straight segments, uneven lengths; slope change at 99.4 per cent of vertices. | src/tracks.ts:179-260 |
| "The line keeps x strictly increasing." | Yes. A probe over 5 km on each setting: strictly increasing, whole millimetres. | src/tracks.ts:147-151 |
| Seed, growth, difficulty curves, feature table, range tops, sequence, rounding. | Yes, each against its document. Solo passability: 180 rides, no crash. | src/tracks.ts:32-115,279-322 |

### render.yaml

| Rule | Kept | Code |
| --- | --- | --- |
| "Draw the frame, the bike body and the rider in one transform, the frame pose." | Yes. | src/render.ts:495-500 |
| "Draw from the interpolated state only. Do not round positions to whole pixels." | Yes. World-unit camera; no pixel rounding of positions. | src/render.ts:131-141,255-257 |
| "The rider pose follows the same direction as the lean of the physics." | Yes. Lean plus one draws the forward pose; the shell sends zero after a crash. | src/render.ts:105-108, src/shell.ts:214 |
| "Do not draw an object that the physics does not have, except the rider figure and the start flag." | Yes, with a wording gap over the shadow. See note 15. | src/render.ts:363-371 |
| Canvas, scale, camera, band, flag, wheels, bike, rider, shadow, display parts. | Yes. Measured wheel radius 0.33 m at the fixed 10 m view. | src/render.ts:42,269-371,479-538 |

### game.yaml

| Rule | Kept | Code |
| --- | --- | --- |
| "A new ride keeps no state of the ride before, except the settings and the best distances." | Yes. World, generator, poses, crash timer, camera and rider reset. | src/shell.ts:148-166 |
| "Only the shell reads keys and clicks. Physics gets the controls, the league values and the gravity." | Yes. | src/shell.ts:47-71,151-156 |
| Keys, controls sum and cancel, settings and defaults, selector, change, ride, distance, best, crash restart, R, pause. | Yes, each verified in the browser and in game-check. | src/shell.ts:8-247 |
| "When the window loses focus, the shell releases each key." | Yes. | src/shell.ts:239 |

### documentation.yaml and the rationale documents

The doc-lint enforces the schema, the key order, the sentence limits, the banned words and the
citation keys over docs/spec and the tasks: 0 findings. The rules that need an eye hold: the system
documents name concepts, not code symbols (mulberry32 names a method, as the design asks);
the task text names layers and concepts, and the evidence paths follow the example document; each
acceptance entry is a checkable behaviour with a number where one applies; the physics acceptance
lines that do not fully hold are recorded as physics issues, as the closing rule asks. The steps
that confirm in headless runs state the project's own verification, not a general check like the
lint. The rationale invariants hold for the dynamics; one wording gap stands in note 19.

## Findings

Sorted by severity. Each line is `path:line: finding. fix.`

### Bugs

1. src/physics.ts:12: the brake torque uses BIKE.gravity, not the world gravity, so at 1.5G it is
   below the grip force at the full bike weight and the stop is brake-limited, not grip-limited as
   physics.yaml states. Measured mean deceleration from top speed: 0.96 of the grip limit at 0.5G,
   0.88 at 1G, 0.79 at 1.5G. fix: derive the brake torque in the world from this.gravity, or scale
   BRAKE_TORQUE by the gravity level at each application.
2. src/inputs.ts:33: the axle-bushing derivation comment is false. At 20000 N/m the full grip force
   of 708 N gives 35 mm of play, not "under 2 mm"; a probe measures 37.4 mm under gas and 35.9 mm
   under brake. The physics-01 acceptance requires each derived input to state its derivation. fix:
   raise axleRate to about 350000 N/m for the 2 mm claim, or restate the claim at the chosen rate,
   and re-run the rest and brake checks for stability.
3. src/shell.ts:47-53: an action key sets held even with Ctrl, Meta or Alt down; only R checks
   plainKey (src/shell.ts:55). Ctrl+ArrowUp drives the bike, and because preventDefault is skipped
   for modifier combinations, Alt+ArrowLeft and Alt+ArrowRight run the browser back and forward and
   can leave the page mid-ride. fix: ignore or release action keys while a modifier is down, the
   same guard as R.

### Architecture

4. src/shell.ts:16, src/tracks.ts:38, scripts/game-check.mjs:9: the gravity level list is written
   three times. The tracks range tops derive passability over the tracks copy; the selector offers
   the shell copy; nothing ties them, so a change in one silently breaks the tracks.yaml guarantee
   "each feature is passable alone with each league and gravity". fix: export one GRAVITY_LEVELS
   beside LEAGUES in the physical inputs file and import it in the shell, tracks and checks.

### Friction

5. src/render.ts:314-331 and src/shell.ts:9: the start flag stands at x 0 and the bike spawns at
   x 0, so the pole shows through the bike on every ride start (screenshot at rest). fix: spawn a
   few metres past the flag and keep the distance zero at the spawn, or move the flag to the track
   start point.
6. src/tracks.ts:301-322: when the last kind is the only kind the level allows, pick returns null
   and the generator emits only joining bumps. On Easy the first real feature after the run-in sits
   near 207 m. The tracks.yaml Sequence rule does not cover the one-kind case. fix: state the
   behaviour in tracks.yaml, or let rough return after a joining gap.
7. src/inputs.ts:18-41: several inputs state a choice, not a derivation: wheel masses (a parts
   list), frameCoMHeight 0.35, boundingHeight 1.2, damperZeta 0.25, bumpStopRate 6 times the spring,
   contactRestitution 0.1, rollingResistanceCoefficient 0.03. physics.yaml asks the agent to derive
   each unsourced input from the sizes and masses. fix: state a formula or a source for each, or
   record the free choices as decisions in physics.rationale.yaml.
8. src/shell.ts:17: settings.gravity is a plain number with a runtime fallback; the level set is a
   rule a type can hold, like LeagueName. fix: type it as the union of the exported levels once
   finding 4 lands.
9. src/tracks.ts:324-333 and src/physics.ts:56-60: soloTrack and the lift spawn option are
   check-only surface inside layer files. fix: acceptable, or move soloTrack into the tracks check
   and build the lift with WorldOptions.x and a track list there.

### Notes

10. scripts/game-check.mjs:38-52,56-70: two checks re-implement the concept instead of exercising
    the shell. grown() takes no league and no gravity, so the repeated equality inside the wiring
    loop proves nothing about it, and the best-distance key is written again in the check. The
    shell pass-through (src/shell.ts:151-156) and its bests map stand covered by screenshots only.
    fix: export the settings key from the shell or drive the wiring from the settings object, and
    let the check read it.
11. scripts/render-check.mjs:69-72: the stub's save, restore, translate and rotate are no-ops that
    record nothing, so the render rule "Draw the frame, the bike body and the rider in one
    transform" is confirmed by screenshots only. fix: record the transform calls in the stub and
    assert that one frame transform wraps the body and the rider.
12. docs/tasks/done/physics-01-bike.yaml:45: claims "the frame holds still to 1e-15 m/s over
    60 s"; scripts/physics-check.mjs:31 runs 5 s and asserts under 0.02 m/s. The claim is true
    (probe: 8.2e-16 m/s over the last 58 s) but no committed check covers it. fix: extend the check
    to 60 s and the tight threshold, or restate the claim at 5 s.
13. docs/tasks/done/physics-03-terrain.yaml:43: claims the crashed world "moves 1.18 m"; the check
    now prints 1.17 m. fix: restate the number from a fresh run.
14. docs/spec/tracks.yaml:28: "The same seed gives the same points on each browser engine" is
    stronger than the architecture limit on floating point: pairTops and the builders call Math.tan
    (src/tracks.ts:158-160), whose last bit may differ between engines; whole-millimetre rounding
    absorbs it except at half-millimetre boundaries. fix: soften the sentence or derive offsets with
    integer-only arithmetic.
15. docs/spec/render.yaml rules: the exception list "except the rider figure and the start flag"
    omits the shadow that the same document's design demands. fix: name the shadow in the exception
    or call it a track effect in the Shadow part.
16. src/render.ts:405-414: the drawn engine bottom sits at frame local -0.13 m, 80 mm below the
    engine collision points at -0.05 m (src/inputs.ts:50), so the art grazes the line before
    physics contacts. fix: raise the art or lower engineLocalY.
17. src/physics.ts:9: SUBSTEP_MAX 64 caps the no-tunnelling guarantee near 1.3 km/s of body speed;
    the game reaches about 9 m/s. fix: none; keep as a known bound.
18. Makefile:14: make lint passes but prints 7 comment-budget warnings, for example
    src/inputs.ts at 16.9 per cent prose over the 15 per cent file budget. fix: trim the comments
    or accept the warnings as the budget's own signal.
19. docs/spec/physics.rationale.yaml:10 against :80: the invariant "No rule sets a speed, an angle
    or a position to a target" reads absolute, while the contact decision it keeps ends "resolved
    as impulses in sequence and then projected out", and the projection sets frame and wheel
    positions directly (src/physics.ts:472-524, final lift at :521). fix: qualify the invariant,
    for example "No rule but the contact projection sets a speed, an angle or a position".

## Task results review

- physics-01: all five results reproduce, with the 60 s rest claim outside the committed check
  (note 12) and two derivations stated as choices (finding 7).
- physics-02: all seven results reproduce exactly (0.4 per cent top speed, 2.073 rad/s lean,
  0.068/0.107 rad nose, 73 mm lift, 0.86 s stop at 8.66 m/s2). The recorded physics issue matches
  docs/spec/physics.yaml. The brake result holds only at 1G (bug 1).
- physics-03: eight results reproduce; the 1.18 m claim prints 1.17 m now (note 13). The flip and
  strut issues match the document.
- tracks-01: all results reproduce: determinism, whole millimetres, 99.4 per cent angular,
  115/294/729 m first 10 degree slope, 180 solo rides, 265 m mixed run. The one-kind starvation is
  undocumented (friction 6).
- render-01: results reproduce; 9 checks then, 14 now. Measured scale matches: 10 m in the height,
  0.33 m wheels.
- render-02: results reproduce; rider poses, eased lean, fills and shadow fade check out. The
  engine art depth note is new (note 16), and the one-transform rule lacks a headless check
  (note 11).
- game-01: results reproduce; selector, click restart, focus release, per-setting bests and the
  difficulty-only track all check out, and the audit drove a live head crash to the Crashed message
  in the browser. Two of the four headless checks re-implement the concept instead of exercising
  the shell (note 10). The modifier-key gap is new (bug 3).

## Verdict

The system is in good shape. All four headless suites pass (65 checks, 0 failures), lint and the
build are clean, the screenshots show the documented scene, and the determinism and 120 s
random-control fuzz hold the core invariants: no body inside the line, no non-finite state, one
control sequence one ride. Every task result reproduces except two numbers that drifted or exceed
their committed check. The real gaps are small and local: the brake torque ignores the gravity
level, so braking at 1.5G is not grip-limited as physics.yaml states; one derivation comment in the
inputs table is off by eighteen times; and the gravity level list lives in three files with nothing
tying them. The fix with the most effect is finding 4, one exported gravity list: it repairs the
silent coupling behind the tracks passability guarantee, gives finding 1 its natural home beside
the gravity the world already carries, and lets the settings type hold the level set that finding 8
names.
