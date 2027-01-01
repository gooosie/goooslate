import type { SubtitleTopic } from '@shared/types';
import type { CaptionTrack } from './tracks';

// Count distinct concepts, so repeating an ambiguous word like "value"
// hundreds of times cannot establish a topic. Require a specific anchor.
const topics: { topic: SubtitleTopic; anchor: RegExp; terms: RegExp[] }[] = [
  {
    topic: 'painting',
    anchor: /\b(paint(ing|er|ed)?s?|sketch(ing|es)?|brush(es|work)?|line art|drawings?|illustrat(ion|or|ing)s?|photoshop)\b/i,
    terms: [
      /\bpaint(ing|er|ed)?s?\b/i, /\b(draw(ing)?s?|sketch(ing|es)?|line art)\b/i,
      /\bbrush(es|work)?\b/i, /\bcolou?rs?\b/i, /\bvalues?\b/i, /\bcomposition\b/i,
      /\b(shading|shadows?)\b/i, /\b(highlights?|lighting)\b/i, /\blayers?\b/i,
      /\b(contrast|perspective|palette|canvas)\b/i, /\b(render(ing)?|details?)\b/i,
    ],
  },
  {
    topic: 'programming',
    anchor: /\b(javascript|typescript|python|html|css|compiler|debug(ging)?|variables?|programming|source code|api|npm)\b/i,
    terms: [
      /\b(javascript|typescript|python|html|css|programming)\b/i, /\bcode\b/i,
      /\b(variables?|constants?)\b/i, /\bfunctions?\b/i, /\b(api|npm)\b/i,
      /\b(return|arguments?|parameters?)\b/i, /\b(compile[rs]?|debug(ging)?)\b/i,
      /\b(react|components?|props)\b/i, /\b(arrays?|strings?|objects?)\b/i,
      /\b(values?|methods?)\b/i, /\b(classes|modules?|imports?)\b/i,
    ],
  },
  {
    topic: '3d',
    anchor: /\b(blender|meshes|mesh|vertices|uv map|viewport|shaders?|polygons?)\b/i,
    terms: [
      /\b(blender|3d)\b/i, /\b(mesh(es)?|polygons?)\b/i, /\b(vertex|vertices)\b/i,
      /\b(uv|textures?)\b/i, /\b(viewport|modifiers?)\b/i, /\b(materials?|shaders?)\b/i,
      /\brender(ing)?\b/i, /\b(extrude|bevel|subdivision)\b/i, /\b(nodes?|normals?)\b/i,
    ],
  },
];

export function detectSubtitleTopic({ language, cues }: CaptionTrack): SubtitleTopic | undefined {
  if (language && !/^en(?:-|$)/i.test(language)) return;
  // Bound the local scan even for multi-hour videos. No title, URL or
  // sampled lines are included in the message to the background worker.
  const count = Math.min(cues.length, 240);
  const sample = Array.from({ length: count }, (_, i) =>
    cues[Math.floor(i * cues.length / count)].text.slice(0, 160)
  ).join(' ');
  const [best, next] = topics.map(({ topic, anchor, terms }) => ({
    topic,
    score: anchor.test(sample) ? terms.filter(term => term.test(sample)).length : 0,
  })).sort((a, b) => b.score - a.score);
  if (best.score >= 4 && best.score >= next.score + 2) return best.topic;
}
