# Recruitment sync reference (for the receiving side)

What QuestionDesk sends to Recruitment, how each authoring feature is
represented, and what the receiver must handle. It describes the code in
`apps/api/src/recruitment-import-data.ts` (content),
`packages/shared/src/index.ts` (schema) and
`apps/api/src/recruitment-sync-worker.ts` (delivery).

"Recruitment today" notes were checked against the Recruitment repository on
2026-12-31.

## 1. The request

```
POST {RECRUITMENT_API_BASE_URL}/api/integrations/questiondesk/v1/import-batches/
Authorization: Bearer qd_<key id>.<secret>
Content-Type: application/json
Idempotency-Key: <same value as source_batch_id>
```

- 1 to 100 questions per batch, 2 MiB at most.
- The body is JSON with sorted keys and no extra spaces.
- One batch can mix rounds, domains and question types.

### Example: MCQ using every feature

```json
{
  "schema_version": 1,
  "source": "questiondesk",
  "source_batch_id": "6f0c5a52-6c0e-4a53-9f0e-0d3f6a1f7b10",
  "created_at": "2026-12-31T09:30:00.000Z",
  "items": [
    {
      "source_question_id": "0b8f3c1e-5f0a-4a57-8c39-1f6f0d1c2a01",
      "source_revision_id": "0b8f3c1e-5f0a-4a57-8c39-1f6f0d1c2a02",
      "round": "R1",
      "domain": {
        "source_id": "0b8f3c1e-5f0a-4a57-8c39-1f6f0d1c2a03",
        "slug": "technical",
        "name": "Technical",
        "target_id": "1"
      },
      "subdomain": {
        "source_id": "0b8f3c1e-5f0a-4a57-8c39-1f6f0d1c2a04",
        "slug": "python",
        "name": "Python",
        "target_id": "7"
      },
      "type": "MCQ",
      "title": "Everything set",
      "prompt_markdown": "What does this print?\n\n```python\nprint(1)\n```",
      "duration_seconds": 75,
      "difficulty": "MEDIUM",
      "max_marks": 3,
      "question_image": {
        "url": "https://i.ibb.co/abc/question.png",
        "alt_text": "Memory diagram",
        "media_type": "image/png"
      },
      "tags": ["python", "lists"],
      "source_reference": "Club notes",
      "content": {
        "answer_mode": "multiple",
        "explanation": "Because.",
        "options": [
          {
            "source_option_id": "0b8f3c1e-5f0a-4a57-8c39-1f6f0d1c2a11",
            "ordinal": 1,
            "text_markdown": "`1`",
            "image": null,
            "is_correct": true
          },
          {
            "source_option_id": "0b8f3c1e-5f0a-4a57-8c39-1f6f0d1c2a12",
            "ordinal": 2,
            "text_markdown": "See picture",
            "image": {
              "url": "https://i.ibb.co/abc/two.webp",
              "alt_text": "A stack",
              "media_type": "image/webp"
            },
            "is_correct": false
          },
          {
            "source_option_id": "0b8f3c1e-5f0a-4a57-8c39-1f6f0d1c2a13",
            "ordinal": 3,
            "text_markdown": "",
            "image": {
              "url": "https://i.ibb.co/abc/three.png",
              "alt_text": "A queue",
              "media_type": "image/png"
            },
            "is_correct": true
          },
          {
            "source_option_id": "0b8f3c1e-5f0a-4a57-8c39-1f6f0d1c2a14",
            "ordinal": 4,
            "text_markdown": "4",
            "image": null,
            "is_correct": false
          }
        ]
      }
    }
  ]
}
```

### Example: written question

A written item has the same outer fields. Only `type` and `content` differ:

```json
{
  "type": "WRITTEN",
  "content": {
    "rubric_markdown": "2 marks for the idea, 3 for the example.",
    "reference_answer_markdown": null
  }
}
```

## 2. Every authoring feature and how it is sent

| Author sets | Sent as | Rules | Show to candidates? |
|---|---|---|---|
| Round | `round` | `R0` or `R1` | - |
| Domain | `domain` | `target_id` is Recruitment's own ID, as a string | - |
| Subdomain | `subdomain` | Always `null` for R0, always set for R1 | - |
| Title | `title` | 1-240 characters, plain text | Your choice (see 3.8) |
| Prompt | `prompt_markdown` | Markdown, up to 41,000 characters including the code example | Yes |
| Code example and language | End of `prompt_markdown`, as a fenced code block | See 3.1 | Yes |
| Image inside the prompt | `![alt](https://i.ibb.co/...)` in `prompt_markdown` | Any number | Yes |
| Question image | `question_image` | One or `null` | Yes |
| Time limit | `duration_seconds` | Whole seconds, 1-86,400 | Yes |
| Difficulty | `difficulty` | `EASY`, `MEDIUM`, `HARD` | No |
| (from difficulty and round) | `max_marks` | 1-10,000. Use as sent; do not recalculate | Yes |
| Tags | `tags` | 0-20 strings, `[]` when none. **New** | No |
| Source | `source_reference` | Free text up to 2,000 characters, or `null`. Not always a link. **New** | No |
| One or several answers | `content.answer_mode` | `single` or `multiple` | Yes |
| Options | `content.options` | Always 4, `ordinal` 1-4 in the author's order | Yes |
| Option text | `text_markdown` | Markdown, up to 2,000 characters. **Can be empty if there is an image** | Yes |
| Option image | `options[].image` | One or `null` | Yes |
| Correct options | `options[].is_correct` | `single`: exactly 1. `multiple`: 2 to 4 | **Never** |
| Explanation | `content.explanation` | Up to 10,000 characters, `""` when none | **Never during a test** |
| Written rubric | `content.rubric_markdown` | Not empty, up to 10,000 characters | **Never** |

Image objects always have `url` (HTTPS on `i.ibb.co`), `alt_text` (1-250
characters) and `media_type` (`image/png`, `image/jpeg` or `image/webp`).

**Never sent:** author and reviewer names, review comments, drafts, questions
that are not approved, and archived questions. There is no coding question type.
`reference_answer_markdown` is always `null`, because QuestionDesk has no such
field. "Image before/after text" is not something an author can choose, so no
placement is sent.

**Unknown fields:** ignore fields you do not recognise, so new ones do not break
the import.

## 3. Content edge cases

### 3.1 Code examples

- The code is always the **last** thing in `prompt_markdown`, after a blank line.
- Language tags: `python`, `javascript`, `java`, `cpp`, `sql`.
- The prompt can hold other code blocks that the author typed.
- If the code itself contains three backticks, the fence is longer (four or
  more). Use a real Markdown parser, not a search for three backticks.
- Indentation is meaningful. Do not trim lines.

Recruitment today: works, no change needed.

### 3.2 Question image together with a code example

QuestionDesk shows prompt, image, code. With one prompt field, Recruitment shows
prompt, code, image. Nothing is lost; only the order differs.

### 3.3 Option with only an image

`text_markdown` is `""` and `image` is set. Accept it, and do not show an empty
text line or reject blank text on its own.

Recruitment today: validation accepts it.

### 3.4 Images

- They are hosted on ImgBB, not in the payload. If one is deleted there, it stops
  loading. Copy images into your own storage when staging if tests must not
  depend on ImgBB.
- Images inside the prompt are ordinary Markdown images. Give them a maximum
  width of 100% and an "image unavailable" fallback.

Recruitment today: `question_image` and option images have a fallback. Images
inside Markdown do not (`RichText` has no `img` component).

### 3.5 Line breaks: **change needed**

QuestionDesk shows a single newline as a line break. Standard Markdown joins the
two lines with a space. "A developer writes the following code" and "What is the
main issue?" are on separate lines in QuestionDesk but run together in
Recruitment.

Fix: add the `remark-breaks` plugin wherever QuestionDesk content is shown
(prompt, options, explanation, rubric).

### 3.6 Other Markdown differences

QuestionDesk supports headings, bold, italic, strikethrough, inline code, code
blocks, flat lists, quotes, rules, links and images. These inputs display
differently in Recruitment today:

| Text | QuestionDesk | Recruitment today | Suggested fix |
|---|---|---|---|
| `H~2~O` in a prompt | As typed | 2 is struck through | `remarkGfm` with `singleTilde: false` |
| `~~gone~~` in an option | Struck through | As typed | Use the same plugins for options |
| Table in a prompt | A real table | A real table | None needed |
| Table in an option | A real table | As typed, joined on one line | Same plugins as the prompt |
| `\*` | Backslash is shown | Backslash is removed | Accept, or fix the question |
| Line starting with 4 spaces | Normal text | Code block | Accept, or fix the question |
| `www.example.com` in a prompt | Plain text | A link | Accept |

HTML such as `<b>` is shown as text on both sides. Keep it that way: never turn
on raw HTML. Maths such as `$x^2$` is plain text on both sides.

### 3.7 Options

- Store and grade by `is_correct`, never by option text. Two options can have
  the same text.
- Do not assume `multiple` means exactly two correct answers.
- Some options refer to position ("both of the above"). Shuffling options can
  break them.
- Tell candidates when several answers are allowed. The prompt may not say so.

### 3.8 Title

Recruitment does not copy the title into the candidate's question. Keep it for
staff screens. It can give away the answer, so check before showing it.

### 3.9 Private fields

The payload contains answers. Never return the stored payload, `is_correct`,
`explanation`, `rubric_markdown`, `tags` or `source_reference` from a
candidate-facing API.

## 4. Versions and updates

- `source_question_id` stays the same for the life of a question.
- `source_revision_id` changes on **every** save, even for a small edit. All
  `source_option_id` values change too, so never match options across versions.
- The unique key is (`source_question_id`, `source_revision_id`).

| You receive | Do this |
|---|---|
| New question | Stage it: `STAGED` |
| Same question, same revision, same content | `ALREADY_STAGED`, with the existing `item_id` |
| Same question, same revision, **different** content | Reject: `SOURCE_REVISION_CONFLICT` |
| Same question, **new** revision | Stage it as a new item: `STAGED` |

QuestionDesk does **not** withdraw the old revision when it sends a new one, so
both stay staged. Treat the one received last as current, mark the older one as
replaced, and warn staff if the older one is already in a test. Do not change
attempts that have started. The payload has no revision number; use the batch's
`created_at` for order.

Recruitment today: staff must choose the replacement when assigning
(`PRIOR_REVISION_CONFLICT`), but the older staged item is not marked as replaced.

"Content" here is the whole item, including mapping names and `max_marks`. If
marks or a mapped domain change in QuestionDesk, resending the same revision is a
conflict. The Sync button skips revisions that are already staged.

## 5. What to reply

Any 2xx status, with one result per item:

```json
{
  "schema_version": 1,
  "source_batch_id": "6f0c5a52-6c0e-4a53-9f0e-0d3f6a1f7b10",
  "batch_id": "your own batch id",
  "status": "PARTIAL",
  "accepted_count": 1,
  "rejected_count": 1,
  "results": [
    { "item_index": 0, "status": "STAGED", "item_id": "your own item id" },
    {
      "item_index": 1,
      "status": "REJECTED",
      "error": { "code": "MAPPING_NOT_FOUND", "field": "domain.source_id" }
    }
  ]
}
```

QuestionDesk checks that `source_batch_id` matches, that there are exactly as
many results as items, and that each `item_index` appears once. Otherwise it
treats the reply as `INVALID_RECEIPT` and sends the batch again.

One bad item must not fail the batch. Reject that item and stage the rest.

### What QuestionDesk does with each reply

| Reply | QuestionDesk |
|---|---|
| 2xx, valid receipt | Saves each result. Finished |
| 2xx, invalid receipt | Retries |
| 429, 5xx, network error, or no reply in 20 seconds | Retries |
| 409 | Stops: `IDEMPOTENCY_CONFLICT` |
| Any other 4xx | Stops: `HTTP_<status>`. An admin must press Retry |

- 10 attempts at most, waiting 2, 4, 8, 16, 32, then 60 minutes between them.
  `Retry-After` is not read.
- A retry has the same body and `Idempotency-Key`. If you already processed that
  batch, return the **same receipt** and stage nothing twice.
- The same `source_batch_id` with a different body is a 409.
- Rejected questions are offered again on the next sync, in a new batch.

### Item error codes Recruitment uses today

| Code | Meaning |
|---|---|
| `MAPPING_NOT_FOUND` | Domain or subdomain is not mapped, or is turned off |
| `MAPPING_TARGET_MISMATCH` | `target_id` is not the mapped ID |
| `SUBDOMAIN_DOMAIN_MISMATCH` | Subdomain belongs to another domain |
| `INVALID_ROUND_SCOPE` | R0 with a subdomain, or R1 without one |
| `INVALID_SOURCE_ID`, `INVALID_REVISION_ID` | Missing or bad ID |
| `INVALID_CONTENT`, `INVALID_IMAGE`, `INVALID_OPTIONS`, `INVALID_CORRECT_ANSWERS`, `MISSING_RUBRIC` | Content breaks a rule in section 2 |
| `INVALID_DIFFICULTY`, `INVALID_DURATION`, `INVALID_MAX_MARKS`, `UNSUPPORTED_TYPE` | Bad value |
| `SOURCE_REVISION_CONFLICT` | Same revision, different content |
| `WITHDRAWN_SOURCE` | The question was withdrawn earlier |

## 6. Withdrawals

```
POST /api/integrations/questiondesk/v1/questions/<source_question_id>/withdraw/
Idempotency-Key: <same value as source_operation_id>
```

```json
{
  "source_operation_id": "6f0c5a52-6c0e-4a53-9f0e-0d3f6a1f7b99",
  "source_question_id": "0b8f3c1e-5f0a-4a57-8c39-1f6f0d1c2a01",
  "scope": "QUESTION",
  "source_revision_id": null,
  "reason": "Wrong answer key"
}
```

- `scope` is `QUESTION` (every revision, `source_revision_id` is `null`) or
  `REVISION` (only the one named).
- The reply must include the same `source_operation_id`. Retries work as in
  section 5.
- Staged items become withdrawn. Items already in a test are flagged for staff,
  not deleted.
- A withdrawal can arrive for a question you never received. Accept and remember
  it.
- After a `QUESTION` withdrawal, later revisions of it are rejected
  (`WITHDRAWN_SOURCE`). There is no "undo" message.
- Withdrawals are sent only when an admin asks. **Archiving a question in
  QuestionDesk does not withdraw it from Recruitment.**

## 7. Why a question is not sent

These never reach Recruitment. The sync preview in QuestionDesk lists the reason.

| Reason | Fix |
|---|---|
| `DOMAIN_MAPPING_MISSING`, `SUBDOMAIN_MAPPING_MISSING` | Map it in Admin |
| `DIFFICULTY_MARKS_NOT_CONFIGURED` | Set marks for the round |
| `INVALID_CONTENT` | Usually a written question with an empty rubric |
| `REVISION_CHANGED` | Edited after the preview. Run it again |
| `NOT_APPROVED_CURRENT_OR_ENABLED` | Not approved, has an unfinished edit, or its round is off |

## 8. Receiver checklist

Changes Recruitment still needs:

- [ ] Show single newlines as line breaks (3.5)
- [ ] Use the same Markdown plugins for options and prompts, with
      `singleTilde: false` (3.6)
- [ ] Add a size limit and fallback for images inside Markdown (3.4)
- [ ] Mark older staged revisions as replaced (4)
- [ ] Show `tags` and `source_reference` to staff, if useful (2)
- [ ] Decide whether to copy ImgBB images into your own storage (3.4)

Cases to test:

- [ ] Prompt with a code example; code that contains backticks
- [ ] Question image; option with text and image; option with only an image
- [ ] Single answer; 2, 3 and 4 correct answers
- [ ] R0 without a subdomain; R1 with one
- [ ] Written question
- [ ] Same batch twice; same revision with changed content; new revision
- [ ] Batch with one bad item
- [ ] Withdrawal before the question arrives, while staged, and after assignment
- [ ] No private field in any candidate API response
