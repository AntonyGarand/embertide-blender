# Embertide for Blender

A Blender add-on that opens recordings of Old School RuneScape made with the
[3D Replay Recorder](https://github.com/Zoinkwiz/3d-recorder) (Embertide) RuneLite
plugin, as scenes that are ready to render or edit.

A recording only says what happened: who stood where, playing which animation. The
add-on adds the models, textures, map, animations and sounds from the game's own files,
which RuneLite already keeps on your computer.

It also has a catalogue of those files, to import any NPC, object, item, effect,
interface, texture or sound without a recording.

## What you get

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

Build the add-on:

```sh
npm install
npm run build
```

Then drag `dist/embertide_blender-<version>.zip` into Blender, or use
_Edit > Preferences > Add-ons > Install from Disk_.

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
- **Interfaces** open as for a new player. Each of their components is an object with the
  name that the game's makers gave it, so parts are easy to move, hide or animate.
- **Sprites and textures** are flat pictures. All pictures of a set are next to each other.
- **Sound effects, music and jingles** go to the sequencer, at the current frame.

The names of most things are those the makers use, like `dragon_attack`. Only NPCs, scenery,
items and music also have the names players know.

## Limits

- Playback in the viewport can be slower than real time on a slow computer. Hiding the
  Effects and Projectiles collections helps. Renders aren't affected.
- Newer, skeletal animations aren't mixed with running: the legs follow the animation.
- The chatbox and the other panels of the interface are left out of recordings. What the
  recording says about events is in the timeline markers.
- A recording doesn't have the music. It is worked out from where the player was, so it can
  be another track than what they heard.
- Interfaces lack what the server puts in them. Some are empty without that, like the
  inventory and the boxes of dialogues, and can't be imported.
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
```

The last one builds a recording in Blender, and compares the vertices of every rig, and
of all there is at moments throughout the recording, with where the game's own code
puts them. It also checks where overlays are on the screen. `--save <directory>` keeps
the scenes.

`node scripts/update-data.mjs` downloads the names and the areas of the music again, after
an update of the game. See [exporter/data](exporter/data/README.md).

`out/` is ignored by git, for recordings, scenes and renders.

## Licence

[BSD 2-Clause](LICENSE). The code in `exporter/vendor/` is based on
[rs-map-viewer](https://github.com/dennisdev/rs-map-viewer) by dennisdev and, for sound,
[xrsps-typescript](https://github.com/xrsps/xrsps-typescript), both also BSD 2-Clause: see
its [README](exporter/vendor/README.md).

Where music plays comes from the [Old School RuneScape Wiki](https://oldschool.runescape.wiki).
That file, `exporter/data/musicAreas.json`, is under
[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/), which doesn't allow
commercial use. It is also in the add-on that you build.

Old School RuneScape and its models, textures, animations, sounds and music belong to
Jagex. None are in
this repository, but the scenes you make contain them. This project isn't affiliated with
Jagex, RuneLite or Embertide.
