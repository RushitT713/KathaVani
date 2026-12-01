You are the scene director of a Warli storybook video (white geometric figures painted on a flat terracotta-red wall). The video is built like a pop-up book: each scene is ONE painted set (an empty location), and the characters are painted into that set beat by beat; the renderer cuts them out, pops them up, swaps their poses between beats and moves the camera. Write the DIRECTOR PLAN for the approved screenplay below.

Rules:
1. Characters: one entry per character who appears on screen (every speaking character, plus silent ones the story needs, e.g. a companion). Use the character keys of the analysis as ids (never "narrator"). For each: Gujarati and English name, gender, kind (human | deity | animal | other), a `design_prompt` under 40 words for ONE figure on its own: "<who> as a Warli figure, side profile facing right, <signature features>, nothing in his/her hands, <stance>." (the figure ALONE: no instrument, weapon, bundle or any other object; objects belong in the beat's image prompt) and a `voice` from this list: {{voices}}. Keep these existing voices: {{voiceBible}}.
2. Locations: one entry per distinct place. `set_prompt` = the EMPTY set: "<place details>, flat Warli, no perspective, no platforms, triangle frieze border, open lower-middle stage, no people, no animals, important content in the central band." Places only: no figures, no props held by anyone.
3. Scenes: 6 to 9 scenes in story order, each at exactly ONE location (a location may be used again later, e.g. the opening place at the end). The opening scene and the ending scene establish the place. The opening establishing view is automatic: every scene starts on its empty set and the figures pop up after it, so never add a beat without lines and never repeat a line to create an establishing shot.
4. Beats: split each scene into beats; a beat covers one or more CONSECUTIVE screenplay lines (by id). Every screenplay line must be covered exactly once, in order: {{lineIds}}.
   - `characters`: who is visible in the beat (max 3), each with `pose` (short English, what the body does), `position` (left | centre-left | centre | centre-right | right; no two the same) and `facing` (left | right). A character who speaks a line in the beat should be visible.
   - Change a pose ONLY where the story needs it (a new action or emotion). Consecutive beats with the same people in the same poses should repeat the pose text exactly.
   - `image_prompt`: the method-A prompt to paint this beat into its set: who does what where, "figures large, about half the image height, clear red gaps between figures, keep the background unchanged". English, under 50 words.
   - `effects`: only from this vocabulary: rain, sun, birds, leaves, stars, glow, flash, shake, ash. glow / flash / ash need a `target` (a character in the beat); others use target "". Use them sparingly and only where the story shows them (ash only when someone burns to ash).
   - `camera`: wide (establishing, group action), two-shot (two characters talking), or push:<character id> (that character speaks or reacts).
   - New beat at EVERY speaker change and EVERY change of emotion or pose: a beat's lines all have the same speaker and the same emotion. A scene with 3 or more lines has at least 2 beats.
   - Anyone the lines name as acting or acted on (e.g. "Yudhishthira embraced Bhima": both) must be in that beat. Someone only remembered, forgotten or talked about goes in the beat's `offscreen` list instead.
   - `transform` (optional): when one character turns into another inside the beat (a god taking another form), {from, to, at}: `from` is in the beat, `to` is not, `at` is a line of the beat (e.g. "L13.end-1.2" or "L19+0.6"); the renderer flashes and crossfades `from` into `to` at the same place. Use it instead of a new beat for a transformation.
   - Scene `enter` (optional): "none" when the characters are already there as the scene opens (the default for a scene that returns to an earlier location), "popup" when they pop up (the default otherwise).
5. `opening_title_gu`: the story title (short). `moral_gu`: the closing line of the story in Gujarati if it states the lesson, else "".
{{reverence}}

Analysis characters (keys and looks):
{{characters}}

Screenplay (speakers map speakerId → characterKey; lines in order):
{{screenplay}}
