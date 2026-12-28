# Vendored source

Readers for the game's files and for recordings, copied from osrs.world, which is
built on [rs-map-viewer](https://github.com/dennisdev/rs-map-viewer) by dennisdev
(BSD 2-Clause, see [LICENSE](LICENSE)). Only the files the exporter needs are here.

Changed since:

- `rs/config/loctype/LocType.ts`: reads opcodes 97 and 98, which hold what an
  object turns into with 24-bit ids. Without them such objects have no model.
- `rs/config/objtype/ObjType.ts`: skips opcodes 160, 161 and 251, which made the
  rest of an item unreadable, and keeps the category of an item.
- `rs/config/npctype/NpcType.ts`: keeps the combat levels.
- `rs/scene/SceneBuilder.ts`: blocks the right floor tiles on maps that don't start at the
  corner of a map square.
- `mapviewer/replay/Recording.ts`, `RecordingReader.ts`: also read the icons over
  heads, the health bar of a boss, the settings that change hitsplats, and sounds. For
  scenarios, an actor can have several effects at once, and start in the middle of a pose.
- `mapviewer/replay/SceneRegion.ts`: tells where a tile of an instance is on the real map.
- `rs/io/ByteBuffer.ts`: reads numbers of any length, in both of the orders the game has.
- `rs/compression/Bzip2.ts`, `Gzip.ts`: use `exporter/src/bzip2.ts`, which is faster, and
  Node.js in place of packages.

## Sound

`rs/audio/` reads and plays sound effects and music. It is copied from
[xrsps-typescript](https://github.com/xrsps/xrsps-typescript) at commit
`c9015eeeb275856a16263d4d7dbc99e375b76508` (BSD 2-Clause, see
[LICENSE-xrsps](LICENSE-xrsps)). Changed since:

- Imports have the paths of this repository, and `MusicPatch.tryLoad` is gone.
- `MusicPatch.ts`, `MusicTrack.ts`: pass their data on as signed bytes, as the `ByteBuffer`
  here wants.
- `vorbis/VorbisSample.ts`: what all samples share is in a class, `VorbisSetup`, instead of
  in global variables, and samples come out as floating-point numbers.

The numbers of the instructions in `exporter/src/interfaces/`, and what many of them do,
were also learned from that project.
