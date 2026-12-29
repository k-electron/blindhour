// Prints every voiced line in src/content/story.ts as JSON. Hush only texts, so she has no audio.
const story = await import(new URL('../../src/content/story.ts', import.meta.url).href);

const lines = [
  ...story.BEATS.filter((b) => b.kind !== 'text').flatMap((b) => b.lines),
  ...story.WICK_TAPES.flatMap((t) => t.lines),
  ...Object.values(story.BARKS).flat(),
];
const voiced = lines.filter((l) => l.who !== 'hush').map(({ id, who, text }) => ({ id, who, text }));
process.stdout.write(JSON.stringify(voiced));
