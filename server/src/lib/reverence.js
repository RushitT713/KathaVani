// Reverence rule for scripture sources (Mahabharata, Ramayana, Puranas, Gita…): added to the draft, critique and revision prompts.

// Explicit forms only: `\b` never fires between Gujarati letters (they are not \w), and a bare "વેદ" would also match
// વેદના ("pain"), "ગીતા" a girl's name. Names of epic figures are distinctive enough on their own.
const SCRIPTURE = /મહાભારત|રામાયણ|ભાગવત|ભગવદ્ ?ગીતા|ગીતાજી|પુરાણ|વેદો|વેદમાં|ઉપનિષદ|પાંડવ|કૌરવ|યુધિષ્ઠિર|અર્જુન|દ્રૌપદી|કુંતી|ધૃતરાષ્ટ્ર|ભીષ્મ|દ્રોણ|હનુમાન|સીતા|લક્ષ્મણ|રાવણ|શ્રીકૃષ્ણ|કૃષ્ણ|વિષ્ણુ|શિવજી|ભગવાન શિવ|મહાદેવ|ગણેશ|ગણપતિ|mahabharat|ramayan|bhagavat|bhagavad gita|purana|\bvedas?\b|upanishad|pandava|yudhish|krishna|hanuman/i

/** True when the source, its metadata or the analysis points at scripture/epic material. */
export function isScripture(project) {
  const hay = [
    project?.source?.text, project?.source?.meta?.title, project?.source?.meta?.url,
    project?.title?.gu, project?.title?.en, project?.analysis?.summary_gu, project?.analysis?.summary_en,
    ...(project?.analysis?.characters ?? []).flatMap((c) => [c.key, c.name_gu, c.name_en]),
  ].filter(Boolean).join(' ')
  return Boolean(project?.analysis?.sensitivity?.involvesDeities) || SCRIPTURE.test(hay)
}

export const REVERENCE_RULE = [
  'REVERENCE RULE (this source is from scripture or the epics):',
  '- Elders, sages, kings and deities are respectful in EVERY line: honorific forms (તમે, આપ, મહારાજ, ભાઈ/દાદા as fits), never mockery, sarcasm or slapstick aimed at them.',
  '- Yudhishthira is righteous but mistaken in this moment: his error is shown with dignity and he is never mocked, belittled or made foolish. Whoever corrects him (e.g. Bhima) does so out of love and with respect, and humour is never at the elder\'s expense.',
  '- Humour belongs to the lively characters (e.g. Bhima\'s appetite and bluntness), as warmth, never as contempt.',
  '- The narrator speaks with warmth and respect; no modern slang.',
].join('\n')

/** The rule text for a project, or an empty string. */
export const reverenceFor = (project) => (isScripture(project) ? REVERENCE_RULE : '')
