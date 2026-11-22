// Hindi / English words that slip into Gemini's Gujarati (PROMPTS §3.6). Checked in code; the critique
// model checks too. Mirrored in client/src/lib/foreignWords.js: keep in sync.
// match: 'word' = the whole token; 'prefix' = token starts with it (inflections: ઝૂઠું, ઝૂઠો…).
export const FOREIGN_WORDS = [
  { word: 'દુલ્હન', match: 'prefix', lang: 'Hindi', use: 'કન્યા / વહુ' },
  { word: 'દુલ્હા', match: 'prefix', lang: 'Hindi', use: 'વરરાજા' },
  { word: 'ઝૂઠ', match: 'prefix', lang: 'Hindi', use: 'ખોટું / જૂઠું' },
  { word: 'ઝુઠ', match: 'prefix', lang: 'Hindi', use: 'ખોટું / જૂઠું' },
  { word: 'બહુત', match: 'word', lang: 'Hindi', use: 'બહુ / ઘણું' },
  { word: 'લેકિન', match: 'word', lang: 'Hindi', use: 'પણ / પરંતુ' },
  { word: 'હૈ', match: 'word', lang: 'Hindi', use: 'છે' },
  // Not listed (valid Gujarati too): થા (imperative of થવું), ઔર (“more”), મેં (“I did”).
  { word: 'ક્યોં', match: 'word', lang: 'Hindi', use: 'કેમ / શા માટે' },
  { word: 'શાદી', match: 'prefix', lang: 'Hindi', use: 'લગ્ન' },
  { word: 'ઇંતજાર', match: 'prefix', lang: 'Hindi', use: 'રાહ' },
  { word: 'બાય', match: 'word', lang: 'English', use: 'આવજો' },
  { word: 'ઓકે', match: 'word', lang: 'English', use: 'ભલે / સારું' },
  { word: 'સોરી', match: 'word', lang: 'English', use: 'માફ કરજો' },
  { word: 'થેંક્યુ', match: 'prefix', lang: 'English', use: 'આભાર' },
  { word: 'થેન્ક', match: 'prefix', lang: 'English', use: 'આભાર' },
]

const tokens = (text) => String(text ?? '').split(/[\s,.!?…;:"'“”‘’()—–-]+/u).filter(Boolean)

/** Foreign words found in `text`: [{ word, found, lang, use }]. */
export function findForeignWords(text) {
  const hits = []
  for (const t of tokens(text)) {
    for (const f of FOREIGN_WORDS) {
      if (f.match === 'word' ? t === f.word : t.startsWith(f.word)) hits.push({ word: f.word, found: t, lang: f.lang, use: f.use })
    }
  }
  return hits
}

/** One line per entry, for prompts. */
export const foreignWordList = () => FOREIGN_WORDS.map((f) => `${f.word} (${f.lang}) → ${f.use}`).join('; ')
