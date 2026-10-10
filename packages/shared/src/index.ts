import { z } from 'zod';
export {
  parseMarkdown,
  type MarkdownBlock,
  type MarkdownInline,
} from './markdown.js';
export {
  approvedBankCsv,
  approvedBankXlsx,
  type ApprovedBankExportRow,
} from './bank-export.js';
export {
  recruitmentMcqSheets,
  recruitmentMcqXlsx,
  type RecruitmentMcqExport,
} from './recruitment-export.js';

export const technicalSubdomains = [
  { slug: 'python', name: 'Python' },
  { slug: 'frontend', name: 'Frontend' },
  { slug: 'backend', name: 'Backend' },
  { slug: 'ai-ml', name: 'AI/ML' },
  { slug: 'game-development', name: 'Game Development' },
  { slug: 'cybersecurity', name: 'Cybersecurity' },
  { slug: 'app-development', name: 'App Development' },
] as const;
export type TechnicalSubdomainSlug =
  (typeof technicalSubdomains)[number]['slug'];

export const candidateImageSchema = z.object({
  url: z.string().url(),
  altText: z.string().trim().min(1).max(250),
});
export type CandidateImage = z.infer<typeof candidateImageSchema>;

export const uploadedImageSchema = candidateImageSchema
  .extend({
    mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    byteSize: z
      .number()
      .int()
      .positive()
      .max(5 * 1024 * 1024),
  })
  .refine((image) => {
    try {
      return (
        new URL(image.url).hostname === 'i.ibb.co' &&
        new URL(image.url).protocol === 'https:'
      );
    } catch {
      return false;
    }
  }, 'Image URL must be a public HTTPS ImgBB image URL.');
export type UploadedImage = z.infer<typeof uploadedImageSchema>;
export const imagePlacementSchema = z.enum(['before', 'after']);
export type ImagePlacement = z.infer<typeof imagePlacementSchema>;

const questionContentBaseSchema = z.object({
  title: z.string().trim().min(1).max(240),
  prompt: z.string().trim().min(1).max(20_000),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']),
  durationSeconds: z.number().int().min(1).max(86_400),
  tags: z.array(z.string().trim().min(1).max(50)).max(20),
  source: z.string().trim().max(2000).optional(),
  image: uploadedImageSchema.optional(),
  imagePlacement: imagePlacementSchema.optional(),
  codeBlock: z
    .object({
      language: z.string().trim().min(1).max(40),
      code: z.string().max(20_000),
    })
    .optional(),
});
const mcqOptionContentSchema = z
  .object({
    id: z.uuid(),
    text: z.string().max(2000),
    image: uploadedImageSchema.optional(),
    imagePlacement: imagePlacementSchema.optional(),
  })
  .refine(
    (option) => option.text.trim().length > 0 || option.image !== undefined,
    {
      message: 'Each answer choice needs text, an image, or both.',
    },
  );
export const mcqAnswerModeSchema = z.enum(['single', 'multiple']);
export const questionContentSchema = z.discriminatedUnion('type', [
  questionContentBaseSchema
    .extend({
      type: z.literal('mcq'),
      answerMode: mcqAnswerModeSchema,
      options: z.array(mcqOptionContentSchema).length(4),
      correctOptionIds: z.array(z.uuid()).min(1).max(4),
      explanation: z.string().trim().max(10_000),
    })
    .superRefine((question, context) => {
      if (
        new Set(question.correctOptionIds).size !==
          question.correctOptionIds.length ||
        question.correctOptionIds.some(
          (id) => !question.options.some((option) => option.id === id),
        )
      ) {
        context.addIssue({
          code: 'custom',
          path: ['correctOptionIds'],
          message: 'Choose valid, unique answer choices.',
        });
      }
      if (
        question.answerMode === 'single' &&
        question.correctOptionIds.length !== 1
      ) {
        context.addIssue({
          code: 'custom',
          path: ['correctOptionIds'],
          message: 'Choose exactly one correct answer.',
        });
      }
      if (
        question.answerMode === 'multiple' &&
        question.correctOptionIds.length < 2
      ) {
        context.addIssue({
          code: 'custom',
          path: ['correctOptionIds'],
          message: 'Choose at least two correct answers.',
        });
      }
    }),
  questionContentBaseSchema.extend({
    type: z.literal('coding'),
    language: z.string().trim().min(1).max(40),
    constraints: z.string().max(5000),
    sampleInput: z.string().max(5000),
    sampleOutput: z.string().max(5000),
    referenceSolution: z.string().max(20_000),
    rubric: z.string().max(10_000),
  }),
  questionContentBaseSchema.extend({
    type: z.literal('written'),
    rubric: z.string().max(10_000),
  }),
]);
export type QuestionContent = z.infer<typeof questionContentSchema>;
export const questionDraftSchema = z
  .object({
    round: z.enum(['r0', 'r1']),
    domainSlug: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(80)
      .optional(),
    subdomainSlug: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(80)
      .optional(),
    content: questionContentSchema,
  })
  .refine((draft) => draft.round !== 'r0' || draft.content.type === 'mcq', {
    message: 'Round 0 supports general MCQs only.',
    path: ['content', 'type'],
  })
  .refine(
    (draft) =>
      draft.round !== 'r1' ||
      (draft.domainSlug !== undefined && draft.subdomainSlug !== undefined),
    {
      message: 'Round 1 requires a domain and subdomain.',
      path: ['subdomainSlug'],
    },
  )
  .refine(
    (draft) => draft.round !== 'r0' || draft.subdomainSlug === undefined,
    {
      message: 'Round 0 questions are general and must not select a subdomain.',
      path: ['subdomainSlug'],
    },
  )
  .refine((draft) => draft.domainSlug !== undefined, {
    message: 'Choose a domain for this question.',
    path: ['domainSlug'],
  });

const candidateQuestionBase = z.object({
  title: z.string(),
  prompt: z.string(),
  durationSeconds: z.number().int().positive(),
  image: candidateImageSchema.optional(),
  imagePlacement: imagePlacementSchema.optional(),
  codeBlock: z
    .object({
      language: z.string().min(1).max(40),
      code: z.string().max(20_000),
    })
    .optional(),
});

const candidateOptionSchema = z
  .object({
    id: z.string(),
    text: z.string().max(2_000),
    image: candidateImageSchema.optional(),
    imagePlacement: imagePlacementSchema.optional(),
  })
  .refine(
    (option) => option.text.trim().length > 0 || option.image !== undefined,
    {
      message: 'Each answer choice needs text, an image, or both.',
    },
  );

export const candidateQuestionSchema = z.discriminatedUnion('type', [
  candidateQuestionBase.extend({
    type: z.literal('mcq'),
    answerMode: mcqAnswerModeSchema,
    options: z.array(candidateOptionSchema).length(4),
  }),
  candidateQuestionBase.extend({
    type: z.literal('coding'),
    language: z.string(),
    constraints: z.string(),
    sampleInput: z.string(),
    sampleOutput: z.string(),
  }),
  candidateQuestionBase.extend({ type: z.literal('written') }),
]);

/** Candidate-facing type intentionally has no answer key, explanation, reviewer notes, tests, or solution. */
export type CandidateQuestion = z.infer<typeof candidateQuestionSchema>;

export const reviewStatusSchema = z.enum([
  'DRAFT',
  'PENDING_LEAD',
  'CHANGES_REQUESTED_LEAD',
  'REJECTED_LEAD',
  'PENDING_ADMIN',
  'CHANGES_REQUESTED_ADMIN',
  'REJECTED_ADMIN',
  'APPROVED',
]);
export type ReviewStatus = z.infer<typeof reviewStatusSchema>;

export const contributionRuleSchema = z.enum([
  'SUBMITTED',
  'LEAD_APPROVED',
  'FULLY_APPROVED',
]);
export type ContributionRule = z.infer<typeof contributionRuleSchema>;
