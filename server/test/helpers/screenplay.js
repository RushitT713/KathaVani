// Test fixture: a valid stored screenplay (hook beat, body, 1-line narrator ending), ~400 words.
const word = 'શિયાળભાઈ'
const words = (n) => Array.from({ length: n }, () => word).join(' ') + '.'

export function validScreenplay({ bodyLines = 38, wordsPerLine = 10 } = {}) {
  const body = Array.from({ length: bodyLines }, (_, i) => ({
    id: `l${i + 3}`, speakerId: i % 2 ? 'jackal' : 'crocodile', text: words(wordsPerLine), emotion: 'neutral', direction: 'calm',
  }))
  return {
    title: 'શિયાળ અને મગર',
    speakers: [{ id: 'narrator', characterKey: 'narrator' }, { id: 'jackal', characterKey: 'jackal' }, { id: 'crocodile', characterKey: 'crocodile' }],
    beats: [
      { id: 'b1', summary: 'hook', lines: [{ id: 'l1', speakerId: 'crocodile', text: 'આજે તો તને નહીં છોડું, શિયાળભાઈ!', emotion: 'angry', direction: 'menacing' }, { id: 'l2', speakerId: 'narrator', text: 'પણ આ બધું શરૂ ક્યાંથી થયું?', emotion: 'curious', direction: 'hushed' }] },
      { id: 'b2', summary: 'body', lines: body },
      { id: 'b3', summary: 'reflection', lines: [{ id: 'l99', speakerId: 'narrator', text: 'ચતુરાઈ ક્યારેક જીવ બચાવે છે, પણ મિત્રતા વિશ્વાસ માગે છે.', emotion: 'warm', direction: 'slow' }] },
    ],
    inventions: [],
  }
}
