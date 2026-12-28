# Data

What the game's files on disk leave out, downloaded by `node scripts/update-data.mjs`:

- `names.json`: the names Jagex gives to NPCs, animations, sprites, sounds and the like,
  by id. From [assets.osrs.cloud](https://assets.osrs.cloud), which reads them from the
  files that the game's servers offer.
- `musicAreas.json`: where each track of the music plays. From the maps of the
  [Old School RuneScape Wiki](https://oldschool.runescape.wiki), under
  [CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/).
- `spawns.json`: where NPCs are. Each row is the ID of one, and then x, y and plane of every
  place it is at. From the same wiki, under the same licence, as read by
  [parsed-osrs](https://github.com/Flipping-Utilities/parsed-osrs).

A name makes the script download only that file, and `--parsed-osrs <directory>` uses a copy
of that repository.
