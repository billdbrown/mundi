# Hex view assets

Everything here is CC0 (public domain): no attribution is required, but sources are recorded so
the licence can be checked. Licences verified at download time, 2026-11-04.

| File | Source | Licence |
|---|---|---|
| grass.jpg | ambientCG Grass004, Color map (1K, resized to 512): https://ambientcg.com/view?id=Grass004 | CC0 1.0 (https://ambientcg.com/license) |
| ground.jpg | ambientCG Ground037, Color map (1K, resized to 512): https://ambientcg.com/view?id=Ground037 | CC0 1.0 |
| rock.jpg | ambientCG Rock030, Color map (1K, resized to 512): https://ambientcg.com/view?id=Rock030 | CC0 1.0 |
| plants.bin, plants.json | Quaternius "Ultimate Nature" pack: trees, bushes, cacti, rocks, grass, plants (converted and simplified by `scripts/plantpack.mjs`; colours reassigned). https://quaternius.com/packs/ultimatenature.html | CC0 1.0 (pack page; Quaternius FAQ: "All models are under the CC0 License"). Checked 2026-11-04 |
| houses.bin, houses.json | Quaternius "Medieval Village" pack (houses, inn, bell tower, workshops, mill; props: well, market stands, bench, cart, barrel, crate, bags, hay, fence) https://quaternius.com/packs/medievalvillage.html and "Ultimate Fantasy RTS" pack (First and Second Age houses, markets, town centres, temples, windmills, stores; logs) https://quaternius.com/packs/ultimatefantasyrts.html. Converted, simplified and recoloured by `scripts/housepack.mjs`. | CC0 1.0 (pack pages; Quaternius FAQ: "All models are under the CC0 License"). Checked 2026-11-04 |
| houses.bin (2026-11-08 additions) | Town themes: Quaternius "Medieval Village" House_3, House_4 (flat-roofed, for dry country) and House_1, House_2 again for the coast; "Ultimate Fantasy RTS" ports, storehouse, First Age market, Second Age temple (coast and desert landmarks), First Age houses again with snow on the roofs (made by `scripts/housepack.mjs`); "Survival" pack Tent https://quaternius.com/packs/survival.html. From the local CC0 library (`C:/Users/Bill/assets/cc0`, gathered 2026-11-04). | CC0 1.0 (pack pages; Quaternius FAQ: "All models are under the CC0 License") |
| grass.glb | The grass kit (2026-12-06): 14 clumps (meadow, flowers, prairie, prairie seed heads, tussock, reeds, reed leaves; LOD0 and LOD1) and their 2048 px WebP atlas, made procedurally for Mundi in obsidian-katana `flora/grass/` (`build.py`, `kit.py`). No third-party content: reference photos there were only looked at (its ATTRIBUTION.md). | Mundi's own (MIT) |
| brush.glb | The bushes-and-brush kit (2026-12-06, stage 2b): eight shrubs (evergreen, sage, heath, broom, thorn, dead brush, bracken, berry), picked seeds at LOD0-2, and their WebP atlas, made procedurally for Mundi in obsidian-katana `flora/brush/` (`build.py`, `game.py`, `kit.py`). No third-party content (its ATTRIBUTION.md: references were only looked at). | Mundi's own (MIT) |
