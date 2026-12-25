import { Clock3 } from 'lucide-react';
import type { CandidateQuestion } from '@gdg/shared';
import { CodeHighlight } from './CodeHighlight';
import { MarkdownContent } from './MarkdownContent';

export function CandidatePreview({
  question,
  emptyOptionIds = [],
  lettered = false,
}: {
  question: CandidateQuestion;
  emptyOptionIds?: string[];
  /** Label choices A–D so reviewers can match them to the answer key. */
  lettered?: boolean;
}) {
  return (
    <article
      className="candidate-sheet"
      aria-label="Candidate-facing question preview"
    >
      <div className="sheet-topline">
        <span>
          {question.type === 'mcq'
            ? question.answerMode === 'multiple'
              ? 'Choose all that apply'
              : 'Choose one answer'
            : 'Write your answer'}
        </span>
        <span className="candidate-duration">
          <Clock3 size={16} aria-hidden="true" /> {question.durationSeconds} sec
        </span>
      </div>
      <h2>{question.title || 'Untitled question'}</h2>
      {question.prompt ? (
        <MarkdownContent
          value={question.prompt}
          className="sheet-prompt markdown-content"
        />
      ) : (
        <p className="sheet-prompt">
          Your question will appear here as candidates see it.
        </p>
      )}
      {question.image && (
        <img
          className="candidate-image"
          src={question.image.url}
          alt={question.image.altText}
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      )}
      {question.codeBlock && (
        <div className="candidate-code">
          <div className="code-head">
            <span>Code example</span>
            <span>{question.codeBlock.language}</span>
          </div>
          <pre>
            <CodeHighlight
              code={question.codeBlock.code}
              language={question.codeBlock.language}
            />
          </pre>
        </div>
      )}
      {question.type === 'mcq' ? (
        question.options.some(
          (option) => !emptyOptionIds.includes(option.id),
        ) ? (
          <fieldset className="answer-options">
            <legend className="sr-only">Answer choices</legend>
            {question.options
              .filter((option) => !emptyOptionIds.includes(option.id))
              .map((option, index) => (
                <div className="answer-option" key={option.id}>
                  <span
                    className={`option-marker${question.answerMode === 'multiple' ? ' multiple' : ''}${lettered ? ' lettered' : ''}`}
                    aria-hidden={!lettered}
                  >
                    {lettered ? String.fromCharCode(65 + index) : null}
                  </span>
                  <span className="answer-option-content">
                    {option.text && (
                      <MarkdownContent
                        value={option.text}
                        className="option-markdown markdown-content"
                      />
                    )}
                    {option.image && (
                      <img
                        className="option-image"
                        src={option.image.url}
                        alt={option.image.altText}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                    )}
                  </span>
                </div>
              ))}
          </fieldset>
        ) : (
          <p className="sheet-prompt">
            Answer choices will appear here as you add them.
          </p>
        )
      ) : question.type === 'coding' ? (
        <div className="code-preview">
          <div className="code-head">
            <span>Answer language</span>
            <span>{question.language}</span>
          </div>
          {question.constraints && (
            <>
              <div className="code-head">
                <span>Constraints</span>
              </div>
              <pre>{question.constraints}</pre>
            </>
          )}
          <div className="code-head">
            <span>Example input</span>
          </div>
          <pre>{question.sampleInput || 'No sample input added'}</pre>
          <div className="code-head">
            <span>Example output</span>
          </div>
          <pre>{question.sampleOutput || 'No sample output added'}</pre>
        </div>
      ) : (
        <div className="written-placeholder">Your response</div>
      )}
    </article>
  );
}
