import type { CandidateQuestion } from '@gdg/shared';
import { FcGoogle } from 'react-icons/fc';
import { ButtonLink } from './Button';
import { CandidatePreview } from './CandidatePreview';
import { GdgMark } from './GdgMark';
import { ThemeToggle } from './ThemeToggle';
import { Alert, AlertDescription } from '@/components/ui/alert';

const SAMPLE_QUESTION: CandidateQuestion = {
  type: 'mcq',
  title: 'Closures in a loop',
  prompt: 'What does this program print?',
  durationSeconds: 60,
  answerMode: 'single',
  codeBlock: {
    language: 'JavaScript',
    code: 'for (var i = 0; i < 3; i++) {\n  setTimeout(() => console.log(i), 0);\n}',
  },
  options: [
    { id: 'a', text: '0, 1, 2' },
    { id: 'b', text: '3, 3, 3' },
    { id: 'c', text: 'undefined, three times' },
    { id: 'd', text: 'Nothing. It throws an error' },
  ],
};

export function SignIn({ message }: { message?: string }) {
  return (
    <main className="sign-in-page">
      <div className="sign-in-panel">
        <div className="sign-in-top">
          <span className="brand">
            <GdgMark />
            <strong>QuestionDesk</strong>
          </span>
          <ThemeToggle />
        </div>
        <div className="sign-in-copy">
          <h1>Write the questions that find GDG’s next team.</h1>
          <p>
            Draft a question, see it as a candidate will, and send it to a lead
            for review.
          </p>
          {message && (
            <Alert variant="destructive" className="mb-4" role="alert">
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}
          <ButtonLink
            className="h-12.5 px-6 text-base"
            href="/api/v1/auth/google/start"
          >
            <FcGoogle size={20} aria-hidden="true" /> Continue with Google
          </ButtonLink>
          <p className="field-hint">
            Use your college account, or one an administrator has approved.
          </p>
        </div>
      </div>
      <figure className="sign-in-sample">
        <CandidatePreview question={SAMPLE_QUESTION} />
        <figcaption>A sample question, as candidates see it</figcaption>
      </figure>
    </main>
  );
}
