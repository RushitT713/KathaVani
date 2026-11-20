# Connected dashboard verification

The live test projects are in the isolated local MongoDB database `kathavani_connected_demo`. The existing `.env` was preserved. See [STUDIO.md](STUDIO.md) for startup and configuration.

## Completed checks

- Five backend regressions pass, including real FFmpeg rendering, Gujarati captions and thumbnail, ZIP integrity, queue deduplication, expired lease recovery, stale-result rejection, revision conflicts and quota retry recovery.
- Frontend production build passes. Lint reports two existing unused catch-variable warnings in the landing page.
- Chromium checks pass for saving a story, queued analysis, reload, project switching, desktop and mobile layouts.
- Browser media checks pass for video playback, package download, sound-library upload, cue placement, preview invalidation, approval and export.
- The Jackal and Crocodile story completed real Gemini screenplay and speech generation, Cloudflare character/location/shot generation and FFmpeg export. Its measured duration is 53.7 seconds against the 60-second test target. Targets guide writing; actual performances determine the cut.
- Export copies the approved preview without re-encoding. Captions use measured line durations, with proportional timing for chunks inside each line.

## Pending external validation

The quiet story, *પાણીની થાળી*, completed its screenplay, character sheets, location references and eight shot images. Its first spoken line generated successfully. Gemini then returned HTTP 429 stating a free-tier limit of 10 TTS requests per day. The next line's job is persisted as waiting with the provider retry time. Its remaining voice clips and final export still need a live run after quota resets. Use **Generate missing voice clips** in Voices & sound to queue the remaining lines; completed clips are reused.

Artwork is subject to human approval. Full scene references initially introduced an unwanted jackal into the unrelated story. The versioned v3 reference preparation uses texture/background and ornament samples from the five original paintings, together with the style prompt and approved character/location references. This removed that observed cast leak in the regenerated scene. Style and acting still need creative review, and users can regenerate or upload replacements.

Music and effects require user-supplied licensed files. The browser mix check used an original synthesized test chime. No external music licence is implied by the test package.
