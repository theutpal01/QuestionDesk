import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Eye,
  FileText,
  House,
  Layers3,
  LogOut,
  Save,
  Settings2,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  candidateQuestionSchema,
  questionContentSchema,
  questionDraftSchema,
  type CandidateImage,
  type CandidateQuestion,
  type QuestionContent,
  type UploadedImage,
} from '@gdg/shared';
import { MarkdownContent } from '../components/MarkdownContent';
import { CodeHighlight } from '../components/CodeHighlight';
import {
  MobileSidebarToggle,
  ProfileRoleBadge,
  SidebarCollapseControl,
  useMobileSidebar,
  useSidebarCollapse,
} from '../components/PortalLayout';
import { ThemeToggle } from '../components/ThemeToggle';
import { GdgMark } from '../components/GdgMark';
import {
  notifyError,
  notifySuccess,
  userFacingErrorMessage,
  useToastMessage,
} from '../components/ToastNotifications';
import { FcGoogle } from 'react-icons/fc';

type Option = { id: string; text: string; image?: UploadedImage | undefined };
type EditableQuestionType = 'mcq' | 'coding' | 'written';
type UploadState = {
  status: 'uploading' | 'uploaded' | 'error';
  progress: number;
  message?: string;
};

function firstAllowedQuestionType(
  allowedTypes: string[],
): Exclude<EditableQuestionType, 'coding'> | undefined {
  if (allowedTypes.includes('MCQ')) return 'mcq';
  if (allowedTypes.includes('WRITTEN')) return 'written';
  return undefined;
}

class DraftFieldValidationError extends Error {
  constructor(readonly messages: string[]) {
    super('Question details need attention.');
  }
}

function describeQuestionField(path: string, message: string) {
  const field = path.toLowerCase();
  if (field === 'round') return 'Choose a question round.';
  if (field === 'domainslug' || field.endsWith('.domainslug'))
    return 'Choose a main domain.';
  if (field === 'subdomainslug' || field.endsWith('.subdomainslug'))
    return 'Choose a subdomain for Round 1.';
  if (field.endsWith('.title'))
    return message.toLowerCase().includes('too big') || message.toLowerCase().includes('240')
      ? 'Keep the question title to 240 characters or fewer.'
      : 'Enter a question title.';
  if (field.endsWith('.prompt'))
    return message.toLowerCase().includes('too big') || message.toLowerCase().includes('20000')
      ? 'Keep the question prompt to 20,000 characters or fewer.'
      : 'Write the question prompt.';
  if (field.endsWith('.difficulty')) return 'Choose Easy, Medium, or Hard.';
  if (field.endsWith('.durationseconds'))
    return 'Set a question duration between 1 second and 24 hours.';
  if (field.endsWith('.tags'))
    return 'Use no more than 20 tags. Each tag can be up to 50 characters.';
  if (field.includes('correctoptionids')) {
    if (message.toLowerCase().includes('exactly one'))
      return 'Choose exactly one correct answer for single-answer questions.';
    if (message.toLowerCase().includes('at least two'))
      return 'Choose at least two correct answers for multiple-answer questions.';
    return 'Select the correct answer choice or choices.';
  }
  if (field.includes('.options'))
    return 'Fill in all four answer choices with text or an image.';
  if (field.endsWith('.answermode')) return 'Choose single or multiple answers.';
  if (field.endsWith('.rubric')) return 'Add the grading rubric for this question.';
  if (field.endsWith('.language')) return 'Enter a programming language.';
  if (field.endsWith('.constraints')) return 'Add the coding question constraints.';
  if (field.endsWith('.sampleinput')) return 'Add the sample input.';
  if (field.endsWith('.sampleoutput')) return 'Add the sample output.';
  if (field.includes('image') && field.includes('alttext'))
    return 'Add a short description for the image.';
  return 'Check this question detail and try again.';
}

function questionFieldMessages(error: unknown): string[] {
  if (error instanceof DraftFieldValidationError) return error.messages;
  if (!error || typeof error !== 'object') return [];
  const record = error as {
    issues?: Array<{ path?: Array<string | number>; message?: string }>;
    fields?: Array<{ path?: string; message?: string }>;
  };
  const issues = record.issues?.map((issue) => ({
    path: (issue.path ?? []).join('.'),
    message: issue.message ?? '',
  })) ?? record.fields?.map((field) => ({
    path: field.path ?? '',
    message: field.message ?? '',
  }));
  return [...new Set((issues ?? []).map((issue) => describeQuestionField(issue.path, issue.message)))];
}

function actionErrorMessage(error: unknown, fallback: string) {
  const fieldMessages = questionFieldMessages(error);
  if (fieldMessages.length)
    return 'Please review the question details shown above the form and try again.';
  return userFacingErrorMessage(
    error instanceof Error ? error.message : '',
    fallback,
  );
}

function createBlankOptions(): Option[] {
  return Array.from({ length: 4 }, () => ({
    id: crypto.randomUUID(),
    text: '',
  }));
}

type AuthenticatedUser = { id: string; email: string; displayName: string };
type UserRole = { role: string; scope: string; subdomainId: string | null };
type AuthState =
  | { status: 'loading' }
  | { status: 'signed_out' }
  | {
      status: 'signed_in';
      user: AuthenticatedUser;
      roles: UserRole[];
      csrfToken: string;
    };
type MemberPolicy = {
  round: 'R0' | 'R1';
  round_enabled: boolean;
  round_open_at: string | null;
  round_close_at: string | null;
  round_timezone: string;
  scope_type: 'ROUND' | 'DOMAIN' | 'SUBDOMAIN' | 'COHORT';
  domain_slug: string | null;
  subdomain_slug: string | null;
  timezone: string;
  opens_at: string | null;
  deadline: string | null;
  late_submission_rule: 'CLOSE' | 'WARN' | 'ADMIN_EXCEPTION';
  revision_after_deadline_rule: 'ALLOW' | 'ADMIN_EXCEPTION';
  submitted_count: number;
};
type QuestionDomain = { slug: string; name: string; category: string };
type QuestionHistory = {
  revisions: Array<{
    id: string;
    revision_number: number;
    edit_source: string;
    created_at: string;
  }>;
  actions: Array<{
    id: string;
    revision_id: string;
    stage: string;
    decision: string;
    feedback: string | null;
    created_at: string;
  }>;
  submissions: Array<{
    id: string;
    action: string;
    revision_id: string | null;
    created_at: string;
  }>;
};

function questionStatusLabel(status?: string) {
  const labels: Record<string, string> = {
    DRAFT: 'Draft',
    PENDING_LEAD: 'Waiting for lead review',
    PENDING_ADMIN: 'Waiting for admin review',
    CHANGES_REQUESTED_LEAD: 'Changes requested · Lead',
    CHANGES_REQUESTED_ADMIN: 'Changes requested · Admin',
    SUBMITTED: 'Submitted',
  };
  return status
    ? (labels[status] ?? status.replaceAll('_', ' ').toLowerCase())
    : 'Draft';
}

function formatPolicyDate(value: string, timezone: string) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timezone,
    }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString();
  }
}

export function CandidatePreview({
  question,
  emptyOptionIds = [],
}: {
  question: CandidateQuestion;
  emptyOptionIds?: string[];
}) {
  return (
    <article
      className="candidate-sheet"
      aria-label="Candidate-facing question preview"
    >
      <div className="sheet-topline">
        <span>Question</span>
        <span className="candidate-duration">
          <Clock3 size={16} /> {question.durationSeconds} sec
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
        question.options.some((option) => !emptyOptionIds.includes(option.id)) ? (
          <fieldset className="answer-options">
            <legend className="sr-only">Answer choices</legend>
            {question.options
              .filter((option) => !emptyOptionIds.includes(option.id))
              .map((option, index) => (
                <div className="answer-option" key={option.id}>
                  <span
                    className={`option-marker ${question.answerMode === 'multiple' ? 'multiple-answer-marker' : ''}`}
                    aria-hidden="true"
                  >
                    {question.answerMode === 'multiple' ? '□' : '○'}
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
        <div className="written-placeholder">
          <FileText size={20} /> Your response
        </div>
      )}
    </article>
  );
}

function ImageUploadField({
  label,
  image,
  uploadState,
  onUpload,
  onAltTextChange,
  onRemove,
}: {
  label: string;
  image: UploadedImage | undefined;
  uploadState: UploadState | undefined;
  onUpload: (file: File) => void;
  onAltTextChange: (altText: string) => void;
  onRemove: () => void;
}) {
  return (
    <div className="image-upload-field">
      <div className="image-upload-toolbar">
        <label className="upload-image-button">
          <UploadCloud size={17} />
          <span>{image ? 'Replace image' : label}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label={label}
            disabled={uploadState?.status === 'uploading'}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) onUpload(file);
              event.currentTarget.value = '';
            }}
          />
        </label>
        {uploadState?.status === 'uploading' && (
          <span className="upload-status" role="status">
            Uploading {uploadState.progress}%
          </span>
        )}
        {uploadState?.status === 'uploaded' && (
          <span className="upload-status uploaded" role="status">
            Uploaded · draft autosaves shortly
          </span>
        )}
        {uploadState?.status === 'error' && (
          <p className="upload-error" role="alert">
            {uploadState.message}
          </p>
        )}
        {image && (
          <button
            className="remove-image-button"
            type="button"
            onClick={onRemove}
          >
            <X size={16} /> Remove
          </button>
        )}
      </div>
      {image && (
        <div className="uploaded-image-row">
          <img
            src={image.url}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
          />
          <label className="field image-alt-field">
            <span>Image description</span>
            <input
              value={image.altText}
              maxLength={250}
              onChange={(event) => onAltTextChange(event.target.value)}
              placeholder="Describe the image for screen readers"
            />
          </label>
        </div>
      )}
    </div>
  );
}

export function AuthoringPage() {
  const sidebar = useSidebarCollapse();
  const mobileSidebar = useMobileSidebar();
  const [round, setRound] = useState<'r0' | 'r1'>('r0');
  const [domains, setDomains] = useState<QuestionDomain[]>([]);
  const [domainSlug, setDomainSlug] = useState('');
  const [subdomain, setSubdomain] = useState('');
  const [eligibleSubdomains, setEligibleSubdomains] = useState<
    Array<{ slug: string; name: string; domain_slug: string }>
  >([]);
  const [type, setType] = useState<EditableQuestionType>('mcq');
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [options, setOptions] = useState<Option[]>(createBlankOptions);
  const [correctOptions, setCorrectOptions] = useState<string[]>([]);
  const [answerMode, setAnswerMode] = useState<'single' | 'multiple'>('single');
  const [allowedMcqModes, setAllowedMcqModes] = useState<
    Record<'r0' | 'r1', Array<'single' | 'multiple'>>
  >({ r0: ['single', 'multiple'], r1: ['single', 'multiple'] });
  const [allowedQuestionTypes, setAllowedQuestionTypes] = useState<
    Record<'r0' | 'r1', string[]>
  >({ r0: [], r1: [] });
  const [enabledRounds, setEnabledRounds] = useState<Record<'r0' | 'r1', boolean>>({
    r0: false,
    r1: false,
  });
  const [questionSettingsLoaded, setQuestionSettingsLoaded] = useState(false);
  const [explanation, setExplanation] = useState('');
  const [source, setSource] = useState('');
  const [tags, setTags] = useState('');
  const [duration, setDuration] = useState(45);
  const [language, setLanguage] = useState('Python');
  const [codeLanguage, setCodeLanguage] = useState('Python');
  const [codeBlock, setCodeBlock] = useState('');
  const [sampleInput, setSampleInput] = useState('');
  const [sampleOutput, setSampleOutput] = useState('');
  const [constraints, setConstraints] = useState('');
  const [referenceSolution, setReferenceSolution] = useState('');
  const [rubric, setRubric] = useState('');
  const [difficulty, setDifficulty] = useState('Medium');
  const [questionImage, setQuestionImage] = useState<UploadedImage>();
  const [uploadStates, setUploadStates] = useState<Record<string, UploadState>>(
    {},
  );
  const [mobileTab, setMobileTab] = useState<'edit' | 'preview'>('preview');
  const [showPrivate, setShowPrivate] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [previewSettingsOpen, setPreviewSettingsOpen] = useState(false);
  const [previewLayout, setPreviewLayout] = useState<'fit' | 'full'>('fit');
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const canBrowseApprovedBank =
    auth.status === 'signed_in' &&
    auth.roles.some((role) =>
      ['DOMAIN_LEAD', 'ADMIN', 'COMMUNITY_LEAD'].includes(role.role),
    );
  const [memberPolicies, setMemberPolicies] = useState<MemberPolicy[]>([]);
  const [questionId, setQuestionId] = useState<string>();
  const [questionStatus, setQuestionStatus] = useState<string>();
  const [adminCorrectionDraft, setAdminCorrectionDraft] = useState(false);
  const [questionHistory, setQuestionHistory] =
    useState<QuestionHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  useToastMessage(historyError, () => setHistoryError(''), 'error');
  const [fieldErrors, setFieldErrors] = useState<string[]>([]);
  const [setupWarnings, setSetupWarnings] = useState<Record<string, string>>({});
  const [showAllRevisions, setShowAllRevisions] = useState(false);
  const [questionVersion, setQuestionVersion] = useState<number>(1);
  const [saveState, setSaveState] = useState<
    'idle' | 'saving' | 'saved' | 'submitting' | 'error'
  >('idle');
  const [draftReady, setDraftReady] = useState(false);
  const [hasUserEdited, setHasUserEdited] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [formMessage, setFormMessage] = useState('');
  const questionIdRef = useRef<string | undefined>(undefined);
  const questionVersionRef = useRef(1);
  const historyRequestRef = useRef(0);
  const latestDraftSnapshotRef = useRef<string | undefined>(undefined);
  const lastSavedSnapshotRef = useRef<string | undefined>(undefined);
  const attemptedSnapshotRef = useRef<string | undefined>(undefined);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const autosaveTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    void (async () => {
      let authData: {
        user: AuthenticatedUser;
        roles: UserRole[];
        csrfToken: string;
      };
      try {
        const response = await fetch('/api/v1/auth/me', {
          credentials: 'include',
        });
        if (!response.ok) {
          if (response.status === 503)
            setFormMessage(
              'Google sign-in and the database must be configured before this portal can open.',
            );
          else if (response.status === 403)
            setFormMessage(
              'This account does not have access to the Question Portal. Contact a portal administrator if you think this is a mistake.',
            );
          else if (response.status !== 401)
            setFormMessage(
              'The portal could not check your sign-in right now. Refresh the page and try again.',
            );
          setAuth({ status: 'signed_out' });
          return;
        }
        const result = (await response.json()) as {
          data: {
            user: AuthenticatedUser;
            roles: UserRole[];
            csrfToken: string;
          };
        };
        authData = result.data;
        setAuth({ status: 'signed_in', ...authData });
        void fetch('/api/v1/questions/domains', { credentials: 'include' })
          .then(async (domainsResponse) => {
            if (!domainsResponse.ok) throw new Error('unavailable');
            const domainsResult = (await domainsResponse.json()) as {
              data?: QuestionDomain[];
            };
            const domainData = domainsResult.data;
            if (!domainData) throw new Error('unavailable');
            setDomains(domainData);
            setSetupWarnings((current) => ({ ...current, domains: '' }));
            if (domainData[0])
              setDomainSlug((current) => current || domainData[0]!.slug);
          })
          .catch(() =>
            setSetupWarnings((current) => ({
              ...current,
              domains: 'Question domains could not be loaded. Refresh this page before saving or submitting.',
            })),
          );
        void fetch('/api/v1/questions/taxonomy', { credentials: 'include' })
          .then(async (taxonomyResponse) => {
            if (!taxonomyResponse.ok) throw new Error('unavailable');
            const taxonomyResult = (await taxonomyResponse.json()) as {
              data?: Array<{ slug: string; name: string; domain_slug: string }>;
            };
            if (!taxonomyResult.data) throw new Error('unavailable');
            setEligibleSubdomains(taxonomyResult.data);
            setSetupWarnings((current) => ({ ...current, taxonomy: '' }));
          })
          .catch(() =>
            setSetupWarnings((current) => ({
              ...current,
              taxonomy: 'Round 1 subdomains could not be loaded. Refresh this page before choosing a Round 1 question.',
            })),
          );
        void fetch('/api/v1/questions/settings', {
          credentials: 'include',
          cache: 'no-store',
        })
          .then(async (settingsResponse) => {
            if (!settingsResponse.ok) throw new Error('unavailable');
            const settings = (await settingsResponse.json()) as {
              data?: Array<{
                code: string;
                enabled: boolean;
                allowed_types: string[];
                mcq_answer_modes: Array<'single' | 'multiple'>;
              }>;
            };
            const roundSettings = settings.data;
            if (!roundSettings) throw new Error('unavailable');
            setAllowedQuestionTypes((current) => ({
              ...current,
              ...Object.fromEntries(
                roundSettings.map((item) => [
                  item.code.toLowerCase(),
                  item.allowed_types,
                ]),
              ),
            }));
            const nextEnabledRounds = Object.fromEntries(
              roundSettings.map((item) => [
                item.code.toLowerCase(),
                item.enabled,
              ]),
            ) as Record<'r0' | 'r1', boolean>;
            setEnabledRounds((current) => ({ ...current, ...nextEnabledRounds }));
            if (!questionIdRef.current) {
              const firstEnabledRound = (['r0', 'r1'] as const).find(
                (code) => nextEnabledRounds[code],
              );
              if (firstEnabledRound) {
                setRound(firstEnabledRound);
                const types = roundSettings.find(
                  (item) => item.code.toLowerCase() === firstEnabledRound,
                )?.allowed_types ?? [];
                setType((current) =>
                  types.includes(current.toUpperCase())
                    ? current
                    : firstAllowedQuestionType(types) ?? current,
                );
              }
            }
            setAllowedMcqModes((current) => ({
              ...current,
              ...Object.fromEntries(
                roundSettings.map((item) => [
                  item.code.toLowerCase(),
                  item.mcq_answer_modes,
                ]),
              ),
            }));
            setQuestionSettingsLoaded(true);
            setSetupWarnings((current) => ({ ...current, settings: '' }));
          })
          .catch(() =>
            setSetupWarnings((current) => ({
              ...current,
              settings: 'Question type settings could not be loaded. Refresh this page before choosing a question type.',
            })),
          );
        void fetch('/api/v1/questions/policies/me', { credentials: 'include' })
          .then(async (policyResponse) => {
            if (!policyResponse.ok) throw new Error('unavailable');
            const policyResult = (await policyResponse.json()) as {
              data?: MemberPolicy[];
            };
            if (!policyResult.data) throw new Error('unavailable');
            setMemberPolicies(policyResult.data);
            setSetupWarnings((current) => ({ ...current, policies: '' }));
          })
          .catch(() =>
            setSetupWarnings((current) => ({
              ...current,
              policies: 'Submission dates and contribution requirements could not be loaded. Check with an administrator before submitting.',
            })),
          );
      } catch {
        setAuth({ status: 'signed_out' });
        notifyError(
          'The sign-in service could not be reached. Check the portal connection and try again.',
        );
        return;
      }
      try {
        const match = window.location.pathname.match(
          /^\/questions\/([0-9a-f-]{36})$/i,
        );
        if (match?.[1]) {
          const detailResponse = await fetch(`/api/v1/questions/${match[1]}`, {
            credentials: 'include',
          });
          if (!detailResponse.ok)
            throw new Error('This question could not be loaded.');
          const detail = (await detailResponse.json()) as {
            data: {
              id: string;
              round: 'R0' | 'R1' | 'r0' | 'r1';
              version: number;
              status: string;
              currentEditSource: string;
              domainSlug: string;
              candidate: CandidateQuestion;
              editor: QuestionContent;
              subdomain: string | null;
            };
          };
          const loaded = questionContentSchema.parse(detail.data.editor);
          questionIdRef.current = detail.data.id;
          questionVersionRef.current = detail.data.version;
          setQuestionId(detail.data.id);
          setQuestionStatus(detail.data.status);
          setAdminCorrectionDraft(
            detail.data.currentEditSource === 'ADMIN_CORRECTION',
          );
          setQuestionVersion(detail.data.version);
          void refreshQuestionHistory(detail.data.id);
          setRound(detail.data.round.toLowerCase() as 'r0' | 'r1');
          setDomainSlug(detail.data.domainSlug);
          if (detail.data.subdomain) {
            setSubdomain(detail.data.subdomain);
            setEligibleSubdomains((current) =>
              current.some((item) => item.slug === detail.data.subdomain)
                ? current
                : [
                    ...current,
                    {
                      slug: detail.data.subdomain!,
                      name: detail.data.subdomain!,
                      domain_slug: detail.data.domainSlug,
                    },
                  ],
            );
          }
          setType(loaded.type);
          setTitle(loaded.title);
          setPrompt(loaded.prompt);
          setDifficulty(
            loaded.difficulty[0] + loaded.difficulty.slice(1).toLowerCase(),
          );
          setDuration(loaded.durationSeconds);
          setTags(loaded.tags.join(', '));
          setSource(loaded.source ?? '');
          setQuestionImage(loaded.image);
          setCodeBlock(loaded.codeBlock?.code ?? '');
          setCodeLanguage(loaded.codeBlock?.language ?? 'Python');
          if (loaded.type === 'mcq') {
            setOptions(loaded.options);
            setAnswerMode(loaded.answerMode);
            setCorrectOptions(loaded.correctOptionIds);
            setExplanation(loaded.explanation);
          }
          if (loaded.type === 'coding') {
            setLanguage(loaded.language);
            setConstraints(loaded.constraints);
            setSampleInput(loaded.sampleInput);
            setSampleOutput(loaded.sampleOutput);
            setReferenceSolution(loaded.referenceSolution);
            setRubric(loaded.rubric);
          }
          if (loaded.type === 'written') setRubric(loaded.rubric);
        }
      } catch (error) {
        notifyError(
          actionErrorMessage(
            error,
            'This question could not be opened. Refresh the page or ask an administrator for help.',
          ),
        );
      }
      setDraftReady(true);
    })();
  }, []);

  useEffect(() => {
    if (!questionSettingsLoaded || questionIdRef.current) return;
    const allowedTypes = allowedQuestionTypes[round];
    setType((currentType) => {
      if (allowedTypes.includes(currentType.toUpperCase())) return currentType;
      return firstAllowedQuestionType(allowedTypes) ?? currentType;
    });
  }, [allowedQuestionTypes, questionSettingsLoaded, round]);

  async function refreshQuestionHistory(id: string) {
    const requestId = ++historyRequestRef.current;
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const response = await fetch(`/api/v1/questions/${id}/history`, {
        credentials: 'include',
      });
      const result = (await response.json()) as {
        data?: QuestionHistory;
        error?: { message?: string };
      };
      if (!response.ok || !result.data)
        throw new Error(
          result.error?.message ?? 'Question history could not be loaded.',
        );
      if (requestId !== historyRequestRef.current) return;
      setQuestionHistory(result.data);
    } catch (error) {
      if (requestId !== historyRequestRef.current) return;
      setHistoryError(
        error instanceof Error
          ? error.message
          : 'Question history could not be loaded.',
      );
    } finally {
      if (requestId === historyRequestRef.current) setHistoryLoading(false);
    }
  }

  function uploadImage(
    file: File,
    slot: string,
    onUploaded: (image: UploadedImage) => void,
  ) {
    const failUpload = (message: string) => {
      notifyError(message);
      setUploadStates((current) => ({
        ...current,
        [slot]: { status: 'error', progress: 0, message },
      }));
    };
    const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      failUpload('Choose a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      failUpload('Images must be 5 MB or smaller.');
      return;
    }

    const request = new XMLHttpRequest();
    if (auth.status !== 'signed_in') return;
    markDraftEdited();
    setUploadStates((current) => ({
      ...current,
      [slot]: { status: 'uploading', progress: 0 },
    }));
    request.open('POST', '/api/v1/attachments/image');
    request.setRequestHeader('Content-Type', file.type);
    request.setRequestHeader('X-CSRF-Token', auth.csrfToken);
    request.upload.onprogress = (event) => {
      if (event.lengthComputable)
        setUploadStates((current) => ({
          ...current,
          [slot]: {
            status: 'uploading',
            progress: Math.round((event.loaded / event.total) * 100),
          },
        }));
    };
    request.onerror = () =>
      failUpload('Upload failed. Check your connection and try again.');
    request.onload = () => {
      let result: {
        data?: {
          url?: string;
          mediaType?: UploadedImage['mediaType'];
          byteSize?: number;
        };
        error?: { message?: string };
      } = {};
      try {
        result = JSON.parse(request.responseText) as typeof result;
      } catch {
        /* use the safe fallback below */
      }
      if (
        request.status !== 201 ||
        !result.data?.url ||
        !result.data.mediaType ||
        typeof result.data.byteSize !== 'number'
      ) {
        failUpload(
          result.error?.message ??
            'Upload failed. Retry when the image service is available.',
        );
        return;
      }
      onUploaded({
        url: result.data.url,
        mediaType: result.data.mediaType,
        byteSize: result.data.byteSize,
        altText:
          slot === 'question'
            ? 'Question image'
            : `Answer choice ${slot} image`,
      });
      setUploadStates((current) => ({
        ...current,
        [slot]: { status: 'uploaded', progress: 100 },
      }));
    };
    request.send(file);
  }

  const candidateQuestion = useMemo<CandidateQuestion>(() => {
    const base = {
      title,
      prompt,
      durationSeconds: duration,
      ...(questionImage
        ? {
            image: {
              ...questionImage,
              altText: questionImage.altText.trim() || 'Question image',
            },
          }
        : {}),
      ...(codeBlock.trim()
        ? { codeBlock: { language: codeLanguage, code: codeBlock } }
        : {}),
    };
    const payload =
      type === 'mcq'
        ? {
            ...base,
            type,
            answerMode,
            options: options.map(({ id, text, image }, index) => ({
              id,
              text: text || (image ? '' : 'Answer choice'),
              ...(image
                ? {
                    image: {
                      ...image,
                      altText:
                        image.altText.trim() ||
                        `Answer choice ${index + 1} image`,
                    },
                  }
                : {}),
            })),
          }
        : type === 'coding'
          ? { ...base, type, language, constraints, sampleInput, sampleOutput }
          : { ...base, type };
    const parsed = candidateQuestionSchema.safeParse(payload);
    if (parsed.success) return parsed.data;
    const safeOptions = options.map(({ id, text, image }, index) => ({
      id,
      text: text || 'Answer choice',
      ...(image
        ? {
            image: {
              ...image,
              altText: image.altText.trim() || `Answer choice ${index + 1} image`,
            },
          }
        : {}),
    }));
    const safePreview =
      type === 'mcq'
        ? { ...base, type, answerMode, options: safeOptions }
        : type === 'coding'
          ? {
              ...base,
              type,
              language: language || 'Python',
              constraints,
              sampleInput,
              sampleOutput,
            }
          : { ...base, type: 'written' as const };
    return candidateQuestionSchema.parse(safePreview);
  }, [
    title,
    prompt,
    duration,
    round,
    codeBlock,
    codeLanguage,
    questionImage,
    type,
    options,
    language,
    constraints,
    sampleInput,
    sampleOutput,
    answerMode,
  ]);

  const activePolicy = useMemo(
    () =>
      memberPolicies.filter(
        (policy) =>
          policy.round === round.toUpperCase() &&
          (policy.scope_type !== 'DOMAIN' ||
            policy.domain_slug === domainSlug) &&
          (policy.scope_type !== 'SUBDOMAIN' ||
            policy.subdomain_slug === subdomain),
      )[0],
    [memberPolicies, round, domainSlug, subdomain],
  );
  const domainSubdomains = eligibleSubdomains.filter(
    (item) => item.domain_slug === domainSlug,
  );
  const scopeEditable =
    !questionId ||
    ['DRAFT', 'CHANGES_REQUESTED_LEAD', 'CHANGES_REQUESTED_ADMIN'].includes(
      questionStatus ?? '',
    );
  const noEnabledRounds =
    questionSettingsLoaded && !Object.values(enabledRounds).some(Boolean);
  const roundUnavailableForNewQuestion = noEnabledRounds && !questionIdRef.current;
  const importantRevisionIds = new Set([
    ...(questionHistory?.submissions.flatMap((submission) =>
      submission.revision_id ? [submission.revision_id] : [],
    ) ?? []),
    ...(questionHistory?.actions.map((action) => action.revision_id) ?? []),
    ...(questionHistory?.revisions
      .filter((revision) => revision.edit_source === 'ADMIN_CORRECTION')
      .map((revision) => revision.id) ?? []),
  ]);
  const importantRevisions =
    questionHistory?.revisions.filter((revision) =>
      importantRevisionIds.has(revision.id),
    ) ?? [];
  const visibleRevisions = importantRevisions.slice(
    0,
    showAllRevisions ? undefined : 3,
  );
  const hasUploadingImage = Object.values(uploadStates).some(
    (upload) => upload.status === 'uploading',
  );
  const questionReadOnly = Boolean(
    questionId &&
    questionStatus !== 'DRAFT' &&
    !questionStatus?.startsWith('CHANGES_REQUESTED_') &&
    !(
      auth.status === 'signed_in' &&
      auth.roles.some((role) =>
        ['ADMIN', 'COMMUNITY_LEAD'].includes(role.role),
      ) &&
      questionStatus === 'APPROVED'
    ),
  );

  useEffect(() => {
    if (round !== 'r1' || !domainSlug) return;
    if (!domainSubdomains.some((item) => item.slug === subdomain))
      setSubdomain(domainSubdomains[0]?.slug ?? '');
  }, [round, domainSlug, eligibleSubdomains, subdomain]);

  function updateOption(id: string, text: string) {
    setOptions((current) =>
      current.map((option) =>
        option.id === id ? { ...option, text } : option,
      ),
    );
  }

  function setOptionImage(id: string, image?: UploadedImage) {
    setOptions((current) =>
      current.map((option) => {
        if (option.id !== id) return option;
        const next = { ...option };
        if (image) next.image = image;
        else delete next.image;
        return next;
      }),
    );
  }

  function buildDraftBody() {
    const common = {
      title,
      prompt,
      difficulty: difficulty.toUpperCase() as 'EASY' | 'MEDIUM' | 'HARD',
      durationSeconds: duration,
      tags: tags
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
      ...(source.trim() ? { source: source.trim() } : {}),
      ...(questionImage ? { image: questionImage } : {}),
      ...(codeBlock.trim()
        ? { codeBlock: { language: codeLanguage, code: codeBlock } }
        : {}),
    };
    const rawContent =
      type === 'mcq'
        ? {
            ...common,
            type,
            answerMode,
            options: options.map(({ id, text, image }) => ({
              id,
              text,
              ...(image ? { image } : {}),
            })),
            correctOptionIds: correctOptions,
            explanation,
          }
        : type === 'coding'
          ? {
              ...common,
              type,
              language,
              constraints,
              sampleInput,
              sampleOutput,
              referenceSolution,
              rubric,
            }
          : { ...common, type, rubric };
    const parsed = questionDraftSchema.safeParse({
      round,
      domainSlug,
      ...(round === 'r1' ? { subdomainSlug: subdomain } : {}),
      content: rawContent,
    });
    if (!parsed.success)
      throw new DraftFieldValidationError(questionFieldMessages(parsed.error));
    return parsed.data;
  }

  const draftSnapshot = useMemo(() => {
    try {
      return JSON.stringify(buildDraftBody());
    } catch {
      return undefined;
    }
  }, [
    round,
    domainSlug,
    subdomain,
    type,
    title,
    prompt,
    difficulty,
    duration,
    tags,
    source,
    questionImage,
    codeBlock,
    codeLanguage,
    options,
    explanation,
    language,
    constraints,
    sampleInput,
    sampleOutput,
    referenceSolution,
    rubric,
  ]);
  latestDraftSnapshotRef.current = draftSnapshot;

  function clearAutosaveTimer() {
    if (autosaveTimerRef.current !== undefined)
      window.clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = undefined;
  }

  function markDraftEdited() {
    if (questionReadOnly) return;
    setHasUserEdited(true);
    setIsDirty(true);
    setFieldErrors([]);
    setSaveState((current) =>
      current === 'saving' || current === 'submitting' ? current : 'idle',
    );
    setFormMessage('');
  }

  async function persistDraft(
    snapshot: string,
  ): Promise<{ id: string; version: number }> {
    if (auth.status !== 'signed_in')
      throw new Error('Sign in before saving a question.');
    const operation = saveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        const existingId = questionIdRef.current;
        const existingVersion = questionVersionRef.current;
        if (existingId && snapshot === lastSavedSnapshotRef.current)
          return { id: existingId, version: existingVersion };
        const draftBody = JSON.parse(snapshot) as ReturnType<
          typeof buildDraftBody
        >;
        const body = existingId
          ? { ...draftBody, expectedVersion: existingVersion }
          : draftBody;
        const response = await fetch(
          existingId ? `/api/v1/questions/${existingId}` : '/api/v1/questions',
          {
            method: existingId ? 'PATCH' : 'POST',
            credentials: 'include',
            headers: {
              'content-type': 'application/json',
              'x-csrf-token': auth.csrfToken,
            },
            body: JSON.stringify(body),
          },
        );
        const result = (await response.json()) as {
          data?: { id: string; version?: number };
          error?: {
            message?: string;
            fields?: Array<{ path: string; message: string }>;
          };
        };
        if (result.error?.fields?.length)
          throw new DraftFieldValidationError(
            questionFieldMessages({ fields: result.error.fields }),
          );
        if (!response.ok || !result.data?.id)
          throw new Error(
            result.error?.message ||
              'The question could not be saved.',
          );
        const version = result.data.version ?? existingVersion;
        questionIdRef.current = result.data.id;
        questionVersionRef.current = version;
        lastSavedSnapshotRef.current = snapshot;
        setQuestionId(result.data.id);
        setQuestionVersion(version);
        if (
          auth.status === 'signed_in' &&
          auth.roles.some((role) =>
            ['ADMIN', 'COMMUNITY_LEAD'].includes(role.role),
          ) &&
          (questionStatus === 'APPROVED' || adminCorrectionDraft)
        ) {
          setAdminCorrectionDraft(true);
        }
        setQuestionStatus('DRAFT');
        void refreshQuestionHistory(result.data.id);
        setIsDirty(latestDraftSnapshotRef.current !== snapshot);
        if (window.location.pathname !== `/questions/${result.data.id}`)
          window.history.replaceState({}, '', `/questions/${result.data.id}`);
        return { id: result.data.id, version };
      });
    saveQueueRef.current = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  useEffect(() => {
    clearAutosaveTimer();
    if (
      questionReadOnly ||
      auth.status !== 'signed_in' ||
      !draftReady ||
      !hasUserEdited ||
      !draftSnapshot ||
      saveState === 'saving' ||
      saveState === 'submitting' ||
      Object.values(uploadStates).some(
        (upload) => upload.status === 'uploading',
      )
    )
      return;
    if (
      draftSnapshot === lastSavedSnapshotRef.current ||
      draftSnapshot === attemptedSnapshotRef.current
    )
      return;
    autosaveTimerRef.current = window.setTimeout(() => {
      attemptedSnapshotRef.current = draftSnapshot;
      setSaveState('saving');
      setFormMessage('');
      void persistDraft(draftSnapshot)
        .then(() => {
          if (latestDraftSnapshotRef.current === draftSnapshot) {
            setIsDirty(false);
            setSaveState('saved');
          } else setSaveState('idle');
        })
        .catch((error) => {
          setIsDirty(true);
          setSaveState('error');
          notifyError(
            `Autosave failed. Your latest changes are still here. ${actionErrorMessage(error, 'Save your draft again.')}`,
          );
        });
    }, 1500);
    return clearAutosaveTimer;
  }, [
    auth.status,
    draftReady,
    hasUserEdited,
    draftSnapshot,
    saveState,
    uploadStates,
    questionReadOnly,
  ]);

  useEffect(() => {
    if (!isDirty) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [isDirty]);

  async function saveDraft() {
    if (questionReadOnly) return;
    clearAutosaveTimer();
    setFieldErrors([]);
    if (hasUploadingImage) {
      notifyError('Wait for image uploads to finish before saving.');
      return;
    }
    let snapshot: string;
    try {
      snapshot = JSON.stringify(buildDraftBody());
    } catch (error) {
      setSaveState('error');
      const messages = questionFieldMessages(error);
      if (messages.length) setFieldErrors(messages);
      else notifyError(actionErrorMessage(error, 'The draft could not be saved.'));
      return;
    }
    attemptedSnapshotRef.current = snapshot;
    setSaveState('saving');
    setFormMessage('');
    try {
      await persistDraft(snapshot);
      if (latestDraftSnapshotRef.current === snapshot) {
        setIsDirty(false);
        setSaveState('saved');
        notifySuccess('Draft saved.');
      } else {
        setSaveState('idle');
      }
    } catch (error) {
      setSaveState('error');
      notifyError(actionErrorMessage(error, 'The draft could not be saved.'));
    }
  }

  async function submitForReview() {
    if (questionReadOnly) return;
    clearAutosaveTimer();
    setFieldErrors([]);
    if (hasUploadingImage) {
      notifyError('Wait for image uploads to finish before submitting.');
      return;
    }
    let snapshot: string;
    try {
      snapshot = JSON.stringify(buildDraftBody());
    } catch (error) {
      setSaveState('error');
      const messages = questionFieldMessages(error);
      if (messages.length) setFieldErrors(messages);
      else notifyError(actionErrorMessage(error, 'The question could not be submitted.'));
      return;
    }
    attemptedSnapshotRef.current = snapshot;
    setSaveState('submitting');
    setFormMessage('');
    try {
      const saved = await persistDraft(snapshot);
      if (auth.status !== 'signed_in')
        throw new Error('Sign in before submitting a question.');
      const response = await fetch(`/api/v1/questions/${saved.id}/submit`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': auth.csrfToken,
        },
        body: JSON.stringify({ expectedVersion: saved.version }),
      });
      const result = (await response.json()) as {
        data?: { routingIssue?: boolean; status?: string };
        error?: { message?: string };
      };
      if (!response.ok)
        throw new Error(
          result.error?.message ?? 'The question could not be submitted.',
        );
      window.location.assign(`/questions/${saved.id}`);
    } catch (error) {
      setSaveState('error');
      notifyError(actionErrorMessage(error, 'The question could not be submitted.'));
    }
  }

  function confirmSubmitForReview() {
    if (questionReadOnly) return;
    const questionLabel = title.trim() || 'Untitled question';
    if (
      window.confirm(
        `Submit “${questionLabel}” for lead review? Later edits will create a new draft and restart review.`,
      )
    ) {
      void submitForReview();
    }
  }

  async function signOut() {
    if (auth.status !== 'signed_in') return;
    await fetch('/api/v1/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: { 'x-csrf-token': auth.csrfToken },
    });
    window.location.assign('/questions/new');
  }

  if (auth.status === 'loading' || (auth.status === 'signed_in' && !draftReady))
    return (
      <div className="auth-loading" role="status">
        Loading your GDG workspace…
      </div>
    );
  if (auth.status === 'signed_out')
    return (
      <main className="sign-in-page">
        <div className="signin-story">
          <div className="brand sign-in-brand">
            <GdgMark />
            <span className="brand-copy">
              <strong>Google Developers</strong>
              <small>GDG on Campus · Recruitment</small>
            </span>
          </div>
          <div className="signin-network" aria-hidden="true">
            <svg viewBox="0 0 500 300" fill="none">
              <path d="M39 221 132 164l84 52 82-120 161 91M132 164l28-115 140 47M216 216l75 53 87-82M291 96l118-45" />
              <circle cx="39" cy="221" r="8" />
              <circle cx="132" cy="164" r="9" />
              <circle cx="160" cy="49" r="8" />
              <circle cx="216" cy="216" r="11" />
              <circle cx="291" cy="96" r="10" />
              <circle cx="379" cy="187" r="8" />
              <circle cx="459" cy="187" r="9" />
              <circle cx="409" cy="51" r="8" />
              <circle cx="291" cy="269" r="7" />
            </svg>
            <span className="network-tag tag-one">question → insight</span>
            <span className="network-tag tag-two">shared by GDG</span>
          </div>
          <h1>Where great questions meet great minds.</h1>
          <p>
            A focused workspace for the people building this year’s recruitment
            questions together.
          </p>
          <div className="signin-proof">
            <span className="proof-dots">
              <i />
              <i />
              <i />
              <i />
            </span>
            <span>
              Write clearly. Review thoughtfully. Build the question bank
              together.
            </span>
          </div>
        </div>
        <div className="sign-in-card">
          <div className="signin-card-top">
            <span>Member access</span>
            <ThemeToggle />
          </div>
          <h2>Welcome to your workspace</h2>
          <p>
            Sign in with your allowlisted Google account to write and review
            recruitment questions.
          </p>
          {formMessage && (
            <p className="form-message error" role="alert">
              {formMessage}
            </p>
          )}
          <a className="google-sign-in" href="/api/v1/auth/google/start">
            <FcGoogle /> Continue with Google
          </a>
          <p className="sign-in-footnote">
            Access is limited to accounts approved by a GDG administrator.
          </p>
        </div>
      </main>
    );

  const shellClassName = [
    'app-shell',
    sidebar.collapsed ? 'sidebar-collapsed' : '',
    mobileSidebar.open ? 'mobile-nav-open' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={shellClassName}>
      {mobileSidebar.open && (
        <button
          className="mobile-nav-backdrop"
          type="button"
          aria-label="Close navigation menu"
          onClick={mobileSidebar.close}
        />
      )}
      <aside id="main-sidebar" className="sidebar" aria-label="Main navigation">
        <div className="sidebar-header">
          <SidebarCollapseControl
            collapsed={sidebar.collapsed}
            onToggle={sidebar.toggle}
          >
            <GdgMark />
            <span className="brand-copy">
              <strong>GDG Recruitment</strong>
            </span>
          </SidebarCollapseControl>
        </div>

        <div className="workspace-label">Question Portal</div>

        <nav className="main-nav" aria-label="Platform sections">
          <a
            className="nav-placeholder"
            href="/dashboard"
            aria-label="My workspace"
            title="My workspace"
            onClick={mobileSidebar.close}
          >
            <House size={19} />
            <span>My workspace</span>
          </a>
          <a
            className="nav-placeholder"
            href="/bank"
            aria-label={
              canBrowseApprovedBank ? 'Question bank' : 'My questions'
            }
            title={canBrowseApprovedBank ? 'Question bank' : 'My questions'}
            onClick={mobileSidebar.close}
          >
            <Layers3 size={19} />
            <span>
              {canBrowseApprovedBank ? 'Question bank' : 'My questions'}
            </span>
          </a>
          <div
            className="nav-active"
            aria-label="New question"
            aria-current="page"
            title="New question"
          >
            <FileText size={19} />
            <span>New question</span>
          </div>
          {auth.roles.some(
            (role) => role.role === 'DOMAIN_LEAD' || role.role === 'ADMIN',
          ) && (
            <a
              className="nav-placeholder"
              href="/reviews"
              aria-label="Review queue"
              title="Review queue"
              onClick={mobileSidebar.close}
            >
              <ShieldCheck size={19} />
              <span>Review queue</span>
            </a>
          )}
          {auth.roles.some((role) => role.role === 'ADMIN') && (
            <a
              className="nav-placeholder"
              href="/admin"
              aria-label="Admin console"
              title="Admin console"
              onClick={mobileSidebar.close}
            >
              <Settings2 size={19} />
              <span>Admin console</span>
            </a>
          )}
        </nav>

        <div className="sidebar-bottom">
          <div className="user-chip">
            <span className="avatar">
              {auth.user.displayName.slice(0, 1).toUpperCase()}
            </span>
            <span className="user-copy">
              <strong>{auth.user.displayName}</strong>
              <ProfileRoleBadge roles={auth.roles} />
            </span>
          </div>
          <button
            className="sign-out-button"
            type="button"
            title="Sign out"
            onClick={signOut}
          >
            <LogOut size={16} />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <MobileSidebarToggle
            open={mobileSidebar.open}
            onToggle={mobileSidebar.toggle}
          />
          <span className="back-link">
            <GdgMark compact />
            <span>GDG on Campus</span>
            <span className="topbar-divider">/</span>
            <strong>Question studio</strong>
          </span>
          <div className="topbar-right">
            <span className="saved-state" role="status" aria-live="polite">
              <span
                className={`save-dot ${saveState === 'saved' && !isDirty ? 'saved' : 'unsaved'}`}
              />
              {saveState === 'saving'
                ? 'Saving draft…'
                : saveState === 'submitting'
                  ? 'Submitting…'
                  : saveState === 'saved' && !isDirty
                    ? 'Saved'
                    : questionId
                      ? `Revision ${questionVersion} · unsaved changes`
                      : isDirty
                        ? 'Unsaved changes'
                        : 'New draft'}
            </span>
            <ThemeToggle />
            <button
              className="icon-button"
              type="button"
              aria-label="Help"
              aria-expanded={helpOpen}
              aria-controls="authoring-help-panel"
              onClick={() => setHelpOpen((open) => !open)}
            >
              <CircleHelp size={20} />
            </button>
          </div>
          {helpOpen && (
            <section
              className="authoring-help"
              id="authoring-help-panel"
              role="region"
              aria-labelledby="authoring-help-title"
            >
              <div className="help-heading">
                <strong id="authoring-help-title">Question studio help</strong>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="Close help"
                  onClick={() => setHelpOpen(false)}
                >
                  <X size={17} />
                </button>
              </div>
              <ul>
                <li>
                  <strong>Candidate view:</strong> Fit width keeps the editor
                  and preview side by side. Full width hides the editor and
                  shows the candidate preview full screen.
                </li>
                <li>
                  <strong>Private review details:</strong> answer keys,
                  explanations, and reviewer notes stay hidden from candidates.
                </li>
                <li>
                  <strong>Save and submit:</strong> drafts autosave while you
                  edit; submit when the question is ready for review.
                </li>
              </ul>
            </section>
          )}
        </header>
        <div className="content-wrap">
          <div className="page-heading">
            <div>
              <h1>Write a question</h1>
              <p className="page-subtitle">
                Build for curious developers. See the candidate view as you go.
                Draft changes save automatically after a short pause.
              </p>
            </div>
            <span
              className={`status-chip ${(questionStatus ?? 'DRAFT').toLowerCase()}`}
            >
              {questionStatusLabel(questionStatus)}
            </span>
          </div>
          {questionId && (
            <section
              className="question-flow"
              aria-labelledby="question-flow-title"
            >
              <div className="question-flow-heading">
                <div>
                  <h2 id="question-flow-title">
                    <Clock3 size={18} /> Question history
                  </h2>
                  <p>
                    Submissions and reviewer feedback when changes are
                    requested. Draft saves are hidden.
                  </p>
                </div>
                <button
                  type="button"
                  className="secondary-action compact"
                  disabled={historyLoading}
                  onClick={() => void refreshQuestionHistory(questionId)}
                >
                  {historyLoading ? 'Refreshing…' : 'Refresh history'}
                </button>
              </div>
              {!questionHistory && historyLoading && (
                <p className="field-hint">Loading question history…</p>
              )}
              {questionHistory && importantRevisions.length === 0 && (
                <p className="field-hint">
                  No submissions or review activity yet.
                </p>
              )}
              {questionHistory && importantRevisions.length > 0 && (
                <div className="question-flow-list">
                  {visibleRevisions.map((revision) => {
                    const events = [
                      ...(revision.edit_source === 'ADMIN_CORRECTION'
                        ? [
                            {
                              id: revision.id,
                              created_at: revision.created_at,
                              kind: 'revision',
                              label: 'Administrator correction saved',
                              feedback: null,
                            },
                          ]
                        : []),
                      ...questionHistory.submissions
                        .filter(
                          (submission) =>
                            submission.revision_id === revision.id,
                        )
                        .map((submission) => ({
                          id: submission.id,
                          created_at: submission.created_at,
                          kind: 'submission',
                          label:
                            submission.action ===
                            'ADMIN_LATE_SUBMISSION_EXCEPTION'
                              ? 'Admin exception recorded · Sent for lead review'
                              : 'Submitted for lead review',
                          feedback: null,
                        })),
                      ...questionHistory.actions
                        .filter((action) => action.revision_id === revision.id)
                        .map((action) => ({
                          id: action.id,
                          created_at: action.created_at,
                          kind: 'review',
                          label: `${action.stage === 'LEAD' ? 'Lead' : 'Admin'} review · ${action.decision === 'REQUEST_CHANGES' ? 'Changes requested' : action.decision === 'REJECT' ? 'Rejected' : 'Approved'}`,
                          feedback: action.feedback,
                        })),
                    ].sort(
                      (a, b) =>
                        new Date(a.created_at).getTime() -
                        new Date(b.created_at).getTime(),
                    );
                    return (
                      <article
                        className="question-flow-revision"
                        key={revision.id}
                      >
                        <header>
                          <strong>Revision {revision.revision_number}</strong>
                        </header>
                        <ol>
                          {events.map((event) => (
                            <li
                              className={`question-flow-event ${event.kind}`}
                              key={event.id}
                            >
                              <span className="question-flow-marker" />
                              <div>
                                <strong>{event.label}</strong>
                                {event.feedback && <p>{event.feedback}</p>}
                                <small>
                                  {new Date(event.created_at).toLocaleString()}
                                </small>
                              </div>
                            </li>
                          ))}
                        </ol>
                      </article>
                    );
                  })}
                </div>
              )}
              {importantRevisions.length > 3 && (
                <button
                  type="button"
                  className="secondary-action compact"
                  onClick={() => setShowAllRevisions((value) => !value)}
                >
                  {showAllRevisions
                    ? 'Show recent history'
                    : `Show all ${importantRevisions.length} revisions`}
                </button>
              )}
            </section>
          )}
          <section
            className="contribution-progress"
            aria-label="Contribution policy and progress"
          >
            {activePolicy ? (
              <>
                <div className="progress-copy">
                  <strong>
                    {round === 'r0' ? 'Round 0' : 'Round 1'} submissions
                  </strong>
                  <span>{activePolicy.submitted_count} submitted</span>
                </div>
                <div className="progress-dates">
                  {!activePolicy.round_enabled && (
                    <span>This round is disabled.</span>
                  )}
                  {activePolicy.round_open_at && (
                    <span>
                      Round schedule opens{' '}
                      {formatPolicyDate(
                        activePolicy.round_open_at,
                        activePolicy.round_timezone,
                      )}{' '}
                      ({activePolicy.round_timezone})
                    </span>
                  )}
                  {activePolicy.round_close_at && (
                    <span>
                      Round schedule closes{' '}
                      {formatPolicyDate(
                        activePolicy.round_close_at,
                        activePolicy.round_timezone,
                      )}{' '}
                      ({activePolicy.round_timezone})
                    </span>
                  )}
                  {activePolicy.opens_at && (
                    <span>
                      Policy opens{' '}
                      {formatPolicyDate(
                        activePolicy.opens_at,
                        activePolicy.timezone,
                      )}
                    </span>
                  )}
                  {activePolicy.deadline ? (
                    <span>
                      Policy deadline{' '}
                      {formatPolicyDate(
                        activePolicy.deadline,
                        activePolicy.timezone,
                      )}{' '}
                      ({activePolicy.timezone})
                    </span>
                  ) : (
                    <span>No deadline set</span>
                  )}
                  <span>
                    After the policy deadline, submissions{' '}
                    {activePolicy.late_submission_rule === 'CLOSE'
                      ? 'close.'
                      : activePolicy.late_submission_rule === 'WARN'
                        ? 'continue with a warning.'
                        : 'need an administrator exception.'}
                  </span>
                  <span>
                    Revisions after the deadline{' '}
                    {activePolicy.revision_after_deadline_rule === 'ALLOW'
                      ? 'are allowed.'
                      : 'need an administrator exception.'}
                  </span>
                </div>
              </>
            ) : (
              <div className="progress-copy">
                <strong>Contribution policy not configured</strong>
                <span>
                  Questions cannot be submitted in this round until an
                  administrator sets the minimum, counting rule, and submission
                  window.
                </span>
              </div>
            )}
          </section>
          <div
            className="mobile-switch"
            role="group"
            aria-label="Authoring view"
          >
            <button
              type="button"
              aria-pressed={mobileTab === 'edit'}
              className={mobileTab === 'edit' ? 'selected' : ''}
              onClick={() => setMobileTab('edit')}
            >
              Edit question
            </button>
            <button
              type="button"
              aria-pressed={mobileTab === 'preview'}
              className={mobileTab === 'preview' ? 'selected' : ''}
              onClick={() => setMobileTab('preview')}
            >
              <Eye size={18} /> Candidate view
            </button>
          </div>

          <div
            className={`workbench${previewLayout === 'full' ? ' preview-full' : ''}`}
          >
            <section
              className={`editor-pane ${mobileTab === 'preview' ? 'mobile-hidden' : ''}`}
              aria-labelledby="editor-title"
              onChangeCapture={(event) => {
                if (
                  !questionReadOnly &&
                  (event.target as HTMLInputElement).type !== 'file'
                )
                  markDraftEdited();
              }}
            >
              <div className="section-heading">
                <div>
                  <h2 id="editor-title">Question details</h2>
                  <p>
                    {questionReadOnly
                      ? 'This question is read-only in its current status.'
                      : 'Draft a question for the recruitment bank.'}
                  </p>
                </div>
              </div>
              {Object.values(setupWarnings).some(Boolean) && (
                <div className="portal-notice warning" role="status">
                  <div>
                    <strong>Some question setup details are unavailable.</strong>
                    <ul>
                      {Object.values(setupWarnings)
                        .filter(Boolean)
                        .map((warning) => <li key={warning}>{warning}</li>)}
                    </ul>
                  </div>
                </div>
              )}
              {noEnabledRounds && (
                <div className="portal-notice warning" role="alert">
                  <strong>No question rounds are enabled.</strong>{' '}
                  Ask an administrator to enable a round before creating a question.
                </div>
              )}
              {fieldErrors.length > 0 && (
                <div className="portal-notice error" role="alert">
                  <div>
                    <strong>Please fix these details before saving or submitting:</strong>
                    <ul>
                      {fieldErrors.map((message, index) => (
                        <li key={`${index}-${message}`}>{message}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              <fieldset
                className="question-editor-fields"
                disabled={questionReadOnly || roundUnavailableForNewQuestion}
              >
                <div className="field-row two-columns">
                  <label className="field">
                    <span>Round</span>
                    <select
                      disabled={!scopeEditable || !questionSettingsLoaded}
                      value={round}
                      onChange={(event) => {
                        const next = event.target.value as 'r0' | 'r1';
                        setRound(next);
                        if (
                          !allowedQuestionTypes[next].includes(
                            type.toUpperCase(),
                          )
                        ) {
                          const nextType = firstAllowedQuestionType(
                            allowedQuestionTypes[next],
                          );
                          if (nextType) setType(nextType);
                        }
                      }}
                    >
                      <option value="r0" disabled={!enabledRounds.r0}>
                        {`Round 0: General by main domain${enabledRounds.r0 ? '' : ' (disabled)'}`}
                      </option>
                      <option value="r1" disabled={!enabledRounds.r1}>
                        {`Round 1: By subdomain${enabledRounds.r1 ? '' : ' (disabled)'}`}
                      </option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Question type</span>
                    <select
                      disabled={!scopeEditable || !questionSettingsLoaded}
                      value={type}
                      onChange={(event) =>
                        setType(event.target.value as typeof type)
                      }
                    >
                      {allowedQuestionTypes[round].includes('MCQ') && (
                        <option value="mcq">Multiple choice</option>
                      )}
                      {type === 'mcq' &&
                        !allowedQuestionTypes[round].includes('MCQ') && (
                          <option value="mcq" disabled>
                            Multiple choice (unavailable in this round)
                          </option>
                        )}
                      {allowedQuestionTypes[round].includes('WRITTEN') && (
                        <option value="written">Written response</option>
                      )}
                      {type === 'written' &&
                        !allowedQuestionTypes[round].includes('WRITTEN') && (
                          <option value="written" disabled>
                            Written response (unavailable in this round)
                          </option>
                        )}
                      {type === 'coding' && (
                        <option value="coding" disabled>
                          Coding (existing question)
                        </option>
                      )}
                    </select>
                  </label>
                </div>
                <label className="field">
                  <span>Main domain</span>
                  <select
                    required
                    disabled={!scopeEditable || domains.length === 0}
                    value={domainSlug}
                    onChange={(event) => {
                      const next = event.target.value;
                      setDomainSlug(next);
                      const firstSubdomain = eligibleSubdomains.find(
                        (item) => item.domain_slug === next,
                      );
                      setSubdomain(firstSubdomain?.slug ?? '');
                    }}
                  >
                    <option value="" disabled>
                      Select a main domain
                    </option>
                    {domains.map((domain) => (
                      <option key={domain.slug} value={domain.slug}>
                        {domain.name}
                      </option>
                    ))}
                  </select>
                  <small className="field-hint">
                    Each main domain has its own general Round 0 pool. Round 1
                    questions also need a subdomain within this domain.
                  </small>
                  {domains.length === 0 && (
                    <small className="field-hint">
                      No enabled domains are available. Ask an administrator to
                      configure the question taxonomy.
                    </small>
                  )}
                </label>
                {round === 'r1' && (
                  <label className="field">
                    <span>Subdomain for Round 1</span>
                    <select
                      required
                      disabled={!scopeEditable || domainSubdomains.length === 0}
                      value={subdomain}
                      onChange={(event) => setSubdomain(event.target.value)}
                    >
                      {domainSubdomains.map((item) => (
                        <option key={item.slug} value={item.slug}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                    {domainSubdomains.length === 0 && (
                      <small className="field-hint">
                        No eligible subdomains are available for this main
                        domain. Ask an administrator to enable Round 1, enable a
                        subdomain, and select it for Round 1.
                      </small>
                    )}
                  </label>
                )}
                <label className="field">
                  <span>
                    Question title <small>Internal</small>
                  </span>
                  <input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="A short working title"
                  />
                </label>
                <label className="field">
                  <span>Question prompt</span>
                  <textarea
                    className="prompt-input"
                    value={prompt}
                    onChange={(event) => setPrompt(event.target.value)}
                    rows={4}
                    placeholder="Write the question as candidates will see it…"
                  />
                  <small className="field-hint">
                    Markdown supported · Headings, lists, links, inline code,
                    and fenced code blocks
                  </small>
                </label>
                <ImageUploadField
                  label="Add question image"
                  image={questionImage}
                  uploadState={uploadStates.question}
                  onUpload={(file) =>
                    uploadImage(file, 'question', setQuestionImage)
                  }
                  onAltTextChange={(altText) =>
                    setQuestionImage((image) =>
                      image ? { ...image, altText } : image,
                    )
                  }
                  onRemove={() => {
                    markDraftEdited();
                    setQuestionImage(undefined);
                    setUploadStates((current) => {
                      const next = { ...current };
                      delete next.question;
                      return next;
                    });
                  }}
                />
                {type === 'mcq' && (
                  <fieldset className="option-editor">
                    <legend>
                      Answer choices{' '}
                      <span>
                        (4 required ·{' '}
                        {answerMode === 'single'
                          ? 'select one correct answer'
                          : 'select all correct answers'}
                        )
                      </span>
                    </legend>
                    <label className="field">
                      <span>Answer mode</span>
                      <select
                        value={answerMode}
                        onChange={(event) => {
                          const mode = event.target.value as
                            'single' | 'multiple';
                          markDraftEdited();
                          setAnswerMode(mode);
                          if (mode === 'single')
                            setCorrectOptions((current) => current.slice(0, 1));
                        }}
                      >
                        <option
                          value="single"
                          disabled={!allowedMcqModes[round].includes('single')}
                        >
                          Single answer
                        </option>
                        <option
                          value="multiple"
                          disabled={
                            !allowedMcqModes[round].includes('multiple')
                          }
                        >
                          Multiple answers
                        </option>
                      </select>
                    </label>
                    {options.map((option, index) => (
                      <div className="choice-editor" key={option.id}>
                        <div className="choice-row">
                          <label
                            className={`choice-index${correctOptions.includes(option.id) ? ' correct-choice' : ''}`}
                          >
                            <input
                              className="choice-correct-input"
                              type="checkbox"
                              name="correct-answer"
                              aria-label={`Select choice ${index + 1} as correct`}
                              checked={correctOptions.includes(option.id)}
                              onChange={() => {
                                markDraftEdited();
                                if (answerMode === 'single') {
                                  setCorrectOptions([option.id]);
                                } else
                                  setCorrectOptions((current) =>
                                    current.includes(option.id)
                                      ? current.filter((id) => id !== option.id)
                                      : [...current, option.id],
                                  );
                              }}
                            />
                            <span>
                              {correctOptions.includes(option.id) ? (
                                <Check size={14} strokeWidth={3} />
                              ) : (
                                String.fromCharCode(65 + index)
                              )}
                            </span>
                          </label>
                          <input
                            aria-label={`Choice ${String.fromCharCode(65 + index)} text`}
                            value={option.text}
                            onChange={(event) =>
                              updateOption(option.id, event.target.value)
                            }
                            placeholder="Answer text (or add an image)"
                          />
                        </div>
                        <ImageUploadField
                          label={`Add image to choice ${String.fromCharCode(65 + index)}`}
                          image={option.image}
                          uploadState={uploadStates[option.id]}
                          onUpload={(file) =>
                            uploadImage(file, option.id, (image) =>
                              setOptionImage(option.id, image),
                            )
                          }
                          onAltTextChange={(altText) =>
                            setOptionImage(
                              option.id,
                              option.image
                                ? { ...option.image, altText }
                                : undefined,
                            )
                          }
                          onRemove={() => {
                            markDraftEdited();
                            setOptionImage(option.id);
                            setUploadStates((current) => {
                              const next = { ...current };
                              delete next[option.id];
                              return next;
                            });
                          }}
                        />
                      </div>
                    ))}
                    <p className="field-hint">
                      Each choice can contain text, an image, or both. Correct
                      answers never appear in candidate view.
                    </p>
                  </fieldset>
                )}

                <section
                  className="code-block-editor"
                  aria-labelledby="code-block-title"
                >
                  <div className="code-block-heading">
                    <div>
                      <h3 id="code-block-title">Technical code block</h3>
                      <p>
                        Optional example shown to candidates. Code is never
                        executed.
                      </p>
                    </div>
                    <label className="code-language">
                      <span className="sr-only">Code language</span>
                      <select
                        value={codeLanguage}
                        onChange={(event) =>
                          setCodeLanguage(event.target.value)
                        }
                      >
                        <option>Python</option>
                        <option>JavaScript</option>
                        <option>Java</option>
                        <option>C++</option>
                        <option>SQL</option>
                      </select>
                    </label>
                  </div>
                  <textarea
                    className="code-editor-input"
                    value={codeBlock}
                    maxLength={20000}
                    onChange={(event) => setCodeBlock(event.target.value)}
                    rows={6}
                    spellCheck={false}
                    placeholder={
                      'def solve(items):\n    # Add an example for candidates\n    return items'
                    }
                    aria-label="Technical question code block"
                  />
                </section>

                {type === 'coding' && (
                  <div className="field-row two-columns coding-fields">
                    <label className="field">
                      <span>Answer language</span>
                      <select
                        value={language}
                        onChange={(event) => setLanguage(event.target.value)}
                      >
                        <option>Python</option>
                        <option>JavaScript</option>
                        <option>Java</option>
                        <option>C++</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>Constraints</span>
                      <input
                        value={constraints}
                        onChange={(event) => setConstraints(event.target.value)}
                        placeholder="e.g. 1 ≤ n ≤ 10⁵"
                      />
                    </label>
                    <label className="field">
                      <span>Example input</span>
                      <textarea
                        rows={2}
                        value={sampleInput}
                        onChange={(event) => setSampleInput(event.target.value)}
                        placeholder="Sample input"
                      />
                    </label>
                    <label className="field">
                      <span>Example output</span>
                      <textarea
                        rows={2}
                        value={sampleOutput}
                        onChange={(event) =>
                          setSampleOutput(event.target.value)
                        }
                        placeholder="Sample output"
                      />
                    </label>
                    <p className="field-hint span-all">
                      Preview only. Submitted code is never executed.
                    </p>
                  </div>
                )}
                {type === 'written' && (
                  <div className="private-review">
                    <label className="field">
                      <span>
                        Reviewer rubric <small>Private</small>
                      </span>
                      <textarea
                        value={rubric}
                        onChange={(event) => setRubric(event.target.value)}
                        rows={3}
                        placeholder="What should a reviewer look for?"
                      />
                    </label>
                  </div>
                )}
                <div className="field-row two-columns metadata-row">
                  <label className="field">
                    <span>Difficulty</span>
                    <select
                      value={difficulty}
                      onChange={(event) => setDifficulty(event.target.value)}
                    >
                      <option>Easy</option>
                      <option>Medium</option>
                      <option>Hard</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Estimated time</span>
                    <div className="number-control">
                      <input
                        type="number"
                        min={1}
                        value={duration}
                        onChange={(event) =>
                          setDuration(Number(event.target.value) || 1)
                        }
                      />
                      <span>sec</span>
                    </div>
                  </label>
                </div>
                <div className="field-row two-columns metadata-row">
                  <label className="field">
                    <span>
                      Topic tags <small>Internal</small>
                    </span>
                    <input
                      value={tags}
                      onChange={(event) => setTags(event.target.value)}
                      placeholder="Separate tags with commas"
                    />
                  </label>
                  <label className="field">
                    <span>
                      Source / attribution <small>Internal</small>
                    </span>
                    <input
                      value={source}
                      onChange={(event) => setSource(event.target.value)}
                      placeholder="Reference, URL, or original"
                    />
                  </label>
                </div>
              </fieldset>
              <button
                type="button"
                className="private-toggle"
                aria-expanded={showPrivate}
                onClick={() => setShowPrivate((value) => !value)}
              >
                <span>
                  <ShieldCheck size={18} /> Private review details
                </span>
                <ChevronDown
                  className={showPrivate ? 'rotate' : ''}
                  size={18}
                />
              </button>
              {showPrivate && (
                <div className="private-review">
                  <p className="private-note">
                    <ShieldCheck size={16} /> Authorized reviewers only. Never
                    shown in candidate view.
                  </p>
                  {type === 'mcq' && (
                    <label className="field">
                      <span>
                        Answer explanation <small>Private</small>
                      </span>
                      <textarea
                        disabled={questionReadOnly}
                        value={explanation}
                        onChange={(event) => setExplanation(event.target.value)}
                        rows={3}
                        placeholder="Explain why the answer is correct."
                      />
                    </label>
                  )}
                  {type === 'coding' && (
                    <label className="field">
                      <span>
                        Reference solution <small>Private</small>
                      </span>
                      <textarea
                        disabled={questionReadOnly}
                        value={referenceSolution}
                        onChange={(event) =>
                          setReferenceSolution(event.target.value)
                        }
                        rows={4}
                        placeholder="Optional solution for reviewers"
                      />
                    </label>
                  )}
                  {type === 'coding' && (
                    <label className="field">
                      <span>
                        Reviewer rubric <small>Private</small>
                      </span>
                      <textarea
                        disabled={questionReadOnly}
                        value={rubric}
                        onChange={(event) => setRubric(event.target.value)}
                        rows={3}
                        placeholder="What should a reviewer look for?"
                      />
                    </label>
                  )}
                </div>
              )}
              {questionReadOnly ? (
                <p className="question-readonly-note" role="status">
                  Draft and submit actions are unavailable for this question.
                </p>
              ) : (
                <>
                  {adminCorrectionDraft && (
                    <p className="question-readonly-note" role="status">
                      This correction will go through review. The currently
                      approved version stays published until the correction is
                      approved.
                    </p>
                  )}
                  <div className="editor-actions">
                    <button
                      type="button"
                      className="save-button"
                      disabled={
                        roundUnavailableForNewQuestion ||
                        saveState === 'saving' ||
                        saveState === 'submitting' ||
                        hasUploadingImage
                      }
                      onClick={() => void saveDraft()}
                    >
                      <Save size={18} />{' '}
                      {saveState === 'saving' ? 'Saving…' : 'Save draft'}
                    </button>
                    <button
                      type="button"
                      className="submit-button"
                      disabled={
                        roundUnavailableForNewQuestion ||
                        saveState === 'saving' ||
                        saveState === 'submitting' ||
                        hasUploadingImage
                      }
                      onClick={confirmSubmitForReview}
                    >
                      {saveState === 'submitting'
                        ? 'Submitting…'
                        : 'Submit for review'}{' '}
                      <ArrowRight size={18} />
                    </button>
                  </div>
                </>
              )}
            </section>

            <section
              className={`preview-pane ${previewLayout === 'fit' && mobileTab === 'edit' ? 'mobile-hidden' : ''}`}
              aria-labelledby="preview-title"
            >
              <div className="preview-head">
                <div>
                  <div className="preview-titleline">
                    <Eye size={18} />
                    <h2 id="preview-title">Candidate view</h2>
                  </div>
                  <p>Live preview, {round === 'r0' ? 'Round 0' : 'Round 1'}</p>
                </div>
                <button
                  type="button"
                  className="preview-more"
                  aria-label="Preview settings"
                  aria-expanded={previewSettingsOpen}
                  aria-controls="preview-settings-panel"
                  onClick={() => setPreviewSettingsOpen((open) => !open)}
                >
                  <Settings2 size={19} />
                </button>
              </div>
              {previewSettingsOpen && (
                <div className="preview-settings" id="preview-settings-panel">
                  <strong>Preview layout</strong>
                  <div role="group" aria-label="Candidate preview layout">
                    <button
                      type="button"
                      className={previewLayout === 'fit' ? 'selected' : ''}
                      aria-pressed={previewLayout === 'fit'}
                      onClick={() => {
                        setPreviewLayout('fit');
                        setPreviewSettingsOpen(false);
                      }}
                    >
                      Fit width
                    </button>
                    <button
                      type="button"
                      className={previewLayout === 'full' ? 'selected' : ''}
                      aria-pressed={previewLayout === 'full'}
                      onClick={() => {
                        setPreviewLayout('full');
                        setMobileTab('preview');
                        setPreviewSettingsOpen(false);
                      }}
                    >
                      Full width
                    </button>
                  </div>
                  <small>
                    {previewLayout === 'fit'
                      ? 'Keep the editor and candidate preview side by side.'
                      : 'Show the candidate preview full screen.'}
                  </small>
                </div>
              )}
              <div className="preview-notice">
                <Sparkles size={17} />
                <span>Just as a candidate will see it</span>
                <span className="notice-check">
                  <Check size={15} />
                </span>
              </div>
              <div
                className={`candidate-preview-viewport${previewLayout === 'fit' ? ' fit-width' : ''}`}
              >
                <CandidatePreview
                  question={candidateQuestion}
                  emptyOptionIds={options
                    .filter((option) => !option.text.trim() && !option.image)
                    .map((option) => option.id)}
                />
              </div>
              <div className="privacy-footnote">
                <ShieldCheck size={17} />
                <span>Answer keys and reviewer notes are kept private.</span>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
