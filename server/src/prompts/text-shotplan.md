Plan the shots for this approved Gujarati screenplay. The video is a Warli wall painting brought to life: cut-out white figures and props composited on a plate (a ground line with a river/field/path band) over a mud wall whose colour carries the mood. The camera never moves during dialogue.

Return `shots` in screenplay order. Each shot:
- `id`: s1, s2, …; `beatId`: the beat it belongs to; `lineIds`: the 1–2 screenplay lines spoken in this shot (0 only for a short establishing/transition shot). Every line appears in exactly one shot, in order.
- `purpose`: establishing | dialogue | travel | transition. Any shot where a cast member speaks is `dialogue`. Open each new location with a wide `establishing` shot.
- `locationKey`: one of {{locationKeys}}.
- `shotSize`: wide | medium | close (the tallest cast member stands at about 20 % / 35 % / 50 % of the frame height).
- `mood`: day | drama | night (the wall colour). Change mood only on a story turn (danger, betrayal, climax → drama; night or secrecy → night). Consecutive shots usually share it.
- `props`: objects on screen, only from {{propKeys}}; each `{propKey, anchor, z}`.
- `cast`: characters on screen, only from the characters below; each `{characterKey, behavior, pose, anchor, facing, z, on}`.
  - `behavior`: {{behaviors}}. A character speaking a line in this shot must be one of {{speakingBehaviors}} (`laugh` for a gloating line, `bite` when its jaws hold something while it speaks); non-speakers are `idle` (or `tremble` when scared, `jab`/`hop` for a sudden action, `bite` to keep holding). `walk_in` / `walk_out` for entering/leaving; `swim` / `sink` only for aquatic characters.
  - `pose`: null, except on `idle`/`jab`/`hop` where one of {{idlePoses}} may replace the neutral standing frame when the emotion calls for it.
  - `on`: the characterKey whose back this character rides (e.g. one character sits on another that swims); else null. Never paint two characters together.
  - `anchor`: left | center-left | center | center-right | right. `facing`: left | right. Characters in a dialogue face each other. `z`: higher is in front.
- `camera`: `{move, intensity 1–3}`, move = hold | push-in | pull-out | pan-left | pan-right. `dialogue` shots are always `hold`; pans/pushes only on establishing, travel and transition shots.
- `transition` into the next shot: cut | dissolve | dip-black (dip-black only between scenes or across time).
- `ambienceTag`: one of {{ambienceTags}} or null. `ambients`: any of river | birds | sun | tree_sway | fire, only where the location/props support them (river only by a river band, tree_sway only with a tree prop). `sfx`: `{tag, atLineId}` with tags only from {{sfxTags}}.
- `plannedSeconds`: about 1.6 Gujarati words per second of speech + 1 s; 3–4 s for a shot without lines.
- `interaction`: `{needed, description_en}`. Keep needed = false: contact is staged with separate cut-outs placed close together (anchors), riding with `on`.

Every story-critical moment gets its own shot, staged with the poses and props that show it (e.g. a trap closing, a trick, an escape). A shot without lines (2–3 s, purpose transition) may show a silent moment between two lines.

Never invent characters, props, locations, behaviours, poses or audio tags outside these lists.

Characters (key, kind, aquatic, description):
{{characters}}

Props (key, description):
{{props}}

Locations (key, band, description):
{{locations}}

Screenplay (beats → lines: id, speaker, emotion, text):
{{screenplay}}
