// A cloth for each fork, woven from its name. The front page weaves the same one while someone types: see app/copy.txt.
const DYES = [[47, 63, 158], [168, 38, 58], [233, 185, 58], [31, 107, 84], [244, 241, 232], [26, 35, 64]];
for (const cloth of document.querySelectorAll("canvas[data-weave]")) {
  let seed = 2166136261;
  for (const letter of cloth.dataset.weave.toLowerCase()) seed = Math.imul(seed ^ letter.codePointAt(0), 16777619);
  const next = (most) => { seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 1; return ((seed >>> 8) % most); };
  const half = [];
  for (let i = 0, last = -1; i < 6; i++) { let dye = next(DYES.length); if (dye === last) dye = (dye + 1) % DYES.length; last = dye; half.push(...Array(i % 2 ? 1 + next(4) : 6 + next(14)).fill(DYES[dye])); }
  const threads = [...half, ...half.toReversed()], wide = cloth.width = Math.ceil(cloth.clientWidth / 3), high = cloth.height = Math.ceil(cloth.clientHeight / 3);
  const pen = cloth.getContext("2d"), picture = pen.createImageData(wide, high);
  for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) {
    const over = (x + y) % 4 < 2, dye = threads[(over ? x : y) % threads.length], shade = over ? 1 : 0.9;
    picture.data.set([dye[0] * shade, dye[1] * shade, dye[2] * shade, 255], (y * wide + x) * 4);
  }
  pen.putImageData(picture, 0, 0);
}
