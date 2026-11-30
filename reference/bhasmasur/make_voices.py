"""
Bhasmasur voices: Gemini TTS, one request per speaker (5 requests total, fits the free 10/day quota).

Each speaker's lines are sent together, separated by long pauses; the audio is then split
at the N-1 longest silences, so every line becomes its own WAV:  audio/L01_narrator.wav ...

Setup (once): needs only numpy (already in the worker venv)
Run:
    python make_voices.py
Re-do only some speakers:
    python make_voices.py shiva mohini

The API key is read from D:\\kathavani-fyp\\.env (GEMINI_API_KEY or GOOGLE_API_KEY).
Never paste the key into chat.
"""
import os, sys, re, wave, json
import numpy as np

ENV_FILE = r"D:\kathavani-fyp\.env"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "audio")
MODEL = os.environ.get("TTS_MODEL", "gemini-3.8-flash-tts")
RATE = 24000

VOICES = {"narrator": "Sulafat", "asura": "Algenib", "shiva": "Charon", "mohini": "Kore", "vishnu": "Schedar"}

LINES = [
 ("L01", "narrator", "ઘણા સમય પહેલાંની વાત છે. હિમાલયના ઊંચા પર્વતો વચ્ચે, કૈલાસ પર ભગવાન શિવ અને માતા પાર્વતી રહેતાં હતાં."),
 ("L02", "narrator", "એ જ પર્વતોની તળેટીમાં ભસ્માસુર નામનો એક અસુર કઠોર તપ કરી રહ્યો હતો. વરસાદ આવે કે તડકો પડે, તે એક પગે ઊભો રહીને શિવનું નામ જપતો રહ્યો."),
 ("L03", "asura",    "ૐ નમઃ શિવાય… હે મહાદેવ, મને દર્શન આપો!"),
 ("L04", "narrator", "વર્ષોના તપથી ભોળાનાથ પ્રસન્ન થયા અને તેની સામે પ્રગટ થયા."),
 ("L05", "shiva",    "વત્સ, હું તારા તપથી પ્રસન્ન છું. માગ, શું વરદાન જોઈએ છે?"),
 ("L06", "asura",    "પ્રભુ, મને એવું વરદાન આપો કે હું જેના માથા પર હાથ મૂકું, તે તરત જ બળીને ભસ્મ થઈ જાય!"),
 ("L07", "narrator", "ભોળાનાથ તો ભોળા. કશું વિચાર્યા વગર બોલ્યા—"),
 ("L08", "shiva",    "તથાસ્તુ!"),
 ("L09", "narrator", "પણ વરદાન મળતાં જ અસુરની આંખોમાં લોભ ચમક્યો."),
 ("L10", "asura",    "હા હા હા! પહેલાં આ વરદાન તમારા પર જ અજમાવી જોઉં!"),
 ("L11", "narrator", "ભગવાન શિવ ત્યાંથી નીકળી પડ્યા. પર્વતો, નદીઓ અને જંગલો પાર કરતા તે દોડતા રહ્યા, અને ભસ્માસુર તેમની પાછળ પાછળ."),
 ("L12", "asura",    "ક્યાં સુધી ભાગશો, મહાદેવ?"),
 ("L13", "narrator", "આ બધું વૈકુંઠમાંથી ભગવાન વિષ્ણુ જોઈ રહ્યા હતા. શિવની મદદ કરવા તેમણે એક સુંદર મોહિનીનું રૂપ લીધું."),
 ("L14", "narrator", "જંગલમાં મોહિનીને જોતાં જ ભસ્માસુર શિવને ભૂલી ગયો."),
 ("L15", "asura",    "હે સુંદરી, તું કોણ છે? મારી સાથે લગ્ન કરીશ?"),
 ("L16", "mohini",   "જરૂર કરીશ… પણ પહેલાં તારે મારી જેમ જ નૃત્ય કરવું પડશે."),
 ("L17", "narrator", "મોહિની નાચવા લાગી, અને ભસ્માસુર તેની નકલ કરવા લાગ્યો. તાલે તાલે, પગલે પગલે… ત્યાં જ મોહિનીએ ધીમેથી પોતાનો હાથ પોતાના માથા પર મૂક્યો. નૃત્યમાં મગ્ન ભસ્માસુરે પણ એવું જ કર્યું—"),
 ("L18", "narrator", "અને ક્ષણભરમાં તે પોતે જ બળીને ભસ્મ થઈ ગયો!"),
 ("L19", "narrator", "મોહિનીના સ્થાને ભગવાન વિષ્ણુ પ્રગટ થયા, અને ભગવાન શિવે રાહતનો શ્વાસ લીધો."),
 ("L20", "shiva",    "આભાર, નારાયણ."),
 ("L21", "vishnu",   "મહાદેવ, જે શક્તિ ખોટા હેતુ માટે માગવામાં આવે, તે અંતે પોતાનો જ નાશ કરે છે."),
 ("L22", "narrator", "શક્તિ સાથે સમજ પણ જોઈએ."),
]

def api_key():
    k = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if k: return k
    root = r"D:\kathavani-fyp"
    files = [ENV_FILE] + [os.path.join(root, d, ".env") for d in ("server", "worker", "client")]
    for f in files:
        if not os.path.exists(f): continue
        for line in open(f, encoding="utf-8"):
            m = re.match(r"\s*([A-Z_]*(GEMINI|GOOGLE)[A-Z_]*KEY[A-Z_0-9]*)\s*=\s*(.+)", line)
            if m and m.group(3).strip().strip('"').strip("'"):
                print(f"using {m.group(1)} from {f}")
                return m.group(3).strip().strip('"').strip("'")
    sys.exit("No Gemini key found. Looked in: " + ", ".join(files))

def tts(key, texts, styles, voice):
    """Gemini Interactions API (same format the Kathavani server uses). One turn per line."""
    import urllib.request, base64
    content = []
    for i, (t, st) in enumerate(zip(texts, styles)):
        txt = t + (" <long pause>" if i < len(texts) - 1 else "")
        item = {"type": "text", "text": txt}
        if st: item["annotations"] = [{"type": "speech_metadata", "style": st}]
        content.append(item)
    payload = {"model": MODEL, "input": [{"type": "user_input", "content": content}],
               "response_format": {"type": "audio"},
               "generation_config": {"speech_config": [{"voice": voice}]}, "store": False}
    req = urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/interactions",
                                 data=json.dumps(payload).encode(), method="POST",
                                 headers={"x-goog-api-key": key, "content-type": "application/json"})
    try:
        body = json.loads(urllib.request.urlopen(req, timeout=300).read())
    except urllib.error.HTTPError as e:
        sys.exit(f"API error {e.code}: {e.read().decode()[:800]}")
    blocks = [c for st in body.get("steps", []) for c in st.get("content", []) if c.get("type") == "audio" and c.get("data")]
    if body.get("output_audio", {}).get("data"): blocks.append(body["output_audio"])
    if not blocks: sys.exit("No audio in response: " + json.dumps(body)[:500])
    data = base64.b64decode(blocks[-1]["data"])
    if data[:4] == b"RIFF":
        import io
        with wave.open(io.BytesIO(data)) as w: data = w.readframes(w.getnframes())
    return np.frombuffer(data, dtype=np.int16)

STYLES = {
 "narrator": "a warm, calm storyteller telling an old tale to children, unhurried",
 "asura": "a deep, rough, menacing demon voice",
 "shiva": "a calm, deep, compassionate divine voice",
 "mohini": "a sweet, graceful, gently teasing young woman",
 "vishnu": "a serene, wise, gentle divine voice",
}
LINE_STYLE = {"L03": "devout, pleading", "L06": "greedy, eager", "L08": "a single calm blessing word",
              "L10": "evil laughter, then threatening", "L12": "mocking, shouting while running",
              "L15": "charmed, flattering", "L18": "dramatic, slow", "L22": "a gentle moral, slow and clear"}

def save(path, x):
    with wave.open(path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(x.astype(np.int16).tobytes())

def silences(x, thr_db=-40, min_len=0.25):
    """Return (start, end) sample ranges of silence, using 20 ms frames."""
    f = int(0.02 * RATE); n = len(x) // f
    rms = np.sqrt(np.mean(x[:n * f].astype(np.float64).reshape(n, f) ** 2, axis=1) + 1e-9)
    db = 20 * np.log10(rms / 32768)
    quiet = db < thr_db
    out, i = [], 0
    while i < n:
        if quiet[i]:
            j = i
            while j < n and quiet[j]: j += 1
            if (j - i) * f >= min_len * RATE: out.append((i * f, j * f))
            i = j
        else: i += 1
    return out

def trim(x, pad=0.12):
    s = silences(x, min_len=0.0)
    lead = s[0][1] if s and s[0][0] == 0 else 0
    tail = s[-1][0] if s and s[-1][1] >= len(x) - int(0.02 * RATE) else len(x)
    p = int(pad * RATE)
    return x[max(0, lead - p): min(len(x), tail + p)]

def main():
    os.makedirs(OUT, exist_ok=True)
    want = set(sys.argv[1:]) or set(VOICES)
    key = api_key()
    for spk in VOICES:
        if spk not in want: continue
        mine = [l for l in LINES if l[1] == spk]
        # long pause between lines so the split is clean
        print(f"{spk}: {len(mine)} lines, voice {VOICES[spk]} ...", flush=True)
        styles = [STYLES[spk] + (", " + LINE_STYLE[l] if l in LINE_STYLE else "") for l, _, _ in mine]
        x = tts(key, [t for _, _, t in mine], styles, VOICES[spk])
        save(os.path.join(OUT, f"_raw_{spk}.wav"), x)
        if len(mine) == 1:
            parts = [x]
        else:
            gaps = sorted(silences(x), key=lambda g: g[1] - g[0], reverse=True)[: len(mine) - 1]
            if len(gaps) < len(mine) - 1:
                print(f"  !! could only find {len(gaps)+1} parts; kept _raw_{spk}.wav, tell Claude"); continue
            cuts = sorted((a + b) // 2 for a, b in gaps)
            parts = np.split(x, cuts)
        for (lid, _, t), p in zip(mine, parts):
            p = trim(p)
            save(os.path.join(OUT, f"{lid}_{spk}.wav"), p)
            print(f"  {lid}  {len(p)/RATE:5.2f}s  {t[:40]}")
    json.dump([{"id": i, "speaker": s, "text": t} for i, s, t in LINES],
              open(os.path.join(OUT, "lines.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print("done ->", OUT)

if __name__ == "__main__":
    main()
