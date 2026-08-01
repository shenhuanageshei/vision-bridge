/**
 * @ti-agent/vision-bridge — prompt templates.
 *
 * Pure functions, no side effects, no dependencies.
 */

import { primitivePromptShape } from './grounding/prompts-shape.js'
import { safeSection, truncate } from './grounding/utils.js'
import { formatStructuredVisionNote } from './grounding/formatters.js'
import type { VisionCapabilities, StructuredAnalysis } from './types.js'

// ─── Basic (free-text output) — works with any vision model ───

export function basicPrompt(userRequest: string): string {
  return [
    'Analyze this image for another text-only model.',
    'Return a concise paper note with these exact sections:',
    'image_overview: fixed basic description of what the image is.',
    'visible_text: important OCR or readable text.',
    'objects_and_layout: important objects, positions, counts, and relationships.',
    'charts_or_data: chart/table/data details if present; otherwise say none.',
    'user_request: restate the user\'s request in one short sentence.',
    'user_request_answer: answer the user\'s request using the image when possible.',
    'evidence: the visual evidence supporting that answer.',
    'uncertainty: anything unclear, hidden, or guessed.',
    'Do not mention that you are a tool or a separate model.',
    '',
    `User request:\n${userRequest || '(no explicit text request)'}`,
  ].join('\n')
}

// ─── Structured (JSON output) — for models with grounding support ───

/**
 * Structured prompt that asks the vision model for one JSON object. The
 * embedded `visual_primitives` example shape is selected by capabilities.
 *
 * Accepts either:
 *   - a VisionCapabilities object (preferred), where outputFormat selects the
 *     qwen / gemini / anchor / hanako JSON shape, OR
 *   - the legacy `{ boxes, points, boxOrder }` sugar (boxes/points are mapped
 *     onto the capability flags), for backward compatibility.
 *
 * NOTE: gemini outputFormat MUST be paired with boxOrder 'yxyx'.
 */
export function structuredPrompt(
  userRequest: string,
  opts?: VisionCapabilities | { boxes?: boolean; points?: boolean; boxOrder?: string },
): string {
  const caps = normalizePromptOpts(opts)
  const shape = primitivePromptShape(caps)

  return [
    'Analyze this image for another text-only model.',
    'Return only one valid JSON object. Do not wrap it in Markdown.',
    'Use this exact shape:',
    '{',
    '  "image_overview": "fixed basic description",',
    '  "visible_text": ["OCR text"],',
    '  "objects_and_layout": "objects, positions, relationships",',
    '  "charts_or_data": "chart details or none",',
    '  "user_request": "the user request in one sentence",',
    '  "user_request_answer": "answer using the image when possible",',
    '  "evidence": "visual evidence for the answer",',
    '  "uncertainty": "anything unclear, hidden, or guessed",',
    ...shape.slice(0, 2),
    '}',
    shape[2],
    caps.points
      ? 'You may include point or center coordinates as [x, y] normalized to 0-1000.'
      : 'Do not output point primitives.',
    'Include only coordinates relevant to the user request.',
    'Do not mention that you are a tool or a separate model.',
    '',
    `User request:\n${userRequest || '(no explicit text request)'}`,
  ].join('\n')
}

// ─── Output formatting ───

const SECTIONS = [
  'image_overview', 'visible_text', 'objects_and_layout',
  'charts_or_data', 'user_request', 'user_request_answer',
  'evidence', 'uncertainty',
] as const

/**
 * Render a structured-analysis JSON payload into a note. When the payload
 * contains visual primitives (visual_primitives / visual_anchors / anchors),
 * they are normalized and appended as a `<visual-primitives>` block — this
 * fixes the original behavior where coordinates were requested but dropped.
 */
export function formatNote(
  analysis: Record<string, unknown>,
  capabilities?: VisionCapabilities,
): string {
  const hasPrimitives =
    Array.isArray(analysis.visual_primitives) ||
    Array.isArray(analysis.visual_anchors) ||
    Array.isArray(analysis.anchors)

  if (hasPrimitives) {
    return formatStructuredVisionNote(analysis as StructuredAnalysis, capabilities)
  }

  const sections = SECTIONS.map(k => `${k}: ${safeSection(analysis[k] as string | string[] | undefined)}`)
  return truncate(sections.join('\n'))
}

export function formatErrorNote(raw: string, userRequest: string): string {
  return [
    'image_overview: vision analysis unavailable.',
    'visible_text: none.',
    'objects_and_layout: none.',
    'charts_or_data: none.',
    `user_request: ${userRequest}`,
    'user_request_answer: The vision model returned an unparseable response.',
    `evidence: raw excerpt: ${raw.slice(0, 700)}`,
    'uncertainty: analysis incomplete.',
  ].join('\n')
}

// ─── Internal ───

/** Coerce legacy `{boxes,points,boxOrder}` sugar into a VisionCapabilities. */
function normalizePromptOpts(
  opts?: VisionCapabilities | { boxes?: boolean; points?: boolean; boxOrder?: string },
): VisionCapabilities {
  if (!opts) return {}
  if ('outputFormat' in opts && (opts as VisionCapabilities).outputFormat) {
    return opts as VisionCapabilities
  }
  // legacy sugar
  const sugar = opts as { boxes?: boolean; points?: boolean; boxOrder?: string }
  return {
    boxes: sugar.boxes,
    points: sugar.points,
    boxOrder: sugar.boxOrder === 'yxyx' ? 'yxyx' : 'xyxy',
    outputFormat: 'hanako',
  }
}

