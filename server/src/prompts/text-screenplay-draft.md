Write the screenplay for this story using the chosen treatment, for a {{targetSeconds}} second video.

Hard rules:
1. Total {{wordRange}} Gujarati words across all lines. {{lengthPlan}}
2. The first beat is the hook: at most 10 seconds of speech (about 25 words), ending on tension or a question.
3. One sentence per line, at most {{maxChars}} Gujarati characters per line (count every letter, matra and sign). Split longer thoughts into several lines.
4. Dialogue carries the story. The narrator bridges time and place and never describes what the picture already shows.
5. Final beat: 1–2 narrator lines of reflection. Do not use "આ વાર્તાનો બોધ…" or any "the moral is" phrasing.
6. Character names in Gujarati script; keep forms of address consistent (e.g. મગરભાઈ, શિયાળભાઈ).
7. `direction_en` is acting direction for a voice actor (pace, intention, subtext), at most 20 words.

Format:
- `speakers`: one entry per voice. Use id `narrator` with characterKey `narrator` for the narrator; other speakers use their character key as both id and characterKey.
- `beats`: ids `b1`, `b2`, …; `summary_en` one line. Line ids `l1`, `l2`, … numbered across the whole screenplay.
- `emotion` is one of: {{emotions}}.
- `inventions`: anything you added that is not in the source, with why.

Chosen treatment (JSON):
{{treatment}}

Characters (JSON):
{{characters}}

Analysis summary: {{summary}}

Story:
"""
{{source}}
"""
