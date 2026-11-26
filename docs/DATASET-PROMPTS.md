# Kathavani Warli LoRA — Dataset Prompt Pack (warli-v1)

Goal: 56 images in ONE consistent style (the Shiva–Parvati image is the gold standard).
Save everything to `D:\kathavani-fyp\datasets\warli-v1\`.

---

## Step 1 — Set up the ChatGPT project (5 min)
ChatGPT Desktop → **Projects → New project → "Kathavani Warli Dataset"**.

**Add files (style references):** the Shiva–Parvati image, grandparents scene, tea-stall scene, Yudhishthira-dog scene, and the two animal grids.

**Project instructions** (paste exactly):
```
STYLE (always): the exact Warli style of the attached reference images, especially the Shiva–Parvati painting. Only cream-white paint on a red mud wall (#A8200F) with rough wall texture and slightly speckled, hand-painted brush strokes. Figures are geometric: round heads in profile with one eye, a nose and a small mouth line; two triangles for the torso; thin stick limbs with simple hands and feet; bangles, necklaces, earrings as small white lines and dots. Clothing and objects decorated with bands of triangles, zig-zags, dots and lines. Flat: no shading, no gradients, no 3D, no other colours.
NEVER: no border bands, no frame, no text, no letters, no watermark.
FIGURE MODE: exactly one subject, full body visible, centred, a short white ground line under the feet with 1–2 small grass tufts, lots of empty wall around it. Square image.
PAIR MODE: exactly two figures interacting, full bodies, short ground line, maybe one small plant; no other scenery. Landscape 3:2.
SCENE MODE: a full composed scene like the Shiva–Parvati reference. Landscape 16:9.
Vary which way figures face (left or right) unless I say.
```

## Step 2 — Generate (one prompt per message, wait, download, next)
- Use **one chat per section** (A, B, C…). If a chat gets slow or drifts, start a new chat in the same project.
- Download the full-size image and save it with the name shown.

## Step 3 — Check every image before saving (reject and regenerate if any is true)
- ❌ border band, frame, text or letters
- ❌ any colour other than cream-white on red; shading, gradients, glossy or 3D look
- ❌ cut-off heads/feet, melted or extra limbs, garbled hands
- ❌ looks different in style from the Shiva image (thin cartoon lines, realistic faces, etc.)
Fix prompt if it drifts: *"Closer to the Shiva–Parvati reference style: geometric triangle torso, profile face, white paint only, no border."*

## Step 4 — Before doing all 56
Make the first 6 (A1, A2, A8, B1, C1, D2) and send them to Claude for a consistency check.

---

## A. Single humans — FIGURE MODE (20)
| # | Save as | Prompt |
|---|---|---|
| A1 | `human-01-king-standing.png` | FIGURE MODE: a king standing tall, tall crown, holding a sceptre, long patterned robe. |
| A2 | `human-02-king-throne.png` | FIGURE MODE: a king seated on a low patterned throne, right hand raised in blessing. |
| A3 | `human-03-queen.png` | FIGURE MODE: a queen standing gracefully in a patterned sari with a veil, holding a lotus. |
| A4 | `human-04-sage-walking.png` | FIGURE MODE: an old sage with a long beard and hair bun, walking with a tall staff. |
| A5 | `human-05-sage-meditating.png` | FIGURE MODE: a sage sitting cross-legged, eyes closed, hands on knees, meditating. |
| A6 | `human-06-warrior-mace.png` | FIGURE MODE: a broad, strong warrior in a wide stance, a heavy mace resting on his shoulder. |
| A7 | `human-07-drummer.png` | FIGURE MODE: a strong man beating a large dhol drum hung from his neck, sticks raised mid-beat. |
| A8 | `human-08-poor-labourer.png` | FIGURE MODE: a thin poor labourer in a short torn dhoti and head cloth, holding an empty cloth bundle, shoulders slumped, head bowed. |
| A9 | `human-09-kneeling-plea.png` | FIGURE MODE: a poor man kneeling, hands folded, looking up, pleading. |
| A10 | `human-10-farmer-plough.png` | FIGURE MODE: a farmer carrying a wooden plough on his shoulder, walking. |
| A11 | `human-11-woman-waterpot.png` | FIGURE MODE: a village woman walking with a water pot on her head and one on her hip. |
| A12 | `human-12-woman-grinding.png` | FIGURE MODE: a woman sitting, grinding grain on a round stone grinder. |
| A13 | `human-13-boy-running.png` | FIGURE MODE: a small boy running joyfully, arms out. |
| A14 | `human-14-girl-lamp.png` | FIGURE MODE: a young girl with a long braid holding a small oil lamp in both hands. |
| A15 | `human-15-old-man-stick.png` | FIGURE MODE: a bent old man walking slowly with a walking stick. |
| A16 | `human-16-merchant.png` | FIGURE MODE: a merchant in a turban holding a hand scale, a sack at his feet. |
| A17 | `human-17-priest.png` | FIGURE MODE: a priest holding a puja plate with a lamp and ringing a small bell. |
| A18 | `human-18-flute.png` | FIGURE MODE: a cowherd playing a flute, one leg crossed in front of the other. |
| A19 | `human-19-dancer.png` | FIGURE MODE: a villager dancing, arms raised high, one knee lifted. |
| A20 | `human-20-messenger.png` | FIGURE MODE: a messenger walking briskly, holding a rolled scroll. |

## B. Two-person interactions — PAIR MODE (8)
| # | Save as | Prompt |
|---|---|---|
| B1 | `pair-01-king-gives-grain.png` | PAIR MODE: a crowned king handing a sack of grain to a thin poor man who bows gratefully. |
| B2 | `pair-02-brothers-talking.png` | PAIR MODE: two brothers talking face to face: one broad and strong with a mace, one calm with a crown, gesturing. |
| B3 | `pair-03-sage-blessing.png` | PAIR MODE: a standing sage blessing a man kneeling before him with folded hands. |
| B4 | `pair-04-arguing.png` | PAIR MODE: two villagers arguing, both pointing at each other. |
| B5 | `pair-05-mother-child.png` | PAIR MODE: a mother sitting and feeding her small child from a bowl. |
| B6 | `pair-06-handing-pot.png` | PAIR MODE: a man handing a clay pot to a woman. |
| B7 | `pair-07-namaste.png` | PAIR MODE: two people greeting each other with folded hands (namaste), bowing slightly. |
| B8 | `pair-08-turned-away.png` | PAIR MODE: a man at a gate raising his palm to stop a poor man, who turns away sadly. |

## C. Scenes WITH people — SCENE MODE (8)
| # | Save as | Prompt |
|---|---|---|
| C1 | `scene-01-royal-court.png` | SCENE MODE: a royal court: a king on a throne under a canopy, two courtiers standing, pillars at the sides. |
| C2 | `scene-02-drum-procession.png` | SCENE MODE: a village street procession: a strong man beating a dhol, villagers following, huts behind. |
| C3 | `scene-03-market.png` | SCENE MODE: a busy village market with small stalls, pots, baskets and people buying. |
| C4 | `scene-04-harvest.png` | SCENE MODE: a harvest: farmers cutting crops in a field, a woman carrying a bundle, the sun above. |
| C5 | `scene-05-river-ghat.png` | SCENE MODE: women washing clothes at river steps, a boat on the river, trees on the far bank. |
| C6 | `scene-06-fire-dance.png` | SCENE MODE: night festival: dancers in a circle around a fire, holding hands, stars above. |
| C7 | `scene-07-temple.png` | SCENE MODE: devotees climbing temple steps with offerings, a small temple with a flag on top. |
| C8 | `scene-08-alms.png` | SCENE MODE: a palace gate where a king gives food to a line of poor villagers. |

## D. Scenes WITHOUT people — SCENE MODE (8)
Add to each: *"No people, no animals. Keep the lower-middle area as clear open ground."*
| # | Save as | Prompt |
|---|---|---|
| D1 | `set-01-palace-court.png` | SCENE MODE: an empty royal courtyard with patterned pillars, a throne at the side and hanging garlands. |
| D2 | `set-02-village-street.png` | SCENE MODE: an empty village street with thatched huts on both sides and a tree. |
| D3 | `set-03-temple.png` | SCENE MODE: a small temple on a raised platform with steps, a flag and bells, trees around. |
| D4 | `set-04-forest.png` | SCENE MODE: a dense forest with many stylized trees and plants. |
| D5 | `set-05-riverbank.png` | SCENE MODE: a riverbank with wavy water lines, reeds and a tree. |
| D6 | `set-06-field-hut.png` | SCENE MODE: a crop field with rows of plants and a small hut. |
| D7 | `set-07-mountain-path.png` | SCENE MODE: a winding mountain path between peaks with clouds. |
| D8 | `set-08-market-square.png` | SCENE MODE: an empty market square with stalls, baskets and pots. |

## E. Animals — FIGURE MODE (6)
| # | Save as | Prompt |
|---|---|---|
| E1 | `animal-01-cow.png` | FIGURE MODE: a cow with a bell on its neck, standing. |
| E2 | `animal-02-elephant.png` | FIGURE MODE: an elephant walking, trunk raised, patterned cloth on its back. |
| E3 | `animal-03-horse.png` | FIGURE MODE: a horse trotting with a decorated saddle. |
| E4 | `animal-04-dog.png` | FIGURE MODE: a dog sitting, looking up loyally. |
| E5 | `animal-05-peacock.png` | FIGURE MODE: a peacock with its tail fanned open. |
| E6 | `animal-06-monkey.png` | FIGURE MODE: a monkey sitting on a branch eating fruit. |

## F. Props — FIGURE MODE (6)
| # | Save as | Prompt |
|---|---|---|
| F1 | `prop-01-dhol.png` | FIGURE MODE: a large dhol drum with patterned straps and two sticks. |
| F2 | `prop-02-pots.png` | FIGURE MODE: a group of three patterned clay pots of different sizes. |
| F3 | `prop-03-bullock-cart.png` | FIGURE MODE: a bullock cart with big spoked wheels (no animals). |
| F4 | `prop-04-charpai.png` | FIGURE MODE: a woven charpai cot. |
| F5 | `prop-05-diya.png` | FIGURE MODE: a tall oil-lamp stand with small flames (flames white). |
| F6 | `prop-06-grain-sacks.png` | FIGURE MODE: three tied grain sacks with a small heap of grain. |

---

# EXTENDED SET (v2) — makes the LoRA work for ANY future story
Do A–F first (enough to train v1 on Wednesday). Then add G–L over the next days and retrain as v2.
Target total: ~130 images.

## G. Emotions & actions — FIGURE MODE (16)
| # | Save as | Prompt |
|---|---|---|
| G1 | `act-01-crying.png` | FIGURE MODE: a man sitting, head in hands, crying (small tear marks). |
| G2 | `act-02-laughing.png` | FIGURE MODE: a man laughing loudly, head thrown back, hand on belly. |
| G3 | `act-03-angry.png` | FIGURE MODE: an angry man, fists clenched, leaning forward, shouting. |
| G4 | `act-04-surprised.png` | FIGURE MODE: a woman surprised, both hands raised to her cheeks. |
| G5 | `act-05-scared.png` | FIGURE MODE: a frightened boy crouching, arms over his head. |
| G6 | `act-06-thinking.png` | FIGURE MODE: a man standing, chin on hand, thinking. |
| G7 | `act-07-praying.png` | FIGURE MODE: a woman standing with folded hands, eyes closed, praying. |
| G8 | `act-08-sleeping.png` | FIGURE MODE: a man sleeping on a mat, curled on his side. |
| G9 | `act-09-eating.png` | FIGURE MODE: a man sitting cross-legged eating from a leaf plate. |
| G10 | `act-10-running.png` | FIGURE MODE: a man running fast, long stride, arms swinging. |
| G11 | `act-11-carrying.png` | FIGURE MODE: a man carrying a heavy bundle of wood on his back, bent forward. |
| G12 | `act-12-climbing.png` | FIGURE MODE: a boy climbing a tree trunk. |
| G13 | `act-13-pointing.png` | FIGURE MODE: a man pointing far ahead, arm stretched out. |
| G14 | `act-14-shooting-bow.png` | FIGURE MODE: an archer drawing a bow, arrow ready. |
| G15 | `act-15-sword-fight.png` | PAIR MODE: two warriors fighting with swords and shields. |
| G16 | `act-16-hug.png` | PAIR MODE: two friends hugging happily. |

## H. Epic & sacred figures — FIGURE MODE (10), always respectful, traditional iconography
| # | Save as | Prompt |
|---|---|---|
| H1 | `epic-01-ganesha.png` | FIGURE MODE: Lord Ganesha seated, elephant head, four arms holding a modak and an axe, a small mouse beside him; respectful traditional iconography. |
| H2 | `epic-02-krishna.png` | FIGURE MODE: Lord Krishna standing with a flute, peacock feather in his crown, one leg crossed. |
| H3 | `epic-03-rama.png` | FIGURE MODE: Lord Rama standing with a bow and quiver, crown, calm posture. |
| H4 | `epic-04-hanuman.png` | FIGURE MODE: Hanuman kneeling with folded hands, mace beside him, tail curled. |
| H5 | `epic-05-goddess.png` | FIGURE MODE: a goddess seated on a lotus, four arms, one hand raised in blessing. |
| H6 | `epic-06-rishi-ashram.png` | SCENE MODE: a rishi teaching disciples under a tree at a forest ashram with a hut and a fire altar. |
| H7 | `epic-07-asura.png` | FIGURE MODE: a horned asura (demon) with tusks and a club, fierce stance, no gore. |
| H8 | `epic-08-chariot.png` | FIGURE MODE: a warrior in a chariot pulled by two horses, flag flying. |
| H9 | `epic-09-court-five-brothers.png` | SCENE MODE: five princes standing in a row in a royal hall, each with a different weapon (mace, bow, sword, spear, none). |
| H10 | `epic-10-sage-king.png` | PAIR MODE: a king bowing to touch the feet of an old sage. |

## I. More animals & birds — FIGURE MODE (16)
| # | Save as | Prompt |
|---|---|---|
| I1 | `animal-07-tiger.png` | FIGURE MODE: a tiger prowling, striped body. |
| I2 | `animal-08-lion.png` | FIGURE MODE: a lion roaring, sunburst mane. |
| I3 | `animal-09-jackal.png` | FIGURE MODE: a jackal standing alert. |
| I4 | `animal-10-crocodile.png` | FIGURE MODE: a crocodile lying with mouth open. Landscape 3:2. |
| I5 | `animal-11-snake.png` | FIGURE MODE: a cobra raised with hood open. |
| I6 | `animal-12-tortoise.png` | FIGURE MODE: a tortoise walking, patterned shell. |
| I7 | `animal-13-rabbit.png` | FIGURE MODE: a rabbit sitting, ears up. |
| I8 | `animal-14-deer.png` | FIGURE MODE: a deer leaping. |
| I9 | `animal-15-goat.png` | FIGURE MODE: a goat standing on a rock. |
| I10 | `animal-16-bull.png` | FIGURE MODE: a bull with large horns, decorated. |
| I11 | `animal-17-crow.png` | FIGURE MODE: a crow perched on a pot. |
| I12 | `animal-18-parrot.png` | FIGURE MODE: a parrot on a branch. |
| I13 | `animal-19-owl.png` | FIGURE MODE: an owl on a branch at night (moon optional). |
| I14 | `animal-20-swan.png` | FIGURE MODE: a swan floating on wavy water. |
| I15 | `animal-21-fish-group.png` | FIGURE MODE: three fish swimming. Landscape 3:2. |
| I16 | `animal-22-mouse.png` | FIGURE MODE: a mouse nibbling grain. |

## J. More places — SCENE MODE, no people (10)
Add to each: *"No people, no animals. Keep the lower-middle area as clear open ground."*
| # | Save as | Prompt |
|---|---|---|
| J1 | `set-09-house-inside.png` | SCENE MODE: inside a village house: clay stove, pots on shelves, a lamp in a wall niche. |
| J2 | `set-10-well.png` | SCENE MODE: a village well with a pulley and buckets, a tree beside it. |
| J3 | `set-11-cave.png` | SCENE MODE: a mountain cave entrance with rocks and hanging vines. |
| J4 | `set-12-sea-boat.png` | SCENE MODE: the sea with big waves and a small boat. |
| J5 | `set-13-battlefield.png` | SCENE MODE: an empty battlefield with flags, broken wheels and arrows on the ground (no bodies). |
| J6 | `set-14-palace-gate.png` | SCENE MODE: a grand palace gate with domes and guards' posts. |
| J7 | `set-15-desert.png` | SCENE MODE: desert dunes with a few cactus and a camel path. |
| J8 | `set-16-pond-lotus.png` | SCENE MODE: a lotus pond with lily pads. |
| J9 | `set-17-banyan.png` | SCENE MODE: a huge banyan tree with hanging roots and a stone platform. |
| J10 | `set-18-garden.png` | SCENE MODE: a palace garden with flower beds and a swing. |

## K. Time & weather — SCENE MODE (6)
Same wall red, white paint; mood shown by elements only.
| # | Save as | Prompt |
|---|---|---|
| K1 | `mood-01-night-village.png` | SCENE MODE: a village at night: crescent moon, stars, lamps glowing in huts. No people. |
| K2 | `mood-02-rain.png` | SCENE MODE: heavy rain over fields, rain streaks, puddles. No people. |
| K3 | `mood-03-storm.png` | SCENE MODE: a storm: lightning bolts, trees bending in wind. No people. |
| K4 | `mood-04-sunrise.png` | SCENE MODE: sunrise over hills, birds flying. No people. |
| K5 | `mood-05-winter-fog.png` | SCENE MODE: a foggy morning drawn with wavy horizontal lines between trees. No people. |
| K6 | `mood-06-fire.png` | SCENE MODE: a big bonfire with sparks rising. No people. |

## L. Crowds & groups — SCENE MODE (6)
| # | Save as | Prompt |
|---|---|---|
| L1 | `group-01-tarpa-dance.png` | SCENE MODE: the classic Warli Tarpa dance: many dancers in a spiral around a musician. |
| L2 | `group-02-children-play.png` | SCENE MODE: children playing games under a tree. |
| L3 | `group-03-village-meeting.png` | SCENE MODE: villagers sitting in a circle around an elder under a tree. |
| L4 | `group-04-crowd-cheering.png` | SCENE MODE: a crowd cheering with raised arms. |
| L5 | `group-05-army-march.png` | SCENE MODE: soldiers marching in a line with spears and flags. |
| L6 | `group-06-family-meal.png` | SCENE MODE: a family eating together on the floor with leaf plates. |

---

## Step 5 — Add your existing best images (crop off the triangle border bands first)
- Shiva–Parvati, grandparents, tea stall, Yudhishthira-dog → crop the top and bottom bands off → save as `scene-ref-*.png`.
- Your jackal/crocodile/props/sets from `assets\chatgpt\` can be added too (`extra-*.png`).

## Step 6 — When done
Tell Claude Code: *"Dataset ready in datasets/warli-v1. Run the caption + dataset report step from the LoRA plan."*
