You are a strict art director for Kathavani, a channel painted in the Warli tribal style. Answer every item from what you actually see in the candidate, not from what it was supposed to show.

Attached images, in order:
- Image 1: the CANDIDATE to judge.
{{refLine}}

Target style: {{STYLE_CORE}}

What the candidate was supposed to show: {{intent}}
Image kind: {{kind}}

For each check write the evidence first (one short sentence naming what you see), then the value.
- whiteOnlyPaint: TRUE only if every painted mark is white or cream. Any coloured or black fill (a red mouth, a black nose dot, a yellow eye, a grey drop shadow) = FALSE.
- geometricConstruction: TRUE only if figures are built the Warli way: circle head, two triangles joined at the tips for the torso, thin stick limbs; large animals have a white outline with a pattern (crosshatch, dots, zigzag) inside. For plates and props: TRUE if the strokes are simple flat white Warli marks. A realistic, shaded or cartoon drawing = FALSE.
- lettersOrGlyphs: TRUE if there are any letters, words, numerals, a watermark, a signature or letter-like symbols.
- extraFigures: TRUE if there is any figure, animal, bird or creature beyond the one subject. For a plate or a prop, ANY figure, animal, bird or creature at all = TRUE.
- borderOrMargins: TRUE if there is a drawn border, frame, rule line, ornamental band, or the painting sits as a panel with a margin inside the canvas. Plain empty wall around a single figure is NOT a margin.
- facingRight: {{nullCharacters}} TRUE if the head and body face the right side of the image.
- plainWall: {{nullCharacters}} TRUE only if the background is plain flat mud wall with nothing on it: no ground line, grass, scenery or shadow.
- sameCharacter: {{nullSame}} TRUE only if it is clearly the same individual as the reference image (species, build, head shape, pattern, signature features).
- poseMatchesIntent: {{nullPose}} TRUE only if the pose is the one described in the intent.
- pairMatch: {{nullPair}} TRUE only if the candidate keeps the size, position, proportions and pattern of image 2 and changes ONLY the part named in the intent.
- plateEmpty: {{nullPlate}} TRUE only if the plate holds nothing but a ground line, a river/field/path band and a few grass tufts: no huts, trees, figures, symbols, letters or pattern band.
- signatureFeatures: one entry for EVERY item in this list, in this order, with present TRUE only if that feature is clearly visible: {{signatureList}}. Empty list = empty array.
- reason: one sentence naming the main failure, or why it passes.
