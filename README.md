# Embertide for Blender

A Blender add-on that opens recordings of Old School RuneScape made with the
[3D Replay Recorder](https://github.com/Zoinkwiz/3d-recorder) (Embertide) RuneLite
plugin, as scenes that are ready to render or edit.

A recording only says what happened: who stood where, playing which animation. The
add-on adds the models, textures, map and animations from the game's own files, which
RuneLite already keeps on your computer.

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

| Option       | What it does                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------- |
| Area         | Imports all of the recording, or one part of it. A new part starts wherever the player went somewhere far away |
| Game Shading | Looks as in the game, instead of being lit by Blender                                                          |
| Sun Strength | Strength of the sun lamp                                                                                       |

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

## Limits

- Playback in the viewport can be slower than real time on a slow computer. Hiding the
  Effects and Projectiles collections helps. Renders aren't affected.
- Newer, skeletal animations aren't mixed with running: the legs follow the animation.
- Sound, the chatbox and the other panels of the interface are left out. What the
  recording says about events is in the timeline markers.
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

`out/` is ignored by git, for recordings, scenes and renders.

## Licence

[BSD 2-Clause](LICENSE). The code in `exporter/vendor/` is based on
[rs-map-viewer](https://github.com/dennisdev/rs-map-viewer) by dennisdev, also
[BSD 2-Clause](exporter/vendor/LICENSE).

Old School RuneScape and its models, textures and animations belong to Jagex. None are in
this repository, but the scenes you make contain them. This project isn't affiliated with
Jagex, RuneLite or Embertide.
