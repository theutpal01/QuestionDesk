import { z } from 'zod';
import { MAX_AGE, unsentKey } from './unsent-list';

/**
 * Keeps edits the server has not accepted yet on this device. The API only
 * stores complete questions, so without this a half-written one is lost when
 * the page closes.
 */

// The API requires a description; an unfinished question may not have one yet.
const imageSchema = z.object({
  url: z.string().startsWith('https://i.ibb.co/'),
  altText: z.string(),
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
  byteSize: z.number(),
});
const fieldsSchema = z.object({
  round: z.enum(['r0', 'r1']),
  domainSlug: z.string(),
  subdomain: z.string(),
  type: z.enum(['mcq', 'coding', 'written']),
  title: z.string(),
  prompt: z.string(),
  questionImage: imageSchema.optional(),
  options: z
    .array(
      z.object({
        id: z.uuid(),
        text: z.string(),
        image: imageSchema.optional(),
      }),
    )
    .length(4),
  correctOptions: z.array(z.string()),
  answerMode: z.enum(['single', 'multiple']),
  explanation: z.string(),
  source: z.string(),
  tags: z.string(),
  duration: z.number().int().positive(),
  language: z.string(),
  codeLanguage: z.string(),
  codeBlock: z.string(),
  sampleInput: z.string(),
  sampleOutput: z.string(),
  constraints: z.string(),
  referenceSolution: z.string(),
  rubric: z.string(),
  difficulty: z.string(),
});
const unsentSchema = z.object({
  savedAt: z.number(),
  version: z.number(),
  fields: fieldsSchema,
});
export type UnsentFields = z.infer<typeof fieldsSchema>;
export type UnsentDraft = z.infer<typeof unsentSchema>;

export function hasContent(fields: UnsentFields) {
  return Boolean(
    fields.questionImage ||
    fields.options.some((option) => option.text.trim() || option.image) ||
    [
      fields.title,
      fields.prompt,
      fields.codeBlock,
      fields.explanation,
      fields.rubric,
      fields.source,
      fields.tags,
    ].some((value) => value.trim()),
  );
}

/** Returns false when the browser cannot keep the copy. */
export function keepUnsent(
  storage: Storage,
  userId: string,
  questionId: string | undefined,
  draft: UnsentDraft,
) {
  try {
    storage.setItem(unsentKey(userId, questionId), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function readUnsent(
  storage: Storage,
  userId: string,
  questionId?: string,
  now = Date.now(),
): UnsentDraft | null {
  try {
    const stored = storage.getItem(unsentKey(userId, questionId));
    if (!stored) return null;
    const parsed = unsentSchema.safeParse(JSON.parse(stored));
    if (parsed.success && now - parsed.data.savedAt < MAX_AGE)
      return parsed.data;
    storage.removeItem(unsentKey(userId, questionId));
  } catch {
    // Storage can be blocked, or hold something unreadable.
  }
  return null;
}

export function dropUnsent(
  storage: Storage,
  userId: string,
  questionId?: string,
) {
  try {
    storage.removeItem(unsentKey(userId, questionId));
  } catch {
    // Nothing was kept if storage is blocked.
  }
}

/** After a save, edits typed meanwhile belong to the saved question. */
export function moveUnsent(
  storage: Storage,
  userId: string,
  from: string | undefined,
  to: string,
  version: number,
) {
  const draft = readUnsent(storage, userId, from);
  if (draft) keepUnsent(storage, userId, to, { ...draft, version });
  if (from !== to) dropUnsent(storage, userId, from);
}
