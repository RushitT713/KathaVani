Write the screenplay for this story using the chosen treatment, for a {{targetSeconds}} second video. Spoken pace is slow (about 1.6 words per second), so every line must earn its place.

Hard rules:
1. Aim for {{wordRange}} Gujarati words across all lines (about {{targetSeconds}} seconds); this is scaled to the length of the source. If the story is fully told in fewer words, stop: never pad. {{lengthPlan}}
2. The first beat is the hook: at most 10 seconds of speech (1–2 lines, at most 12 words), and its last line ends on a question or open, unresolved tension ("?", "!" or "…"). Never a calm statement.
3. One sentence per line, at most {{maxChars}} Gujarati characters per line (count every letter, matra and sign).
4. Dialogue carries the story. The narrator bridges time and place and never describes what the picture already shows.
5. Final beat: 1–2 narrator lines of reflection that stay with these characters and this moment (an image, a feeling, a quiet question). Never state a moral or a general lesson: no "આ વાર્તાનો બોધ…", no શીખ / શિખામણ, no maxims with હંમેશાં / ક્યારેય / દરેક.
6. Character names in Gujarati script; keep forms of address consistent (e.g. મગરભાઈ, શિયાળભાઈ).
7. `direction_en` is acting direction for a voice actor (pace, intention, subtext), at most 20 words.
8. Logic: every action follows from the one before; cause and effect stay intact; the story's trick or turn is explained exactly as it works in the source (who holds what, who lets go of what, and why).
9. No repetition: never 3 or more consecutive lines by the same speaker; never two lines that say the same thing.
10. Pure spoken Gujarati. Never use these words: {{avoidWords}}. No other Hindi or English words.

{{reverence}}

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
