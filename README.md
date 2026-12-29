# OSRS Blender Toolkit

A Blender add-on to make scenes of Old School RuneScape. It takes the models, textures, maps,
animations and sounds from the game's own files, which RuneLite already keeps on your
computer.

- **Catalogue.** Import any NPC, object, item, effect, interface, texture or sound.
- **Scenarios.** Open any place in the world, put characters in it, and tell them what to do.
  They go about it by the rules of the game, unless you say otherwise.
- **Recordings.** Open what you recorded with the
  [3D Replay Recorder](https://github.com/Zoinkwiz/3d-recorder) (Embertide) RuneLite plugin,
  as scenes that are ready to render, edit or add to. A recording only says who stood where,
  playing which animation. The add-on adds the rest.

The first two work without a recording.

## What you get from a recording

- The map with its textures, and scenery that moves or changes, like doors, trees and
  the floor of a fight. Upper floors are in collections of their own, easy to hide.
- Players, NPCs, projectiles, effects and items on the ground.
- Hitsplats, health bars, prayer and skull icons, overhead text and the health bar of a
  boss, with the game's own sprites and letters.
- An armature for everything that moves, with each of the game's animations as an
  action and what was played laid out as NLA strips. Attacking or eating while running is
  one action, mixed as the game does.
- The camera of the player, zoom included, and one that follows the player.
- Sound effects in the sequencer, as loud as where the player stood, and the music of the
  places they were in.
- A sun, the recorded sky colour, and a marker on the timeline for every event.
- One Blender scene for each part of the world the recording visits.

Scenes run at 50 frames a second, as a frame is a tick of the game client.

## Install

You need:

- Blender 5.0 or newer (tested with 5.3)
- [Node.js](https://nodejs.org) 20 or newer, which reads the recording and game files
- RuneLite, started at least once, for the game files

Download `osrs_blender_toolkit-<version>.zip` from the
[releases](https://github.com/AntonyGarand/osrs-blender-toolkit/releases), and drag it into
Blender, or use _Edit > Preferences > Add-ons > Install from Disk_.

To build it yourself, which leaves it in `dist/`:

```sh
npm install
npm run build
```

The add-on's preferences have the locations of the game cache and Node.js, in case it
doesn't find them.

## Use

Drag a recording (`.e4d`) onto the 3D viewport, or choose _File > Import > Embertide
Recording (.e4d)_. A recording of a few minutes takes around ten seconds.

| Option        | What it does                                                                                                   |
| ------------- | -------------------------------------------------------------------------------------------------------------- |
| Area          | Imports all of the recording, or one part of it. A new part starts wherever the player went somewhere far away |
| Game Shading  | Looks as in the game, instead of being lit by Blender                                                          |
| Sun Strength  | Strength of the sun lamp                                                                                       |
| Sound Effects | Adds the sounds that were recorded to the sequencer                                                            |
| Music         | Adds the music of the places the player was in                                                                 |

To switch looks later, change the _Game shading_ value in the `OSRS Look` node group.
It counts for every material: 0 is lit by Blender, 1 as in the game.

To keep playback fast, scenery that stays as it is gets joined: everything with the same
name on the same floor is one object. To move or hide one piece of it, go to Edit Mode, press
`L` with the mouse over it, and separate it with `P`. What is see-through is joined in
squares of 4 by 4 tiles instead, as Blender couldn't draw it in the right order otherwise.

Hitsplats and the like are in the Overlays collection. They turn to the active camera,
whichever that is, and are as big on the screen as in the game. As the game doesn't make
them bigger for a bigger window, they can be small: change the _Overlay size_ value in the
`OSRS Overlay` node group to make all of them bigger.

### Catalogue

Press `N` in the 3D viewport and open the _RuneScape_ tab. Choose a kind, search by name or
ID, and import what you find at the 3D cursor. The first time takes some seconds, to list
what is in the game's files.

- **NPCs, scenery, items and effects** come with the animations you tick. A star marks those
  they have by themselves, like standing and walking. The others were made for the same
  skeleton, so attacks and deaths are there too. Select what you imported and click one
  under _Animations_ to play it, with its sounds.
- **Models** are the parts that all of those are made of, with nothing changed about their
  colours. They have no names, so they are listed by what they are part of.
- **Interfaces** open as for a new player. Each of their components is an object with the
  name that the game's makers gave it, so parts are easy to move, hide or animate.
- **Sprites and textures** are flat pictures. All pictures of a set are next to each other.
- **Sound effects, music and jingles** go to the sequencer, at the current frame.

_Colors_ lists the colours of the model you selected, to replace any of them. It works for all
that has the game's colours, but characters of a scenario have theirs under _Look_.

The names of most things are those the makers use, like `dragon_attack`. Only NPCs, scenery,
items and music also have the names players know.

### Scenarios

Scenarios are made in the _RS Scenario_ tab, next to that of the catalogue.

**Map.** Find a place in the catalogue, like Varrock, and open it. _New Map_ makes one around
any tile, or an empty floor. _Highest Floor_ hides roofs while you work, and _Obstacles_
shows where nobody can walk.

- _Take Out of the Map_ makes the tree, wall or door you click an object of its own, to
  move, turn or delete. _Place on the Map_ in the catalogue adds new ones.
- Characters walk around what you put there, and through where something was. _Snap to
  Tiles_ puts objects where the game could have them.

**Recordings.** A scene that was recorded has a map as well, so you can add characters to it, and
use what is there. They can't fight or follow who was recorded, as nothing changes what those
do. Everything keeps its place in time, so the frame rate only makes all of it faster or slower.

**Characters.** Add a player or an NPC with a click on the tile where they start. Players
wear and hold what you list. The ring at their feet is their handle: move and turn that to
have them start elsewhere. Clicking the character selects it.

_Add the NPCs of This Place_ puts them where the game has them, according to the wiki, and lets
them walk around as they do there.

**Interact.** With a character selected, press _Interact_ and click an object or someone else. You
get the menu that the game has for it, like _Open_, _Chop down_ or _Talk-to_, and what you choose
becomes a step: they walk up to it, do it, and it changes. A door opens with its other half, a
tree leaves a stump, and what is said shows in a dialogue box with the head of who says it.

The game's files have the menus, but not what comes of them, as only its servers know that. The
add-on tells it from the names of objects, and turns doors it isn't sure about. What it gets
wrong can be changed in the step: the animation, what the object turns into, and for how long.

**Steps.** Each step is something that a character does: walk, attack, say something, play an
animation, cast a spell, open a door and so on. By default it starts when their last step
is done. It can also start with or after the step above it, whoever does that, or at a set
tick. Selecting a step shows the moment that it starts.

After every change the scenario is played again, which takes some seconds. Turn off the button
next to _Update_ to do that by hand.

By default the rules of the game count:

- Everything happens on tiles, and in ticks of 0.6 seconds. Characters find their own way
  around walls and water. NPCs don't, so they can get stuck behind things.
- Weapons and spells have their own animations, range and speed, and arrows and spells take
  longer to hit from farther away. Damage depends on levels and gear, with luck from the
  _Seed_. Who gets attacked fights back, and dies without hitpoints.

There is a way out of each of them:

- A step can _Ignore the Rules_: it goes in a straight line, at any speed, and starts at any
  moment.
- An animation can start at any of its frames, or stop there for a pose.
- _Out of Step_ keeps characters that stand the same way from moving like one.
- An attack can have its own damage, animation and projectile. How a character stands,
  walks, blocks and dies can be chosen as well, and so can the colours of their model.
- _Stand Anywhere_ leaves a handle where you put it. Resize or animate it, and the character
  does all of their steps along with that.
- _Turn into Ordinary Objects_ takes a character out of the scenario with all of their
  keyframes, to change in any way you like.

What a scenario makes is replaced when it is played again, so changes to that get lost. The
map, handles, cameras and all that you add stay. To have something go along with a
character, like a light, parent it to their _body_ in the Characters collection.

## Limits

- Scenarios leave out prayers, potions and special attacks. Of weapons with animations or
  effects of their own, the best known are there; others are used like those of their kind. The game keeps how NPCs fight
  to its servers: their animations and sounds are found by their names, and they only fight
  up close. Choose others under _Fighting_, or give an attack a projectile.
- Playback in the viewport can be slower than real time on a slow computer. Hiding the
  Effects and Projectiles collections helps. Renders aren't affected.
- Newer, skeletal animations aren't mixed with running: the legs follow the animation.
- The chatbox and the other panels of the interface are left out of recordings. What the
  recording says about events is in the timeline markers.
- A recording doesn't have the music. It is worked out from where the player was, so it can
  be another track than what they heard.
- Interfaces lack what the server puts in them. Some are empty without that, like the
  inventory and the boxes of dialogues, and can't be imported. Scenarios fill those boxes.
- A recording doesn't tell which style of health bar an actor has, so all are green and
  red. The health bar of a boss is laid out much like the game's, but isn't a copy.
- The game files have to be about as new as the recording. Models that are missing are
  skipped, and named in Blender's console.
- Objects that look different for each player, depending on quests and the like, show
  as they do for a new account.

## How it works

`exporter/` is TypeScript that reads the recording and the game's files, and writes the
scene as JSON with a binary file for the big arrays. `npm run build` bundles it into the
add-on. `addon/` is the Python that runs it and builds the scene.

A scenario is played in `exporter/src/stage/`: a small version of the game's server decides
what happens in each tick, and one of its client how that looks. The result is written like
a recording, so it goes the same way from there. `addon/stage/` has the panels.

The game animates by moving, turning and stretching groups of vertices. Each group
becomes a bone. Stretching something turned skews it, which a bone can't do, so such
groups get a second bone.

The game plays its music from notes, with instruments made of short recordings. The
exporter does the same, and writes WAV files, which end up in the blend file.

Most interfaces are empty in the game's files, and filled by scripts when they open. The
exporter runs those scripts, with answers as for a new account, and draws the result.

`exporter/vendor/` holds the readers for the game's files, see its
[README](exporter/vendor/README.md).

## Develop

```sh
npm run check    # types
npm test         # unit tests
npm run lint     # style, needs uv (https://docs.astral.sh/uv) for the Python
npm run format   # fixes most of what lint finds
npm run test:blender -- recording.e4d --blender <path to blender>
npm run test:stage -- --blender <path to blender>
```

`test:blender` builds a recording in Blender, and compares the vertices of every rig, and
of all there is at moments throughout the recording, with where the game's own code
puts them. It also checks where overlays are on the screen. `--save <directory>` keeps
the scenes. `test:stage` makes scenarios with the buttons of the add-on, and checks what
comes of them. Both need the game's files.

`--recording <file.e4d>` adds a check of characters in a recording.

`node scripts/update-data.mjs` downloads the names, the areas of the music and the places of
NPCs again, after an update of the game. See [exporter/data](exporter/data/README.md).

`out/` is ignored by git, for recordings, scenes and renders.

## Licence

[BSD 2-Clause](LICENSE). The code in `exporter/vendor/` is based on
[rs-map-viewer](https://github.com/dennisdev/rs-map-viewer) by dennisdev and, for sound,
[xrsps-typescript](https://github.com/xrsps/xrsps-typescript), both also BSD 2-Clause: see
its [README](exporter/vendor/README.md).

Where music plays and where NPCs are comes from the
[Old School RuneScape Wiki](https://oldschool.runescape.wiki), the latter by way of
[parsed-osrs](https://github.com/Flipping-Utilities/parsed-osrs). Those files,
`exporter/data/musicAreas.json` and `spawns.json`, are under
[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/), which doesn't allow
commercial use. They are also in the add-on.

Making scenarios was inspired by [Creator's Kit](https://github.com/ScreteMonge/creators-kit),
a RuneLite plugin by ScreteMonge.

Old School RuneScape and its models, textures, animations, sounds and music belong to
Jagex. None are in
this repository, but the scenes you make contain them. This project isn't affiliated with
Jagex, RuneLite or Embertide.
