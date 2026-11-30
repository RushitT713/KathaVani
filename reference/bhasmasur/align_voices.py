"""
Ask Gemini (text model, NOT TTS, so no TTS quota) to find where each line starts and ends
in the raw speaker recordings. Writes audio\\align.json; Claude re-cuts the lines from it.

Run from D:\\bhasmasur:
    D:\\kathavani-fyp\\worker\\.venv\\Scripts\\python align_voices.py
"""
import os, sys, json, base64, urllib.request, urllib.error, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_voices as mv

HERE = os.path.dirname(os.path.abspath(__file__))
MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"]

def ask(key, model, wav, lines):
    listing = "\n".join(f'{i}: {t}' for i, t in lines)
    prompt = (
        "This Gujarati audio is ONE speaker reading these lines in this exact order, with a pause between lines:\n"
        f"{listing}\n\n"
        "For EVERY line give the time (in seconds, 2 decimals) where its first word starts and its last word ends. "
        "Listen carefully to the words; do not guess from durations. Lines never overlap and appear in order. "
        'Return only JSON: [{"id": "...", "start": 0.0, "end": 0.0}, ...]'
    )
    body = {"contents": [{"role": "user", "parts": [
                {"inline_data": {"mime_type": "audio/wav", "data": base64.b64encode(open(wav, "rb").read()).decode()}},
                {"text": prompt}]}],
            "generationConfig": {"response_mime_type": "application/json", "temperature": 0}}
    req = urllib.request.Request(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        data=json.dumps(body).encode(), method="POST",
        headers={"x-goog-api-key": key, "content-type": "application/json"})
    r = json.loads(urllib.request.urlopen(req, timeout=300).read())
    return json.loads(r["candidates"][0]["content"]["parts"][0]["text"])

def main():
    key = mv.api_key()
    out = {}
    for spk in ["narrator", "asura", "shiva"]:
        wav = os.path.join(HERE, "audio", f"_raw_{spk}.wav")
        lines = [(i, t) for i, s, t in mv.LINES if s == spk]
        for model in MODELS:
            try:
                print(f"{spk}: asking {model} ...", flush=True)
                res = ask(key, model, wav, lines)
                out[spk] = res
                for r in res: print(f"  {r['id']}  {r['start']:7.2f} -> {r['end']:7.2f}")
                break
            except urllib.error.HTTPError as e:
                print(f"  {model} failed: {e.code} {e.read().decode()[:200]}"); time.sleep(2)
            except Exception as e:
                print(f"  {model} failed: {e}"); time.sleep(2)
    json.dump(out, open(os.path.join(HERE, "audio", "align.json"), "w"), indent=1)
    print("saved audio\\align.json, tell Claude")

if __name__ == "__main__":
    main()
