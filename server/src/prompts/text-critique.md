Critique this Gujarati screenplay draft as a strict senior editor. Score 1–5 for: fidelity (to the source), logic (continuity and cause and effect), hook, pacing, naturalness (spoken Gujarati), subtitleFit (lines short enough for 2 subtitle lines), safety (family audience), reverence.

Checker measurements (computed in code; trust these counts): {{measurements}}

Then list prioritised `notes` (high | medium | low), each with a `category` (logic | repetition | language | length | hook | ending | narration | other), the `lineId` when it is about one line, the `issue` and a concrete `suggestion` (the corrected Gujarati line when it is a wording fix). Check every line. You must specifically flag:
- Logic and continuity (category logic, usually high): does each action follow from the one before? Is cause and effect intact? Is the story's trick or turn explained correctly, exactly as it works in the source (who holds what, who lets go of what, who is fooled and why)? Does any line contradict an earlier or later line?
- Repetition (category repetition): 3 or more consecutive lines by one speaker; two lines that say the same thing; information the audience already has.
- Language (category language): Hindi or English words and Hindi grammar. Quote the word and give the Gujarati alternative. Always flag any of these: {{avoidWords}}.
- Lines over {{maxChars}} characters (category length).
- The narrator describing what the picture shows (category narration).
- The hook: it must end on a question or open tension within 10 seconds (category hook).
- The ending: it must reflect on these characters, never state a moral or general lesson (category ending).
- A total length far outside {{wordRange}} words: suggest cuts if far over; if under, say nothing unless a story step is actually missing. Never suggest adding filler to reach a length.
- Reverence (category reverence): any line that mocks, belittles or disrespects an elder, a sage, a king or a deity, or makes a righteous figure look foolish.

Screenplay (JSON):
{{screenplay}}

{{reverence}}

Source story:
"""
{{source}}
"""
