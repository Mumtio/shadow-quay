# Shadow Quay

A daily shadow-casting puzzle for Reddit, built on Devvit Web.

Somewhere on a quiet harbour, four floodlights throw four shadows of a solid that
nobody gets to see. Your job is to stack boxes on the quay until **your** shadows
match all four silhouettes exactly.

You never get to watch your own shadows land. The walls show only what the light
wants; whether you have matched it is something you find out by pressing Submit.

Everyone on Reddit gets the same sketch each day. Finishing it is the easy part —
the game is finishing it in as few boxes as possible.

---

## How to play

1. **Tap the deck** to stack a box. Every box must rest on the deck or touch another box.
2. **Fill the dark silhouette on all four walls** — green, orange, blue and violet.
   No gaps, and no shadow falling anywhere the silhouette does not want one.
3. **You cannot see your own shadows.** Work out where the boxes go, then commit.
4. **Turn the quay** with the two rotate buttons, with Q and E, or by dragging. **Pinch**
   or scroll to zoom. The wall nearest the camera fades away so you can see past it.
5. Press **Submit**. If it is wrong, you are told which walls do not match — nothing more.
   The clock keeps running until you get it.

**Look** mode (the third toolbar button, or `C`) makes dragging turn the quay and nothing
else, so a stray finger cannot drop a box. It exists mainly for phones: drags that start
within 26px of either screen edge are ignored outright, because in the Reddit app that
strip belongs to the system back gesture and fighting it only loses.

Once the shadows line up the toolbar drops everything that places a box and leaves only the
camera, because there is nothing left to build — **Admire it** closes the scorecard and
hands you the quay to look at, and **Scorecard** brings the card back.

Barrels and birdhouses are boxes that are **already placed** — they count toward the
sculpture and cannot be removed. Ponds, parked cars and stone pillars are **in the way**;
nothing can be built through them.

### Scoring

There is always a way through, so nobody gets stuck: if you place a box everywhere that
casts no wrong shadow, you will finish. But that is the slow, heavy way.

| Result | Meaning |
| --- | --- |
| **Masterwork** | Fewer boxes than par — better than the harbour's own drawing |
| **Shipshape** | Exactly par |
| **Shadows aligned** | Solved, with boxes to spare |

Par is the leanest solution the generator could find for that day — so the question the
title screen actually asks is *can you recreate the object in par blocks or fewer?* Beating
it is possible and is the whole point of coming back.

Solving the day's sketch extends your **streak**, which shows up as user flair in the
subreddit. The result card lists the day's leanest builds, so the competition is public.

### Your scorecard

When the shadows line up, the card shows a portrait of **what you actually built** — not a
drawing of it, a photograph. The quay is hidden for one frame and the renderer run again
with the frustum pulled in around the solid, which leaves the boxes alone on a transparent
background with the real cel shading, the real ink outlines and the camera angle you left
it at. The frame is then trimmed to whatever has paint on it.

A player returning to a day they already solved has no build standing on the board, so
there is nothing to photograph; they get a painted isometric instead, drawn on a 2D canvas
in the same three-tone style.

---

## Build your own

**Build a sketch of your own**, under BEGIN on the title screen, hands the quay over to a
builder. Pick a board (3x3x3 up to 6x6x6) and a scene, then stack blocks into any shape you
like. The walls are no longer a target to match — they show, live, the shadows your solid is
casting. You are drawing four silhouettes by stacking.

Press **Publish** and the app posts it to the subreddit as its own playable post. The solid
rides inside that post's data, so a hand-made sketch needs no storage of its own and keeps
working as long as the post does. Par is worked out the same way the dailies get theirs: the
server prunes your solid down to the leanest build that still casts the same four shadows,
which is often fewer blocks than you used — and that is the number everyone else is chasing.

Custom sketches never touch anybody's streak, and each one keeps its own leaderboard.

## Challenges

When the shadows line up, **Put this build up as a challenge** turns your score into its
own post, from your account. The card in the feed asks the question outright — *"Can you
beat my 12 blocks score?"*, with the sketch, par and your time under it — and its
background is a photograph of your quay with the build still standing on it. Whoever opens
it gets your number across the title screen. The target becomes whichever is harder: par,
or one under what you managed.

A challenge keeps its own leaderboard and can never move anybody's streak, the challenger's
included, so the daily number stays the daily number.

## Post cards

Every post the app makes carries a **splash card**: the background, icon, heading, copy and
button that Reddit draws before anyone opens the post. It lives in the post's own data
under `devvit.splash`, so each card can say what *that* sketch is rather than what the app
is — the daily shows its name and par, a hand-made sketch shows its builder, a challenge
shows the score to beat.

The two backgrounds and the icon are screenshots of the real quay with the interface hidden
(`npm run splash`), so the card cannot drift away from what the game actually looks like.

## Scenes

The quay comes in two weathers. Everything a scene touches is a colour: the sky behind the
canvas, the four bands of the water shader, the stone, the ink the outline pass draws with,
the interface, and which set of props the scenery builder reaches for. No geometry is
duplicated between them.

| Scene | |
| --- | --- |
| **Harbour** | Low sun, cold water, gulls, utility poles and a blue-hulled boat |
| **Blossom** | A warm pink pond, cherry trees, paper lanterns strung between timber masts, and petals falling |

A scene belongs to a *level*, not to a player: the dailies are always the harbour, and a
hand-made sketch is set in whatever its builder chose. Nobody picks a mood mid-puzzle.

---

## Why it works as a daily

- **One sketch per calendar day**, derived purely from the UTC date, so every player
  everywhere sees the same puzzle and can compare scores honestly.
- **The week has a rhythm.** Monday and Tuesday are quick 4x4x4 sketches; midweek through
  Saturday is 5x5x5; Sunday is one big 6x6x6.
- **Old posts stay playable.** Each post pins its own date, so the archive still works —
  but only today's sketch can extend a streak.
- **Fresh clutter every day.** Ponds, cars, pillars and gulls are placed where no solution
  could ever want them, so they add character and prune the search without ever being unfair.

## In a feed

A Reddit feed keeps several posts alive at once, which is how two quays end up playing over
each other. Two things stop that:

- **Nothing makes a sound until BEGIN.** A post sitting in the feed has no audio context at
  all, so it cannot be heard however far it has scrolled.
- **BEGIN asks for expanded mode**, Devvit's larger modal presentation, so the game you
  entered is the game you are looking at. It needs the real gesture that asked for it, and
  does nothing outside a Devvit post, which is what the local harness wants.

Behind both, the harbour sleeps on anything that means *this is no longer the thing you are
looking at*: window blur, page hide, the visibility event, and an `IntersectionObserver` on
the canvas — which is the one that catches a feed scrolling past an open post, because that
does not hide the document and so fires none of the others.

## Sound

Everything you hear is synthesised at runtime — no audio files ship with the app, so there
is nothing to download and no licensing to worry about.

- a four-piece jazz combo: upright bass walking quarter notes, a ride cymbal in swung
  eighths, a hat on two and four, and a Rhodes comping an eight-bar ii–V–I turnaround in C
- surf, as two layers of filtered noise breathing on mismatched swells
- gulls calling from somewhere off to one side, every ten to thirty seconds
- short dry taps for the interface, and a wooden knock when a box lands

Nothing is sequenced ahead of time. A lookahead scheduler wakes every 45ms, works out which
bars start inside the next fifth of a second, and books their notes directly on the audio
clock — the only clock steady enough to swing. `setTimeout` jitter never reaches the ear.
The Rhodes is one sine folded into another an octave-and-a-sixth above it, decaying in a
tenth of a second, which is the cheap trick that makes an electric piano sound struck. The
bass is a triangle through a filter that closes as the note dies. The reverb is a generated
impulse response rather than a recorded room.

Placing a box is two sounds at once: the knuckle of the impact, bandpassed so it reads as
wood rather than as a drum, and the body of the box ringing under it. Pitch creeps up with
the stack, but only a little — it is a sound effect, not a note.

Sound waits for a real gesture, as browsers require, and the note button mutes everything.

---

## Reddit integration

| Feature | How it shows up |
| --- | --- |
| Daily post | A cron task posts the day's sketch at 00:05 UTC |
| Post cards | Every post carries a splash card — background, icon, heading and button — naming that sketch |
| Comments | One tap posts your scorecard as an image comment from your account, falling back to a markdown card if the upload or the subreddit says no |
| Custom posts | Publishing from the builder creates a new playable post, from your account |
| Challenges | One tap turns your finished build into a post others open to beat |
| User flair | Your streak becomes `N-day streak` flair in the subreddit |
| Community stats | The day's five leanest builds, on the result card |
| Front door | A pinned hub post: today's sketch, the ones people are building, and the way in to everything else |
| Browse | Every sketch the community has, as a wall of photographs, from the front door |
| Starter sketches | Eight hand-carved levels a moderator can put up in one go, so a new community has something to play |
| Mod menu | **Post the Shadow Quay front door** pins the hub; **Post the eight starter sketches** seeds the community; **Post today's Shadow Quay** puts the sketch up on demand |
| Spam filter | Every post the app makes is checked once it is up and approved if the subreddit's filter grabbed it — and the builder is told either way |

### Posts that actually appear

A post submitted through an app is as liable to a subreddit's spam filter as one typed
into the box, and a filtered post is invisible everywhere except the mod queue. Reddit
returns the post either way, so from the builder's side a held post and a successful one
look identical — which is exactly what made "I posted it but it isn't in the feed" so hard
to pin down.

So the app goes and looks. It is a moderator where it is installed, so after every post it
fetches the post back, and approves it if the filter took it. The filter can also land a
moment *after* the post does, so it looks more than once. Whatever it finds is reported
back to whoever posted: either the usual confirmation, or a plain statement that the
filter is holding it and a mod has to let it through.

## The front door

One pinned post is the community's front door. It carries no sketch of its own — only
`hub` in its post data — so it asks the server what today is and what people have been
building every time somebody opens it. That is what lets a single pinned post still be
right tomorrow morning without anybody re-posting it.

It reads as today's challenge on the left, the sketches people actually play beside it,
and four ways on underneath: browse, random, create, how to play. The picks are ranked
by how often they have been opened, with the newest breaking a tie — which is also what
an empty board falls back to, since every count starts at zero.

Every card on it is a real photograph of the quay, not a diagram. Today's is the live
scene behind the card, read straight off the canvas. A community sketch's is taken once,
on the builder's own quay at the moment they publish, with the solid itself hidden — so
what the picture shows is the four walls wearing the silhouettes it casts, which is
exactly what the next person sees when they open it. Showing the solid would be handing
them the answer.

That picture is taken at publish time rather than on the hub for a reason worth
recording: putting other people's sketches on the quay one after another to photograph
them costs a scenery rebuild, a shadow map and four wall textures each, and enough of
that in a row will lose the WebGL context outright. One post, one photograph, stored.

Every photograph is framed the same way, because the camera is snapped home before the
shutter: the quay squared up at its default angle, the two far walls at full strength,
and the solid itself hidden. The walls are the point — they carry the silhouettes, which
are the puzzle — and a shot taken before they have faded in is a picture of an empty
deck. A sketch the server posted has no photograph at all when it goes up, so the first
person to open it sends one back (`/api/shot`), once, and the listing heals itself.

Sharing posts a **picture**, drawn on a canvas by the client and handed to the server,
which runs it through `media.upload` and posts a richtext comment with the image in it.
(Richtext, not markdown: Reddit comment markdown has no image syntax.)

The card is deliberately not the scorecard panel flattened. That panel has to carry
everything a player might want to know; a thing people scroll past has to carry one idea.
So the card is the sky the sketch was set under, the photographed build standing in the
middle of it, the number, the verdict as a pill, and one line of figures.

Whether Reddit's media service will accept a `data:` URI is the open question in all of
this — the API asks for something "fetch-able" and says nothing either way — so both places
it can fail have somewhere to fall through to. If the upload is refused, or if the
subreddit has image comments switched off, the comment goes up as a markdown card instead:
one emoji square per column of the deck, shaded by how many boxes are stacked in it, inside
a one-column table. The table is not decoration. Reddit folds single newlines together, so
the rows have to be cells of something to stay rows at all, and a code block — the obvious
answer — renders emoji in the monospace face and turns every square the same flat grey.

---

## Running it

### Prerequisites

- Node 22+
- The Devvit CLI: `npm install -g devvit`
- A test subreddit you moderate, with fewer than 200 members

### Local, without Reddit

The fastest way to iterate. A small harness serves the built client and stands in for the
Devvit server, using the **same** puzzle generator and the **same** verification, with an
in-memory store instead of Redis.

```bash
npm install
npm run build
npm run serve          # http://localhost:7337
```

Play any day's sketch with `?date=`:

```
http://localhost:7337/?date=2026-12-25
```

A post's data has no local equivalent, so the harness carries hand-made sketches and
challenges in the query string instead. Publishing either one from the game prints the link
that plays it, exactly as the real server hands back a post URL.

### On Reddit

```bash
devvit login           # opens a browser
npm run build
devvit playtest <your-test-subreddit>
```

`devvit playtest` reinstalls the app whenever you save, and streams logs.

To upload a private build for judging:

```bash
npm run upload         # builds, then devvit upload
```

The app name in `devvit.json` must be globally unique on Devvit. If `shadow-quay` is taken,
change `name` there and try again.

---

## Checks

```bash
npm run typecheck      # server + shared
npm run test:puzzle    # 400 days of generated puzzles
npm run smoke          # drives the real page in Chrome (needs `npm run serve` running)
npm run test:touch     # tap and pinch gestures
npm run test:camera    # Look mode, and that edge drags are left to the system
npm run test:builder   # carve a solid and publish it
npm run test:custom    # play a published sketch, solve it, share the card
npm run test:challenge # solve, post a challenge, open it and read it back
npm run test:shot      # the listing photograph has its walls, taken at the worst moment
npm run test:audio     # proves the synth actually makes a sound
```

`test:puzzle` is the one that matters. It generates 400 consecutive days and asserts the
properties the game depends on:

- every day is **solvable by the beginner strategy** (0 failures across 400 days)
- silhouette density stays in a band where the puzzle has room to be interesting
- no pre-placed anchor ever lands inside a blocker
- par stays in a bite-sized range (currently 5–18 boxes)

It also reports *greedy minus par* — how many boxes the lazy strategy wastes. The median is
around 21, which is the gap skill plays in.

`smoke` loads the page in headless Chrome, plays a full puzzle through the game's own debug
hook, submits it, and fails loudly on any console error or layout overflow. It checks the
phone viewport too.

`test:touch` drives real multi-touch through the Chrome DevTools Protocol and asserts the
three things that are easy to break at once: a one-finger tap still places a box, a
two-finger pinch zooms within its clamp, and a pinch never places a box by accident.

`test:camera` drives real touch drags and asserts the three things the Reddit app makes
easy to break: a drag starting in the system gesture strip turns nothing and places nothing,
a drag starting inside still turns the quay, and Look mode turns the quay without placing.

`test:builder` and `test:custom` run the whole hand-made-level loop: carve a solid, publish
it, open the post that comes back, solve it, and share the card. `test:challenge` does the
same for challenges: solve a daily, post the build, then open that post and check it reads
as somebody's score rather than as another copy of the daily.

`test:shot` guards the listing photographs. Everything on the quay arrives by animation
and the walls arrive last, so a picture taken on a timer can catch open water with no
walls in it — which is the one thing the picture is for. The test photographs the quay a
tenth of a second after the page is up, photographs it again once the arrival has long
finished, and insists the two are the same picture.

`test:audio` puts an analyser on the master bus and measures what actually comes out.
Headless Chrome has no speakers but still renders the graph, so this catches a synth that
builds a correct-looking node tree and emits silence. It checks the ambience, every one-shot
effect, and that muting really does silence the output.

---

## How it is put together

```
devvit.json              app config: entrypoint, permissions, cron, menu
src/
  shared/puzzle.ts       the daily generator, hand-made levels, the verifier,
                         and the markdown of the shared card (runs on both sides)
  server/index.ts        API, Redis, streaks, posting, comments, custom levels
  client/
    index.html           the page
    style.css            all of the styling, themed entirely through custom properties
    game.js              three.js renderer, scenes, input, the builder, HUD, game loop
    audio.js             the jazz combo, sea, gulls and interface sounds
    fonts/               self-hosted Zen Kaku Gothic New (OFL), latin subset
    public/              splash art for the post cards, rendered by `npm run splash`
scripts/
  dev-server.mjs         local harness
  puzzle-check.ts        400-day generator audit
  smoke-test.mjs         headless browser play-through
  touch-test.mjs         multi-touch gesture checks
  camera-test.mjs        Look mode and the screen-edge gesture guard
  builder-test.mjs       carve a solid and publish it
  custom-test.mjs        play a published sketch end to end
  challenge-test.mjs     post a challenge and open it
  shot-test.mjs          the listing photograph shows the walls, however early it is taken
  make-splash.mjs        renders the post-card art out of the running game
  audio-test.mjs         measures real output level on the master bus
```

### The generator

For a given date it seeds a PRNG from the date string, grows a connected solid that stands
on the deck, and takes its four wall projections. It then **prunes** the solid in
several random orders — removing any box the silhouettes do not need, while keeping the
result buildable — and keeps the leanest result it finds. That size, minus the pre-placed
anchors, is par.

Because the original solid is always a valid answer, and because pruning only ever removes
redundancy, **a buildable solution is guaranteed to exist every single day**.

### Why par, and not just "solve it"

Orthogonal shadows do not pin down a unique solid — filling every cell that is consistent
with all four silhouettes always works. (Opposite walls see mirror images of the same view,
so the four walls carry two independent constraints, exactly as four real floodlights would.)
That makes plain matching a poor puzzle and a great on-ramp: beginners cannot fail. Making
the *box count* the score turns the same board into a genuine optimisation problem with a
clean, comparable daily number, the way a guess count does for word games.

Hiding your own shadows is what gives the build its tension. Without feedback you have to
hold the solid in your head, and Submit becomes a real commitment rather than a formality.

### Verification

The client checks the win locally so the celebration is instant, then posts the build to
`/api/solve`. The server re-derives the day's puzzle from the date and re-checks everything
itself — bounds, blockers, anchors, deck-connectivity and all four silhouettes — before any
score, streak or leaderboard entry is written. The client is never trusted.

---

## Credits

Built for Reddit's Game of the Day Hackathon, 2026.

Type is [Zen Kaku Gothic New](https://fonts.google.com/specimen/Zen+Kaku+Gothic+New) by
Yoshimichi Ohira, under the SIL Open Font License, bundled here as a latin subset.
3D by [three.js](https://threejs.org) (MIT). All music and sound is synthesised by the app
itself. Everything else is original work.
