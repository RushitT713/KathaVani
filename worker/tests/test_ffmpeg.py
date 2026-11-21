from kv_worker.ffmpeg import probe


def test_probe_missing_binary():
    assert probe("definitely-not-ffmpeg-xyz")["found"] is False


def test_probe_real_ffmpeg_has_libass_and_harfbuzz():
    info = probe("ffmpeg")
    assert info["found"], "FFmpeg not on PATH (install the gyan.dev full build)"
    assert info["libass"] and info["harfbuzz"], "FFmpeg build lacks libass/harfbuzz (needed for Gujarati subtitles)"
