"""Render timeline (M4): title card → shots (durations from the line audio, FR-23) → end card, line offsets, transitions.

Line offsets follow server lib/durations.js lineOffsets: a 0.35 s lead-in, then the shot's lines back to back.
Transitions out of a shot: `dip-black` when planned, a dissolve when the location changes (or planned), else a cut;
the last shot dips to the end card.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from bson import ObjectId

from .motion import FPS

TITLE_SEC, END_SEC = 3.0, 3.0
LEAD_IN_SEC = 0.35
DISSOLVE_FRAMES, DIP_FRAMES = 12, 16


@dataclass
class Line:
    id: str
    target: str  # speaker: a character key or "narrator"
    text: str
    start: float  # global seconds
    dur: float
    rms: list[float]
    audio: str | None  # storage-relative path of the processed WAV
    emotion: str = ""  # the screenplay line's emotion (living tableau key poses)


@dataclass
class ShotSpan:
    shot: dict
    start: float
    dur: float
    lines: list[Line] = field(default_factory=list)
    trans_out: str = "cut"  # cut | dissolve | dip
    key_moment: bool = False

    @property
    def end(self) -> float:
        return self.start + self.dur


@dataclass
class Timeline:
    title: dict
    shots: list[ShotSpan]
    total: float

    @property
    def frames(self) -> int:
        return int(round(self.total * FPS))

    def lines(self) -> list[Line]:
        return [ln for s in self.shots for ln in s.lines]


def shot_seconds(shot: dict) -> float:
    return float(shot.get("durationSec") or shot.get("plannedSeconds") or 4.0)


def transition_out(shot: dict, nxt: dict | None) -> str:
    if nxt is None or shot.get("transition") == "dip-black":
        return "dip"
    if nxt.get("locationKey") != shot.get("locationKey") or shot.get("transition") == "dissolve":
        return "dissolve"
    return "cut"


def build_timeline(shots: list[dict], lines: dict[str, dict], audio: dict[str, dict], *, title: dict | None = None,
                   key_moments: list[str] | None = None, title_sec: float = TITLE_SEC, end_sec: float = END_SEC) -> Timeline:
    """shots in order; lines: id → {speakerId, target, text}; audio: lineId → LineAudio-like {durationSec, rms, path}."""
    spans, t = [], title_sec
    km = set(key_moments or [])
    for i, s in enumerate(shots):
        dur = shot_seconds(s)
        span = ShotSpan(shot=s, start=t, dur=dur, trans_out=transition_out(s, shots[i + 1] if i + 1 < len(shots) else None),
                        key_moment=s.get("shotId") in km)
        at = LEAD_IN_SEC
        for lid in s.get("lineIds") or []:
            a = audio.get(lid) or {}
            ld = float(a.get("durationSec") or 0)
            ln = lines.get(lid) or {}
            span.lines.append(Line(id=lid, target=ln.get("target") or ln.get("speakerId") or "narrator", text=ln.get("text") or "",
                                   start=round(t + at, 3), dur=ld, rms=list(a.get("rms") or []), audio=a.get("path"),
                                   emotion=ln.get("emotion") or ""))
            at += ld
        spans.append(span)
        t += dur
    return Timeline(title=title or {}, shots=spans, total=round(t + end_sec, 3))


def load_timeline(db, project_id, *, shot_ids: list[str] | None = None, title_sec: float = TITLE_SEC, end_sec: float = END_SEC) -> Timeline:
    """Read the project's current shots, screenplay lines and line audio from Mongo. `shot_ids` keeps only those
    shots (in storyboard order): a test excerpt."""
    pid = ObjectId(str(project_id))
    project = db["projects"].find_one({"_id": pid}) or {}
    shots = list(db["shots"].find({"projectId": pid, "archived": False}).sort("order", 1))
    if shot_ids is not None:
        shots = [s for s in shots if s.get("shotId") in set(shot_ids)]
    sp_doc = project.get("screenplay") or {}
    # same rule as server lib/lineVoice.js speakerVoices: speakerId → 'narrator' | characterKey
    targets = {s.get("id"): ("narrator" if s.get("characterKey") == "narrator" or s.get("id") == "narrator" else s.get("characterKey"))
               for s in sp_doc.get("speakers") or []}
    lines = {}
    for b in sp_doc.get("beats", []):
        for ln in b.get("lines", []):
            sp = ln.get("speakerId") or "narrator"
            lines[ln["id"]] = {"speakerId": sp, "target": targets.get(sp) or sp, "text": ln.get("text") or "", "emotion": ln.get("emotion") or ""}
    audio = {}
    for la in db["lineaudios"].find({"projectId": pid, "assetId": {"$ne": None}}):
        asset = db["assets"].find_one({"_id": la["assetId"]}, {"path": 1}) or {}
        audio[la["lineId"]] = {"durationSec": la.get("durationSec"), "rms": la.get("rms") or [], "path": asset.get("path")}
    km = ((project.get("render") or {}).get("keyMoments")) or []
    return build_timeline(shots, lines, audio, title=project.get("title") or {}, key_moments=km, title_sec=title_sec, end_sec=end_sec)
