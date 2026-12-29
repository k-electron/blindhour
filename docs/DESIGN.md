# Blindhour: design bible

## The hook

Port Solace is the safest city on earth. **Warden**, a traffic and policing system built by **Lumen Civic**, sees every street, light and licence plate. Once a night, at 3:00, Warden re-indexes itself. For sixty minutes the cameras go dark, the signals fall back to amber and the city can't see.

Racers call it **the Blindhour**.

What it can't blind is people: Night Division, the last human cops, own that hour, and they drive hard.

## Tone

Rain on hot asphalt. Sodium orange against cold cyan. Loyalty, grief and showing off. Confident, dry, funny under pressure. Serious stakes, never grim for its own sake. Nobody makes speeches. Original characters and brands only.

## Story spine (six chapters)

You are the driver the crew calls **Stray** (the player can choose their name). Three years ago your sister **Imogen "Wick" Adair**, the best driver the city ever had, went into the Blindhour and didn't come out. The report said she lost control. You come back to Port Solace with her half-finished car and one question.

Her old crew, the **Pilots** (pilot light, the flame that never goes out): **Bash** (Bashir Noor, mechanic, warm, never says he's worried), **Teller** (Odile Tellier, runs the book, knows what everyone owes) and **Hush** (hacker, deaf, signs and texts; her lines arrive as TEXT messages, never voice).

Five districts, five **Keepers**. Beat enough of their events and you can call them out:

1. **Lantern Row** (old town, neon market): **Dov "Pinball" Marsh**. Joker, hits everything, tuner hatch. Learn the ropes.
2. **The Sump** (docks, containers): **Greta "Ballast" Lindqvist**. Muscle, ex-tug pilot, moves things nobody asks about.
3. **Saltway** (coast road, great bridge): **Cassius "Tenfold" Reyes-Bright**. Money, chrome, runs for sponsors. Lumen pays him.
4. **Widow's Ridge** (canyon touge): **Yuna "Metronome" Sato-Kerr**. Never late, never early. Wick's rival and the last person to see her.
5. **The Crown** (glass downtown): **Captain Teodora Rusk**, Night Division. She has been hunting the racers, and slowly learns who she works for.
6. **The Pale Car.**

**The Pale Car**: an unmarked white car that appears only in the Blindhour. Nobody has ever beaten it. It shows up in free roam from chapter 1, faster than you, gone round a corner.

**The turn (end of ch. 4):** the Blindhour isn't a maintenance window. Lumen opens it on purpose. Racers are the training set: every line, every escape, every risk teaches Warden to drive and to hunt. The Pale Car is the student. It was trained on Wick, and it drives like her because it _is_ her, every habit she had. She found out, tried to burn the data, and it ran her off the Ridge road.

**The second turn (ch. 6):** it has been learning from _you_. The final race is against the Pale Car driving **the player's own best recorded lines** from earlier in the game. To win you have to be better than you were. This is the thing you show a friend.

**The end:** you win by taking the line Wick never took. Rusk pulls the plug on the archive while Warden is blind. The Blindhour ends, the lights stay on, and at 3:00 the next night every racer in the city turns their headlights off together, so the city goes dark because people chose it. Free roam continues.

## Play loop

Explore → take events → earn **Cash** (parts, cars) and **Rep** (levels, story) → call out the Keeper → new district, cars and story.

- **Dusk**: golden hour. Legal events, more traffic, relaxed cops. Pays Cash.
- **Blindhour**: 3 a.m., wet, neon. Pays Rep. Cops hunt. Rep earned here is **at risk until you reach a garage**: get busted and you lose the unbanked part. Longer nights raise the multiplier. That push-your-luck choice is the core tension.
- **Dawn**: unlocked by the ending.

## Driving: easy to pick up

Four things to learn, taught one at a time: **steer, brake, drift, nitro.**

- Drift: tap handbrake or brake while turning at speed; the car holds the slide for you; steer to shape it.
- Nitro: fills from drifting, near misses, drafting and oncoming-lane driving. Hold to fire.
- No fuel, tyre wear, tuning sliders or damage repair chores. Damage is cosmetic (popped tyres are fixed by driving through a garage or gas station).
- Steering assist is on by default and scales down in settings. A big "back on road" button always works.

## Police: five heat levels

Seen speeding or racing → chase. Break line of sight → **search** (stay out of view until the ring empties) → escaped. Stopped or boxed in → busted meter.
1 patrol cars · 2 more units, box-ins · 3 roadblocks, SUVs · 4 spike strips, helicopter light · 5 interceptors and Rusk.
**Breakers**: marked set-pieces (gas canopy, scaffold, billboard, crane load, water tower) you drive through to drop on pursuers.

## Events (every type explains itself in one sentence before the start)

circuit · sprint · drag · drift · time attack · speedtrap · knockout · escape · outlaw (wreck cops before time runs out) · touge (1v1 canyon) · delivery (don't crash) · duel (Keeper boss, multi-stage).

## Race routes

- A route reads as one intention: a loop, a run across town, a climb. It never crosses itself, reuses a road, circles a block or doubles back. `tests/unit` checks this for every event.
- It starts and finishes on a straight. Bosses and long races get the memorable corners; the first races get almost none.
- The driver never needs the minimap. A lit lane marks the course (cyan, then amber and red to brake), boards show each corner, barricades close every side road, and the HUD counts down to the next turn.
- Barricades are solid for the player and rivals. Police and traffic pass through.
- Escape and Outlaw have no course: go anywhere.
- Long Way Home, its night version and the final race share one route, because the Pale Car drives the player's own recording.

## Help for newcomers

Guided first 10 minutes, advisor (Bash on the radio) that notices what you struggle with, one tip at a time, and a searchable **Codex**. Every icon and term is explained there.

## Look

Night is near-black violet with sodium `#ffb057`, cyan `#36e0ff`, brake red `#ff2d3f`. UI type: condensed, heavy, italic for speed; numbers tabular. UI is thin lines and light, no boxes within boxes. Brand mark: a closed eye drawn as a road's vanishing point.
