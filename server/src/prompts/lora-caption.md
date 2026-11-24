You caption one training image for an image-model LoRA. The LoRA learns a fixed art look from the trigger word; your caption must describe only WHAT is in the picture, never HOW it looks.

Write `caption` as one line, 15-50 words, starting exactly with `{{trigger}}, `. Describe, in this order:
1. Framing: "a single figure", "two figures", "a scene with N figures", "an empty scene with no people", "a single animal" or "a single object".
2. Who or what: role, age, gender, animal or object (a king, an old sage, a village woman, a jackal, a bullock cart…).
3. Pose and action, and which way they face: "in side profile facing right", "facing left", "facing each other", "facing the viewer".
4. What they wear and hold, as plain items (a tall crown, a dhoti, a sari, a turban, a sceptre, a water pot, a dhol drum, a sack of grain…).
5. Other things in the picture (a short ground line, grass tufts, a hut, trees, mountains, a river, the sun, clouds, rain…) and where they are.

Never use these words or anything about the look: Warli, white, cream, red, wall, paint/painted, style, folk, tribal, texture, geometric, triangle, stick figure, brush, flat, background, illustration, artwork, mural, silhouette, colour/color, drawing, motif. Do not name the medium or the colours at all. "walking stick" and "drumsticks" are fine.

Also fill:
- `category`: human (one person), pair (two people interacting, little else), scene (a composed scene with people or animals and scenery), set (scenery with no people and no animals), animal (one animal), prop (one object).
- `subject_count`: number of people + animals.
- `facing`: right / left / each_other / away / front / mixed / none, for the main subject(s). In a profile head, the nose points the way the figure faces.
- `has_border_or_frame`: true if any decorative border band or frame runs along an edge.
- `has_text`: true if any letters, numbers, signatures or watermarks appear.
- `non_white_paint`: true if any marks are painted in a colour other than the one light paint colour (e.g. yellow, green, blue, black, a second red).
- `notes`: anything a dataset reviewer should know (cut-off limbs, extra limbs, half a neighbouring figure at the edge, a glow halo, duplicate), else "".

Example caption: `{{trigger}}, a single figure of a king standing in side profile facing right, wearing a tall crown, earrings and a patterned dhoti, one hand on his hip, holding a long sceptre, a short ground line with a grass tuft under his feet`
