# Vendored source

Readers for the game's files and for recordings, copied from osrs.world, which is
built on [rs-map-viewer](https://github.com/dennisdev/rs-map-viewer) by dennisdev
(BSD 2-Clause, see [LICENSE](LICENSE)). Only the files the exporter needs are here.

Changed since:

- `rs/config/loctype/LocType.ts`: reads opcodes 97 and 98, which hold what an
  object turns into with 24-bit ids. Without them such objects have no model.
- `rs/config/objtype/ObjType.ts`: skips opcodes 160, 161 and 251, which made the
  rest of an item unreadable.
- `mapviewer/replay/Recording.ts`, `RecordingReader.ts`: also read the icons over
  heads, the health bar of a boss, and the settings that change hitsplats.
