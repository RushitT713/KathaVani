import wave,numpy as np,importlib.util
sp=importlib.util.spec_from_file_location('mv','make_voices.py');mv=importlib.util.module_from_spec(sp);sp.loader.exec_module(mv)
CUTS={'narrator':[10.58,24.32,30.02,34.19,39.58,54.12,66.17,72.65,112.44,119.48,130.15],
      'asura':[9.46,22.5,32.03,35.92],'shiva':[7.13,9.45]}
for spk,cuts in CUTS.items():
    w=wave.open(f'/mnt/user-data/uploads/bhasmasur/audio/_raw_{spk}.wav');R=w.getframerate();x=np.frombuffer(w.readframes(w.getnframes()),np.int16)
    parts=np.split(x,[int(c*R) for c in cuts]); ids=[l for l in mv.LINES if l[1]==spk]
    assert len(parts)==len(ids)
    for (lid,_,t),p in zip(ids,parts):
        p=mv.trim(p); mv.save(f'/mnt/user-data/uploads/bhasmasur/audio/{lid}_{spk}.wav',p); print(lid,round(len(p)/R,2),t[:30])
