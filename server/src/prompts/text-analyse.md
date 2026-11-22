Analyse this Gujarati story for a 2–4 minute illustrated video in the Warli wall-painting style: white geometric figures (circle head, triangle torso, stick limbs; large animals with patterned bodies inside a white outline) on a flat mud wall.

Return:
- `summary_gu` (2–3 sentences, Gujarati) and `summary_en` (2–3 sentences, English).
- `events`: the plot in order, ids `e1`, `e2`, …
- `characters`: every character who speaks or acts. `key` is a short lowercase ASCII key (e.g. `jackal`, `crocodile`). `name_gu` in Gujarati script with the form of address used in the telling (e.g. શિયાળભાઈ). `kind`: animal | human | deity | other.
  `visualDescription_en` must be paintable as a white Warli silhouette: species/build, posture (upright like a person or on all fours) and how its body is patterned. No colours, no facial detail beyond a profile eye.
  `signatureFeatures`: 2–3 features readable in white outline (e.g. pointed ears, bushy tail, long toothed snout, turban, water pot).
  `heightKey` + `relHeight`: size relative to a standing human (1.0). Reuse an existing key from the height table when it fits: {{heightKeys}}. For long animals use a `<name>Length` key whose value is the body length (a width).
- `locations`: each distinct place, with `band`: river (water), field (crops, melon patch) or path (village path, courtyard, forest floor).
- `props`: objects the story needs on screen (hut, banyan tree, well, cart, melon patch, boat…), each one object; `size` tall or wide; `heightKey`/`relHeight` as above. Do not list characters as props.
- `themes`, `tone`, `audienceNotes` (for a family audience).
- `suggestedAccent`: ochre or saffron (the story's one accent colour, used for sun, fire, lamp).
- `sensitivity`: whether deities or scripture are involved, and notes for reverent depiction.

Source metadata: {{meta}}

Story:
"""
{{source}}
"""
