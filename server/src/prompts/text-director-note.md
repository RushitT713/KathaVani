Revise this DIRECTOR PLAN for a Warli storybook video following the user's note. Change only what the note asks for (and what must change with it); keep everything else, including ids, exactly as it is. Return the complete plan in the same JSON shape.

User's note: "{{note}}"

The opening establishing view is automatic: every scene starts on its empty set and the figures pop up after it, so never add a beat without lines and never repeat a line to create an establishing shot. Hard rules: every screenplay line covered exactly once, in order ({{lineIds}}); 6 to 9 scenes, each at ONE location; at most 3 characters per beat, each at a different position; a new beat at every speaker change and every emotion/pose change (one speaker and one emotion per beat); a scene with 3+ lines has 2+ beats; anyone a line names as acting or acted on is in that beat (only remembered or talked about → the beat's `offscreen` list); a transformation inside a beat is a `transform` {from, to, at} (at = a line of the beat, e.g. "L13.end-1.2"); effects only from rain, sun, birds, leaves, stars, glow, flash, shake, ash (glow / flash / ash need a target in the beat); camera = wide | two-shot | push:<character id in the beat>; design prompts under 40 words with "nothing in his/her hands"; set prompts say "no people, no animals"; voices from: {{voices}}.
{{reverence}}

Director plan (JSON):
{{plan}}

Screenplay:
{{screenplay}}
