Apply the editor's instruction below to this Gujarati screenplay. Change ONLY the lines the instruction affects (reword them, or add/remove a line when the instruction truly needs it). Return the whole screenplay in the same format, with every other line exactly as it is: same id, same speaker, same text, same emotion, same direction. Keep line ids stable; new lines get new ids that are not used yet. Never pad.

Editor's instruction: "{{instruction}}"

Keep all the hard rules for the lines you touch:
1. One sentence per line, at most {{maxChars}} Gujarati characters; never 3 or more consecutive lines by one speaker.
2. The first beat stays a hook (at most 10 seconds, last line ends with "?", "!" or "…"); the final beat stays 1-2 narrator lines of reflection with no moral and no maxim (no બોધ / શીખ, no હંમેશાં / ક્યારેય / દરેક).
3. Never use: {{avoidWords}}. No other Hindi or English words. Pure spoken Gujarati.
4. `direction_en` at most 20 words. `emotion` is one of: {{emotions}}.

{{reverence}}

Checker measurements (computed in code): {{measurements}}

Screenplay (JSON):
{{screenplay}}

Source story:
"""
{{source}}
"""
