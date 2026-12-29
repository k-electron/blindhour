/**
 * The Codex (searchable help written for someone who has never played a racing game), the advisor's
 * one-at-a-time tips, and the tutorial steps.
 *
 * Tip triggers (`Tip.when`), evaluated by the advisor. Several tips may share one; each shows once.
 *   idle             stopped in free roam for a while
 *   hits-walls       repeated wall hits
 *   never-drifts     has driven a long time without drifting
 *   nitro-full-unused  full tank, not being used
 *   wrong-way        driving backwards along an event route
 *   off-road         off the tarmac for a while
 *   stuck            throttle down and not moving
 *   first-rain       first wet weather
 *   heat-2 .. heat-5 pursuit reaches that level
 *   searching        pursuit is in the search phase
 *   near-breaker     a pursuit breaker is close during a chase
 *   high-night-rep   carrying a lot of unbanked rep
 *   busted-once      after the first arrest
 *   lost-event-twice same event lost twice
 *   car-too-slow     rivals are clearly faster than the car
 *   cash-for-upgrade can afford an upgrade
 *   cash-for-car     can afford a better car
 *   first-dusk       first time the city is at dusk
 *   found-shard      picked up a data shard
 *   spiked           tires popped
 *   boss-ready       enough wins to call out a Keeper
 *   never-map        has not opened the map
 *   long-session     playing for a long stretch
 */
import type { CodexEntry, Tip } from '../contracts/game';

const entry = (
  section: CodexEntry['section'],
  id: string,
  title: string,
  body: string,
  unlock?: string,
): CodexEntry => ({ id, section, title, body, ...(unlock ? { unlock } : {}) });

export const CODEX: CodexEntry[] = [
  /* ---------- basics ---------- */
  entry(
    'basics',
    'start-here',
    'Start here',
    'Blindhour is a driving game. You drive around a city, enter races and other challenges, earn money and reputation, and follow a story.\n\nYou only need four controls:\n- **Gas** to go: [[key:throttle]]\n- **Steer**: [[key:left]] and [[key:right]]\n- **Brake** to slow down: [[key:brake]]\n- **Nitro** for a burst of speed: [[key:nitro]]\n\nDrifting comes later and is optional until you want it. If you ever do not know what to do, look at the objective at the top of the screen and open the map with [[key:map]].',
  ),
  entry(
    'basics',
    'objective',
    'What should I do next?',
    'The line at the top of the screen always tells you the next step. A blue line on the road and the minimap leads to it. To go somewhere else, open the map with [[key:map]] and set a route.\n\n**Chapters** move on when you win enough events and then beat the district Keeper, its boss.',
  ),
  entry(
    'basics',
    'cash-and-rep',
    'Cash and Rep',
    'There are two kinds of reward.\n- **Cash** buys cars and upgrades.\n- **Rep** (reputation) raises your level. Higher levels open new events and cars.\n\nAt night, Rep is not safe until you drive into a garage. Read "Banking Rep" to see how that works.',
  ),
  entry(
    'basics',
    'dusk-and-blindhour',
    'Dusk and Blindhour',
    'The city has two times you can play. Switch from the pause menu or a garage.\n\n**Dusk** is golden evening light. More traffic, calmer police. Events pay **one and a half times Cash** and half Rep, and the Rep is safe at once.\n\n**Blindhour** is 3 a.m. Wet roads, neon, police who hunt. Events pay normal Cash and **more Rep**, up to three times as much the longer you stay out. That Rep is at risk until you reach a garage.',
  ),
  entry(
    'basics',
    'banking',
    'Banking Rep',
    'During the Blindhour, Rep you earn sits in a separate "unbanked" pile. Drive into any garage to bank it. Once banked it can never be lost.\n\nThe **night multiplier** rises the longer you go without banking, from x1 up to x3. More time out means bigger rewards and more to lose. If the police arrest you, the whole unbanked pile is gone and you pay a small fine.\n\nDo not be greedy. Or be greedy, knowingly.',
  ),
  entry(
    'basics',
    'medals',
    'Winning and medals',
    'To count toward the story you need to **win**: finish first in a race, or reach at least bronze in a score or time event. Gold pays the most, then silver, then bronze. Second and third place in a race still pay something.\n\nRunning an event again pays much less unless you do better than before.',
  ),
  entry(
    'basics',
    'levels',
    'Levels and unlocks',
    'Banked Rep raises your level, up to 30. New events and cars open as you level. If an event is locked, win other events or try the Blindhour, where Rep comes faster.',
  ),
  entry(
    'basics',
    'difficulty',
    'Difficulty',
    'Settings has three levels. **Relaxed** makes rivals easier to beat and is the place to start if racing games are new to you. **Standard** is a fair fight. **Ruthless** is not. Change it whenever you like.',
  ),
  entry(
    'basics',
    'saving',
    'Saving',
    'The game saves itself after events, purchases and garage visits. Your save lives in this browser on this device. Clearing the browser data for the site deletes it.',
  ),
  entry(
    'basics',
    'screen',
    'Screen size and install',
    'Blindhour needs a screen that is wider than it is tall. On a phone, turn it sideways. On a computer, widen the window.\n\nWhen your browser offers it, the title screen shows an **Install app** button. Installed, the game runs full screen and works offline once it has loaded.',
  ),

  /* ---------- driving ---------- */
  entry(
    'driving',
    'controls',
    'All the controls',
    '- Gas [[key:throttle]]\n- Brake and reverse [[key:brake]]\n- Steer [[key:left]] [[key:right]]\n- Drift (handbrake) [[key:handbrake]]\n- Nitro [[key:nitro]]\n- Back on road [[key:reset]]\n- Camera [[key:camera]]\n- Look back [[key:lookback]]\n- Use a door or start an event [[key:interact]]\n- Map [[key:map]]\n- Codex [[key:codex]]\n- Pause [[key:pause]]\n\nYou can change keys and buttons in Settings. Controllers and touch screens work too. On touch, Settings also offers three ways to steer, bigger buttons and automatic gas.',
  ),
  entry(
    'driving',
    'steering',
    'Steering',
    'Tap for small corrections and hold for tight turns. Steering gets gentler at high speed so you do not spin yourself off. **Steering assist** in Settings helps keep you out of walls. Turn it down when you want more control.\n\nLook far up the road, not at the hood.',
  ),
  entry(
    'driving',
    'braking',
    'Braking and corners',
    'Cars cannot turn sharply at high speed. **Slow down before the corner**, not in the middle of it, then press the gas again as you straighten out. Slow in, fast out is faster than arriving too quickly and scraping the outside wall.\n\nHold brake while stopped to reverse.',
  ),
  entry(
    'driving',
    'racing-line',
    'The racing line',
    'The quickest way through a corner is the widest one: start on the outside, cut close to the inside at the middle, and drift back to the outside on the way out. It lets you keep more speed. Watch for traffic, which does not care about your line.',
  ),
  entry(
    'driving',
    'drifting',
    'Drifting',
    'A **drift** is a controlled slide with the tail swung out. It looks great, fills your nitro and scores points.\n\nTo start one, go faster than about 60 km/h, turn, and then either:\n- hold the drift button [[key:handbrake]], or\n- tap the brake quickly and keep steering with the gas on.\n\nThe car holds the slide for you. Steer **into** the turn to tighten it and **away** to widen it. To stop, steer hard the other way for a moment, straighten the wheel, or lift off the gas. You cannot spin out.',
  ),
  entry(
    'driving',
    'nitro',
    'Nitro',
    '**Nitro** is a tank of extra power. Hold [[key:nitro]] to use it, best on straights and coming out of corners.\n\nIt refills when you:\n- drift\n- pass traffic very closely\n- follow close behind another car (**drafting**)\n- drive in the oncoming lane\n- jump\n\nAn empty tank creeps back very slowly on its own.',
  ),
  entry(
    'driving',
    'near-miss',
    'Near misses',
    'Pass a car within a hand or two at speed, without touching it, and you earn a near miss: a little nitro and a jolt of adrenaline. Touching it counts for nothing and slows you down.',
  ),
  entry(
    'driving',
    'jumps',
    'Jumps',
    'Some crests and ramps will throw you into the air. Land straight and keep the gas on. Long jumps add nitro. Jump spots are marked on the map once you find them.',
  ),
  entry(
    'driving',
    'surfaces',
    'Roads, dirt and grass',
    'Tarmac grips best. Dirt grips less and grass and sand much less, and they slow you down. Rain makes every surface a little slippery: brake earlier in the wet.',
  ),
  entry(
    'driving',
    'reset',
    'Stuck or upside down?',
    'Press [[key:reset]] to be put back on the nearest road, facing the right way. It is always there and there is no penalty worth worrying about.',
  ),
  entry(
    'driving',
    'damage',
    'Damage and popped tires',
    'Crashes scratch and dent your car but never break it, and there is no repair bill. **Spike strips** pop your tires, cutting grip and top speed. Drive into a garage or parts shop to fix them.',
  ),

  /* ---------- events ---------- */
  entry(
    'events',
    'how-events-work',
    'How events work',
    'Drive to an event marker and press [[key:interact]], or pick it from the map. A card explains the goal in one sentence before you start.\n\nDuring a race, follow the route line and the checkpoints. You can **restart** or **quit** from the pause menu at any time. Missed a checkpoint? Turn back, or use back on road.',
  ),
  entry(
    'events',
    'race-signs',
    'Race signs',
    'You never need to know the city to race in it. Everything on the course points the way.\n\n- **The lit lane** is the course. Stay in it. **Blue** means keep going, **amber** means slow down, **red** means brake now.\n- **Arrow boards** stand on the outside of a corner and point the way it turns.\n- **Striped barricades** close the side roads. You cannot drive through them, and neither can your rivals. The police can.\n- **The arrow at the top of the screen** shows the next corner and how far away it is.\n- **The checkered banner** is the finish.\n\nIf you end up off the course, press [[key:reset]] to be put back on it.\n\nEscape and Outlaw events have no course. Go wherever you like.',
  ),
  entry('events', 'sprint', 'Sprint', 'A race from one place to another. First to the finish wins.'),
  entry(
    'events',
    'circuit',
    'Circuit',
    'A loop raced for several laps. First across the line after the last lap wins.',
  ),
  entry(
    'events',
    'drag',
    'Drag race',
    'A short straight line against rivals. Gas down, hold it straight, and save your nitro for when your speed starts to level off. Gears shift themselves.',
  ),
  entry(
    'events',
    'drift',
    'Drift',
    'Score points by sliding. Longer, faster, sharper slides are worth more, and the multiplier climbs the longer you keep it going, up to x5. Hitting something hard loses the slide you are on. Reach the target score for bronze, silver or gold.',
  ),
  entry(
    'events',
    'timeattack',
    'Time attack',
    'You against the clock, no rivals. Finish before the bronze time or the run is over. Silver and gold need faster times.',
  ),
  entry(
    'events',
    'speedtrap',
    'Speed trap',
    'Cameras sit along the route. Your speed as you pass each one is added up. Brake as late as you dare before the corners and use nitro just ahead of cameras.',
  ),
  entry(
    'events',
    'knockout',
    'Knockout',
    'A lap race where the car in last place is thrown out at intervals. Survive to the end. You do not need to lead early, only never be last.',
  ),
  entry(
    'events',
    'escape',
    'Escape',
    'The police are already chasing you. Get out of sight and stay hidden until the search ends. Faster escapes earn better medals.',
  ),
  entry(
    'events',
    'outlaw',
    'Outlaw',
    'Disable as many police cars as you can before time runs out. Ram them hard, or bring a **breaker** down on top of them. Heavier cars hit harder.',
  ),
  entry(
    'events',
    'touge',
    'Touge',
    'A one-on-one duel on a narrow mountain road. Be in front at the finish. It is often easier to sit behind, learn the corners and pass near the end. (**Touge** is the Japanese word for a mountain pass.)',
  ),
  entry(
    'events',
    'delivery',
    'Delivery',
    'Carry fragile cargo across town before the timer runs out. Every hit damages it, so smooth is faster than brave.',
  ),
  entry(
    'events',
    'duel',
    'Keeper duels',
    'Each district has a **Keeper**, its best driver. Win enough events there and you can call them out for a one-on-one race. Win it to open the next district and, often, take home their car.',
  ),

  /* ---------- police ---------- */
  entry(
    'police',
    'pursuits',
    'Police chases',
    'If Night Division sees you speeding or racing, they give chase. It goes in stages.\n- **Chase**: they can see you. Get away.\n- **Search**: you broke their line of sight. Stay hidden while the ring empties.\n- **Escaped**: you are free, and you earn Rep for it.\n\nIf they box you in or stop you, the **busted** bar fills. When it is full you are arrested.',
  ),
  entry(
    'police',
    'heat',
    'Heat levels',
    'Heat shows how badly they want you, from 1 to 5.\n- 1: patrol cars\n- 2: more units, who try to box you in\n- 3: roadblocks and heavy SUVs\n- 4: spike strips and a helicopter with a searchlight\n- 5: interceptors, and Captain Rusk herself\n\nHigher heat is harder to shake and pays more when you do.',
  ),
  entry(
    'police',
    'escaping',
    'How to lose them',
    '- Turn corners often. A straight road keeps you in sight.\n- Use alleys and tunnels.\n- Once the search starts, **do not drive past police**. Go quiet somewhere out of the way.\n- Drop a breaker behind you.\n- Under a helicopter, get under a roof or into narrow streets.',
  ),
  entry(
    'police',
    'breakers',
    'Pursuit breakers',
    'A **breaker** is a big marked structure: a gas station canopy, scaffolding, a billboard, a crane load, a water tower. Drive through its base and it collapses behind you, stopping the police close by. Each takes a while to reset. Watch for them at the roadside during a chase.',
  ),
  entry(
    'police',
    'busted',
    'Getting busted',
    'If you are arrested you lose all the Rep you have not banked and pay a fine of part of your Cash. Your cars, upgrades and story progress are always safe. You restart at a garage.',
  ),
  entry(
    'police',
    'spikes-and-blocks',
    'Roadblocks and spikes',
    'Roadblocks usually leave a gap at one side: aim for it. A heavy car at speed can also punch through the end of a block. Spike strips are dark lines across the road. Steer around them.',
  ),

  /* ---------- garage ---------- */
  entry(
    'garage',
    'garages',
    'Garages',
    'Garages are your safe places. Driving into one banks your Rep, repairs your car, ends any leftover trouble and lets you change cars. Each one you find can be used for **fast travel** from the map.',
  ),
  entry(
    'garage',
    'classes',
    'Car classes',
    'Every car has a class from **D** to **S**, slowest to fastest. A fully upgraded car performs about like a stock car of the next class up.',
  ),
  entry(
    'garage',
    'stats',
    'What the car numbers mean',
    '- **Top speed**: how fast it can go.\n- **Acceleration**: how quickly it gets there.\n- **Braking**: how hard it slows.\n- **Grip**: how fast it can corner without sliding.\n- **Handling**: how quickly it answers the wheel.\n- **Nitro**: how hard and how long the boost lasts.\n\nHigher grip suits beginners. Loose cars drift more easily.',
  ),
  entry(
    'garage',
    'upgrades',
    'Upgrades',
    'Five parts, four levels each.\n- **Engine**: more speed and acceleration.\n- **Tires**: more grip.\n- **Brakes**: stop harder.\n- **Chassis**: lighter and quicker to turn.\n- **Nitro**: more power and a bigger tank.\n\nFirst levels give the most for your money. There is no tuning menu to fiddle with: buy it and it works.',
  ),
  entry(
    'garage',
    'buying',
    'Buying cars',
    'Drive to a car shop, **Red Door Customs** in Lantern Row or **Halcyon Parts Exchange** in The Crown, and press [[key:interact]] to see what is for sale. Cars appear once your level is high enough. A new car is not always better than your upgraded one. Story cars, including the cars you win from Keepers, cannot be bought.',
  ),
  entry(
    'garage',
    'style',
    'Paint and looks',
    'Change paint, finish, stripes, wheels, spoiler, body kit, window tint, underglow and plate in the garage. None of it changes how the car drives. All of it matters.',
  ),
  entry(
    'garage',
    'starter',
    'Your sister\u2019s car',
    'The Adair Nine is unfinished when you arrive. It is a good learner: forgiving, willing to slide, and upgradeable like any other. Keep hold of it.',
  ),

  /* ---------- city ---------- */
  entry(
    'city',
    'port-solace',
    'Port Solace',
    'A harbor city with five districts. The **Solace Orbital** motorway rings it, and the **Halo Ring** flies over downtown. Use both to cross town quickly.',
  ),
  entry(
    'city',
    'lantern-row',
    'Lantern Row',
    'The old town: tight streets, night markets, neon. Narrow and forgiving of nothing. A good place to learn.',
  ),
  entry(
    'city',
    'sump',
    'The Sump',
    'Docks and freight yards. Long straights along the water, square corners around the containers, cranes overhead.',
  ),
  entry(
    'city',
    'saltway',
    'Saltway',
    'The coast road, the seafront and Tenfold Bridge. Fast sweepers, sea wind, expensive people.',
  ),
  entry(
    'city',
    'ridge',
    "Widow's Ridge",
    'The mountain: hairpins, guard rails and drops. The climb and the descent are different roads. There is a shrine at Sorrow Bend.',
  ),
  entry(
    'city',
    'crown',
    'The Crown',
    'Glass towers downtown, a tight grid, the most cameras and the most police. The Lumen Spire is in the middle of it.',
  ),
  entry(
    'city',
    'collectibles',
    'Things to find',
    '- **Data shards**: thirty of them, each with one of Wick\u2019s voice notes.\n- **Lumen billboards**: drive through them for Cash.\n- **Speed cameras**: see how fast you can pass.\n- **Jumps** and **landmarks** to discover.',
  ),
  entry(
    'city',
    'map',
    'Using the map',
    'Open with [[key:map]]. Choose an event, garage or any point and set a route. The GPS line follows real roads to it. You can filter what the map shows and fast travel to garages you have found.',
  ),

  /* ---------- people ---------- */
  entry(
    'people',
    'you',
    'Stray',
    'You. The crew called you Stray when you were small and followed your sister everywhere. They still do.',
    'b1_arrive',
  ),
  entry(
    'people',
    'wick',
    'Imogen "Wick" Adair',
    'Your sister. The best driver Port Solace ever had, and by every account a terrible cook. She went into the Blindhour three years ago. The report says she lost control.',
    'b1_arrive',
  ),
  entry(
    'people',
    'bash',
    'Bash',
    'Bashir Noor, the Pilots\u2019 mechanic. Feeds anyone who sits down. Checks your brakes more often than brakes need checking.',
    'b1_arrive',
  ),
  entry(
    'people',
    'teller',
    'Teller',
    'Odile Tellier runs the book: who owes what to whom. Writes in pencil. Has one line she has never crossed out.',
    'b1_first_won',
  ),
  entry(
    'people',
    'hush',
    'Hush',
    'Signals, maps and cameras. Deaf, so she texts. Has logged every sighting of the white car since the first.',
    'b1_hush',
  ),
  entry(
    'people',
    'dov',
    'Dov "Pinball" Marsh',
    'Keeper of Lantern Row. Drives a hatchback into things with great enthusiasm. Wick tried to teach him to brake.',
    'b1_dov',
  ),
  entry(
    'people',
    'greta',
    'Greta "Ballast" Lindqvist',
    'Keeper of the Sump. Former tug pilot. Moves heavy things quietly and forgets none of them.',
    'b2_arrive',
  ),
  entry(
    'people',
    'cassius',
    'Cassius "Tenfold" Reyes-Bright',
    'Keeper of Saltway. Streams everything. Sponsored by Lumen Civic, which pays him by the near miss.',
    'b3_arrive',
  ),
  entry(
    'people',
    'yuna',
    'Yuna "Metronome" Sato-Kerr',
    "Keeper of Widow's Ridge. Raced Wick one hundred and fourteen times. Never late.",
    'b4_arrive',
  ),
  entry(
    'people',
    'rusk',
    'Captain Teodora Rusk',
    'Leads Night Division, the last police who drive for themselves. Has attended forty-one road deaths.',
    'b2_rusk',
  ),
  entry(
    'people',
    'ames',
    'Julian Ames',
    "Lumen Civic's Director of Public Trust. Believes what he says, which is the trouble.",
    'b5_ames',
  ),

  /* ---------- lore ---------- */
  entry(
    'lore',
    'warden',
    'Warden',
    'The city\u2019s traffic and policing system, built by Lumen Civic. It sees every street, light and license plate. Road deaths are down ninety-one percent, as it mentions every night.',
  ),
  entry(
    'lore',
    'blindhour',
    'The Blindhour',
    'At three each morning Warden re-indexes itself. For sixty minutes the cameras go dark and the signals fall back to amber. Racers named the hour and took it.',
  ),
  entry(
    'lore',
    'night-division',
    'Night Division',
    'Warden cannot chase anyone while it is blind, so for one hour the city relies on people. Night Division are very good at it.',
  ),
  entry(
    'lore',
    'pilots',
    'The Pilots',
    'Wick\u2019s crew, named for the pilot light: the small flame that stays on so the big one can start. There is one in the garage window. It has not gone out.',
    'b1_arrive',
  ),
  entry(
    'lore',
    'keepers',
    'The Keepers',
    'Five drivers, one for each district, who settle arguments by racing. A Keeper who loses a fair duel gives up the keys.',
    'b1_dov',
  ),
  entry(
    'lore',
    'long-way',
    'The long way home',
    'A route through all five districts that Wick drove when she could not sleep. It ends past the Cinder corner in Lantern Row, where there used to be a noodle cart.',
    'b1_long_way',
  ),
  entry(
    'lore',
    'pale-car',
    'The Pale Car',
    'A white car with no plates that appears only in the Blindhour. Nobody has beaten it. It flashes its lights twice before it passes.',
    'b1_sighting',
  ),
  entry(
    'lore',
    'blindhour-truth',
    'What the Blindhour is for',
    'Lumen opens the hour on purpose. Sponsored black boxes and hidden white cameras record every racer while the public cameras sleep. It is a classroom. The thing being taught drives, and hunts.',
    'b4_envelope',
  ),
  entry(
    'lore',
    'student',
    'The student',
    'The Pale Car was trained first on Wick: every habit she had, without the part of her that stopped. When she burned the recordings at the relay, it followed her down the Ridge.',
    'b4_turn',
  ),
  entry(
    'lore',
    'learning-you',
    'It is learning you',
    'Every night you drive, the student records that too. It no longer drives only like your sister.',
    'b5_peak',
  ),
  entry(
    'lore',
    'after',
    'After',
    'There is no more Blindhour. Once a night, at three, the city turns its lights off anyway.',
    'b6_ending',
  ),
];

/* ------------------------------------------------------------------ tips */

const tip = (id: string, when: string, priority: number, text: string, codex?: string): Tip => ({
  id,
  when,
  priority,
  text,
  ...(codex ? { codex } : {}),
});

/** Bash on the radio. Higher priority wins. */
export const TIPS: Tip[] = [
  tip(
    'idle',
    'idle',
    10,
    'Lost? Follow the blue line. The map has every event, if you want a different one.',
    'objective',
  ),
  tip(
    'idle-roam',
    'idle',
    5,
    'No rush. There are shards, cameras and jumps all over. Go poke at the city.',
    'collectibles',
  ),
  tip(
    'walls',
    'hits-walls',
    50,
    'You are meeting a lot of walls. Brake before the corner, turn, then gas. In that order.',
    'braking',
  ),
  tip(
    'walls-assist',
    'hits-walls',
    20,
    'Steering assist is in Settings if you want a hand with the walls. No shame.',
    'steering',
  ),
  tip(
    'drift',
    'never-drifts',
    30,
    'Try a drift. Get some speed, turn, and hold the drift button. The car does the hard part.',
    'drifting',
  ),
  tip(
    'drift-tap',
    'never-drifts',
    15,
    'Or tap the brake as you turn, keep your foot on the gas. Sideways, just like that.',
    'drifting',
  ),
  tip(
    'nitro',
    'nitro-full-unused',
    35,
    'Your nitro is full and doing nothing. Hold it down on the next straight.',
    'nitro',
  ),
  tip(
    'wrong-way',
    'wrong-way',
    90,
    'Wrong way! Turn around, or use back on road and it will point you right.',
    'reset',
  ),
  tip('off-road', 'off-road', 25, 'Grass is slow. Stay on the black stuff.', 'surfaces'),
  tip('stuck', 'stuck', 80, 'Stuck? Back on road button. That is what it is for.', 'reset'),
  tip('rain', 'first-rain', 40, 'Rain. Everything slides a bit more, so brake a bit sooner.', 'surfaces'),
  tip('heat2', 'heat-2', 60, 'Two or more on you now. Do not let them get alongside on both sides.', 'pursuits'),
  tip(
    'heat3',
    'heat-3',
    60,
    'Roadblocks from here. There is usually a gap at one end. Find it early.',
    'spikes-and-blocks',
  ),
  tip(
    'heat4',
    'heat-4',
    60,
    'Spikes and a helicopter. Watch the road for dark strips and get under something.',
    'escaping',
  ),
  tip('heat5', 'heat-5', 60, 'That is the Captain. Use every breaker you pass.', 'breakers'),
  tip(
    'searching',
    'searching',
    70,
    'They have lost you. Stay out of sight, away from patrols, until the ring is empty.',
    'escaping',
  ),
  tip(
    'breaker',
    'near-breaker',
    75,
    'Marked structure ahead. Drive through it and let it fall on your friends behind.',
    'breakers',
  ),
  tip(
    'bank',
    'high-night-rep',
    65,
    'You are carrying a lot of Rep. Bank it at a garage before someone takes it off you.',
    'banking',
  ),
  tip(
    'busted',
    'busted-once',
    55,
    'Happens. You only lose what you had not banked, so bank little and often.',
    'busted',
  ),
  tip(
    'lost-twice',
    'lost-event-twice',
    45,
    'That one is fighting back. Try another event, earn some parts, come back angry.',
    'upgrades',
  ),
  tip(
    'lost-line',
    'lost-event-twice',
    30,
    'Watch where the others brake. Brake there, not later, and get on the gas early.',
    'racing-line',
  ),
  tip(
    'slow',
    'car-too-slow',
    55,
    'They have more car than you. Upgrade the engine and tires, or buy something quicker.',
    'upgrades',
  ),
  tip(
    'upgrade',
    'cash-for-upgrade',
    40,
    'You can afford a part. Tires first if you keep sliding, engine if you keep getting dropped.',
    'upgrades',
  ),
  tip(
    'new-car',
    'cash-for-car',
    35,
    'You have the money for a new car. Red Door Customs, in the old town. Go and look.',
    'buying',
  ),
  tip(
    'dusk',
    'first-dusk',
    40,
    'Dusk pays more Cash and the Rep is safe. Good time to save for parts.',
    'dusk-and-blindhour',
  ),
  tip(
    'shard',
    'found-shard',
    35,
    "That is her voice on those shards. There are thirty. Listen when you're ready.",
    'collectibles',
  ),
  tip(
    'spiked',
    'spiked',
    85,
    'Tires are popped. Crawl into any garage or parts shop and they are good as new.',
    'damage',
  ),
  tip('boss', 'boss-ready', 70, 'You have earned a shot at the Keeper. Find the duel on your map.', 'duel'),
  tip('map', 'never-map', 30, 'You have not opened the map yet. Everything worth doing is on it.', 'map'),
  tip('break', 'long-session', 5, "You've been at it a while. Stretch your hands. The city will wait."),
];

/* ------------------------------------------------------------------ tutorial */

/**
 * Shown one at a time on a new save; the advisor advances when `goal` happens:
 *   throttle  drive forward     steer  turn the wheel     brake  slow down     drift  hold a slide
 *   nitro     use the boost     gps    set a route on the map
 *   event     finish any event  bank   drive into a garage   escape  lose a pursuit
 */
export const TUTORIAL: Array<{ id: string; text: string; touchText: string; padText: string; goal: string }> = [
  {
    id: 't-gas',
    goal: 'throttle',
    text: 'Hold [[key:throttle]] to drive.',
    touchText: 'Hold **GAS** on the right to drive.',
    padText: 'Squeeze [[key:throttle]] to drive.',
  },
  {
    id: 't-steer',
    goal: 'steer',
    text: 'Steer with [[key:left]] and [[key:right]]. Look where you want to go.',
    touchText: 'Steer with your left thumb.',
    padText: 'Steer with the left stick. Look where you want to go.',
  },
  {
    id: 't-brake',
    goal: 'brake',
    text: 'Press [[key:brake]] to slow down, before a corner.',
    touchText: 'Hold **BRAKE** before a corner.',
    padText: 'Squeeze [[key:brake]] to slow down, before a corner.',
  },
  {
    id: 't-drift',
    goal: 'drift',
    text: 'At speed, turn and hold [[key:handbrake]] to drift.',
    touchText: 'At speed, turn and hold **DRIFT**.',
    padText: 'At speed, turn and hold [[key:handbrake]] to drift.',
  },
  {
    id: 't-nitro',
    goal: 'nitro',
    text: 'On a straight, hold [[key:nitro]] for a nitro boost.',
    touchText: 'On a straight, hold **NITRO** to boost.',
    padText: 'On a straight, hold [[key:nitro]] for a nitro boost.',
  },
  {
    id: 't-gps',
    goal: 'gps',
    text: 'The blue line leads on. [[key:map]] shows the whole map.',
    touchText: 'Tap the round map to see the city.',
    padText: 'The blue line leads on. [[key:map]] shows the whole map.',
  },
  {
    id: 't-event',
    goal: 'event',
    text: 'Follow the blue line and press [[key:interact]] at the marker.',
    touchText: 'Follow the blue line. Tap the button at the marker.',
    padText: 'Follow the blue line and press [[key:interact]] at the marker.',
  },
  {
    id: 't-bank',
    goal: 'bank',
    text: 'Drive into a garage, the house icon on your map.',
    touchText: 'Drive into a garage, the house icon on your map.',
    padText: 'Drive into a garage, the house icon on your map.',
  },
  {
    id: 't-escape',
    goal: 'escape',
    text: 'Turn corners to get out of sight, then stay hidden.',
    touchText: 'Turn corners to get out of sight, then stay hidden.',
    padText: 'Turn corners to get out of sight, then stay hidden.',
  },
];
