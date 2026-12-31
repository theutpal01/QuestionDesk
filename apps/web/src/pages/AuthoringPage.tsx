import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Check,
  Code2,
  Eye,
  ImagePlus,
  Maximize2,
  Minimize2,
  PencilLine,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  candidateQuestionSchema,
  questionContentSchema,
  questionDraftSchema,
  type CandidateQuestion,
  type QuestionContent,
  type UploadedImage,
} from '@gdg/shared';
import { confirmAction } from '../components/ConfirmDialog';
import { FieldError } from '../components/Feedback';
import { CandidatePreview } from '../components/CandidatePreview';
import { PortalLayout, PortalLoading } from '../components/PortalLayout';
import { StatusChip } from '../components/StatusChip';
import {
  notifyError,
  notifySuccess,
  userFacingErrorMessage,
  useToastMessage,
} from '../components/ToastNotifications';
import {
  formatPolicyDate,
  policyDue,
  policyWindow,
  timeLeft,
  type ContributionPolicy,
} from '../lib/policy';
import {
  DraftFieldValidationError,
  questionFieldIssues,
  type QuestionFieldIssue,
} from '../lib/question-fields';
import { imageMarkdown, insertAtCursor } from '../lib/insert-image';
import { navigate } from '../lib/navigation';
import { expireWorkCounts } from '../lib/work-counts';
import { cachedSession, loadSession, type PortalSession } from '../lib/session';
import {
  dropUnsent,
  hasContent,
  keepUnsent,
  moveUnsent,
  readUnsent,
  type UnsentDraft,
  type UnsentFields,
} from '../lib/unsent-draft';
import { newQuestionHref, readPlacement } from '../lib/workflow';
import { Input } from '@/components/ui/input';
import { FormField } from '../components/FormField';
import { Button as UiButton } from '@/components/ui/button';
import { Button, ButtonLink } from '../components/Button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Toggle } from '@/components/ui/toggle';
import { Choice } from '../components/Choice';
import { IconButton } from '../components/IconButton';
import { Textarea } from '@/components/ui/textarea';
import { DisclosureTrigger } from '../components/Disclosure';
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible';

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

function isAdministrator(session: Pick<PortalSession, 'roles'>) {
  return session.roles.some(({ role }) =>
    ['ADMIN', 'COMMUNITY_LEAD'].includes(role),
  );
}

function actionErrorMessage(error: unknown, fallback: string) {
  if (questionFieldIssues(error).length)
    return 'Fix the listed details and try again.';
  return userFacingErrorMessage(
    error instanceof Error ? error.message : '',
    fallback,
  );
}

const named = (...names: string[]) =>
  names.map((name) => ({ value: name, label: name }));

function createBlankOptions(): Option[] {
  return Array.from({ length: 4 }, () => ({
    id: crypto.randomUUID(),
    text: '',
  }));
}

type AuthState =
  | { status: 'loading' }
  | { status: 'signed_out' }
  | ({ status: 'signed_in' } & PortalSession);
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

/** A first guess at alt text; never empty, within the 250 character limit. */
function altFromFile(file: File) {
  const name = file.name.replace(/\.[^.]*$/, '').replace(/\]/g, '');
  return name.trim().slice(0, 250) || 'Question image';
}

/**
 * If `text` is a single https URL whose path ends in a supported image
 * extension (.png/.jpg/.jpeg/.webp, case-insensitive, ignoring ?query/#hash),
 * returns the parsed URL; otherwise null. Only such URLs are intercepted on
 * paste, so ordinary link pastes stay as text. The server only ingests https
 * (an http URL is rejected as BAD_URL), so http image links are deliberately
 * NOT intercepted here — they paste as literal text rather than being
 * swallowed into a failed ingest.
 */
function imageUrlFromText(text: string): URL | null {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (!/\.(png|jpe?g|webp)$/i.test(url.pathname)) return null;
  return url;
}

/** Alt text from an image URL's filename (no extension); never empty. */
function altFromImageUrl(url: URL): string {
  const name = url.pathname.split('/').pop() ?? '';
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    /* keep the raw name */
  }
  const base = decoded
    .replace(/\.[^.]*$/, '')
    .replace(/\]/g, '')
    .trim();
  return base.slice(0, 250) || 'Question image';
}

function ImageUploadField({
  label,
  iconOnly = false,
  altTextId,
  image,
  uploadState,
  onUpload,
  onAltTextChange,
  onRemove,
}: {
  label: string;
  iconOnly?: boolean;
  altTextId?: string;
  image: UploadedImage | undefined;
  uploadState: UploadState | undefined;
  onUpload: (file: File) => void;
  onAltTextChange: (altText: string) => void;
  onRemove: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const uploading = uploadState?.status === 'uploading';
  const pick = () => fileRef.current?.click();
  return (
    <div className="image-upload-field">
      {iconOnly ? (
        <IconButton label={label} disabled={uploading} onClick={pick}>
          <ImagePlus aria-hidden="true" />
        </IconButton>
      ) : (
        <Button
          size="compact"
          className="border-dashed"
          aria-label={label}
          disabled={uploading}
          onClick={pick}
        >
          <ImagePlus size={17} aria-hidden="true" />
          {image ? 'Replace image' : 'Add image'}
        </Button>
      )}
      <input
        ref={fileRef}
        hidden
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-label={label}
        disabled={uploading}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) onUpload(file);
          event.currentTarget.value = '';
        }}
      />
      {uploadState?.status === 'uploading' && (
        <p className="upload-status" role="status">
          Uploading {uploadState.progress}%
        </p>
      )}
      {uploadState?.status === 'error' && (
        <p className="upload-status field-error" role="alert">
          {uploadState.message}
        </p>
      )}
      {image && (
        <div className="uploaded-image-row">
          <img
            src={image.url}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
          />
          <FormField>
            <span>Image description</span>
            <Input
              id={altTextId}
              value={image.altText}
              maxLength={250}
              onChange={(event) => onAltTextChange(event.target.value)}
              placeholder="Describe the image for screen readers"
            />
          </FormField>
          <IconButton label="Remove image" onClick={onRemove}>
            <X size={17} />
          </IconButton>
        </div>
      )}
    </div>
  );
}

export function AuthoringPage() {
  const [placement] = useState(() => readPlacement(window.location.search));
  const [round, setRound] = useState<'r0' | 'r1'>('r0');
  const [domains, setDomains] = useState<QuestionDomain[]>([]);
  const [domainSlug, setDomainSlug] = useState('');
  const [subdomain, setSubdomain] = useState(placement.subdomain ?? '');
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
  const [enabledRounds, setEnabledRounds] = useState<
    Record<'r0' | 'r1', boolean>
  >({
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
  const [mobileTab, setMobileTab] = useState<'edit' | 'preview'>('edit');
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [codeOpen, setCodeOpen] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(false);
  // Fields are only marked once the person has tried to save or submit.
  const [showFieldErrors, setShowFieldErrors] = useState(false);
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' });
  const [memberPolicies, setMemberPolicies] = useState<ContributionPolicy[]>(
    [],
  );
  const [questionId, setQuestionId] = useState<string>();
  const [questionStatus, setQuestionStatus] = useState<string>();
  const [adminCorrectionDraft, setAdminCorrectionDraft] = useState(false);
  const [published, setPublished] = useState(false);
  const [questionHistory, setQuestionHistory] =
    useState<QuestionHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  useToastMessage(historyError, () => setHistoryError(''), 'error');
  const [serverIssues, setServerIssues] = useState<QuestionFieldIssue[]>([]);
  const [setupWarnings, setSetupWarnings] = useState<Record<string, string>>(
    {},
  );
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
  const activeRef = useRef(true);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const inlineFileRef = useRef<HTMLInputElement>(null);
  const inlineUploadCountRef = useRef(0);
  // Uploaded from the button, waiting for a description before insertion.
  const [pendingImages, setPendingImages] = useState<
    Array<{ key: string; image: UploadedImage; alt: string }>
  >([]);
  const [restoredAt, setRestoredAt] = useState<number>();
  const [olderEdits, setOlderEdits] = useState<UnsentDraft>();
  const [keptOnDevice, setKeptOnDevice] = useState(true);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  function applyUnsent(draft: UnsentDraft) {
    const { fields } = draft;
    setRound(fields.round);
    setDomainSlug(fields.domainSlug);
    setSubdomain(fields.subdomain);
    setType(fields.type);
    setTitle(fields.title);
    setPrompt(fields.prompt);
    setQuestionImage(fields.questionImage);
    setOptions(fields.options);
    setCorrectOptions(fields.correctOptions);
    setAnswerMode(fields.answerMode);
    setExplanation(fields.explanation);
    setSource(fields.source);
    setTags(fields.tags);
    setDuration(fields.duration);
    setLanguage(fields.language);
    setCodeLanguage(fields.codeLanguage);
    setCodeBlock(fields.codeBlock);
    setSampleInput(fields.sampleInput);
    setSampleOutput(fields.sampleOutput);
    setConstraints(fields.constraints);
    setReferenceSolution(fields.referenceSolution);
    setRubric(fields.rubric);
    setDifficulty(fields.difficulty);
    setRestoredAt(draft.savedAt);
    setOlderEdits(undefined);
    setHasUserEdited(true);
    setIsDirty(true);
  }

  useEffect(() => {
    void (async () => {
      let session = cachedSession();
      if (session) {
        // Open straight away, and only step in if the server ended the session.
        void loadSession().then((result) => {
          if (activeRef.current && !result.session) {
            setFormMessage(result.message);
            setAuth({ status: 'signed_out' });
          }
        });
      } else {
        const result = await loadSession();
        session = result.session;
        if (!session) {
          setFormMessage(result.message);
          setAuth({ status: 'signed_out' });
          return;
        }
      }
      const userId = session.user.id;
      const openedId = window.location.pathname.match(
        /^\/questions\/([0-9a-f-]{36})$/i,
      )?.[1];
      setAuth({ status: 'signed_in', ...session });
      let startingPlace = placement;
      if (!openedId) {
        const unsent = readUnsent(window.localStorage, userId);
        if (unsent) {
          applyUnsent(unsent);
          startingPlace = {
            round: unsent.fields.round,
            domain: unsent.fields.domainSlug,
            subdomain: unsent.fields.subdomain,
          };
        }
      }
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
          const startingDomain =
            domainData.find((item) => item.slug === startingPlace.domain) ??
            domainData[0];
          if (startingDomain)
            setDomainSlug((current) => current || startingDomain.slug);
        })
        .catch(() =>
          setSetupWarnings((current) => ({
            ...current,
            domains:
              'Question domains could not be loaded. Refresh this page before saving or submitting.',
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
            taxonomy:
              'Round 1 subdomains could not be loaded. Refresh this page before choosing a Round 1 question.',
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
          setEnabledRounds((current) => ({
            ...current,
            ...nextEnabledRounds,
          }));
          if (!questionIdRef.current) {
            const firstEnabledRound =
              startingPlace.round && nextEnabledRounds[startingPlace.round]
                ? startingPlace.round
                : (['r0', 'r1'] as const).find(
                    (code) => nextEnabledRounds[code],
                  );
            if (firstEnabledRound) {
              setRound(firstEnabledRound);
              const types =
                roundSettings.find(
                  (item) => item.code.toLowerCase() === firstEnabledRound,
                )?.allowed_types ?? [];
              setType((current) =>
                types.includes(current.toUpperCase())
                  ? current
                  : (firstAllowedQuestionType(types) ?? current),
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
            settings:
              'Question type settings could not be loaded. Refresh this page before choosing a question type.',
          })),
        );
      void fetch('/api/v1/questions/policies/me', { credentials: 'include' })
        .then(async (policyResponse) => {
          if (!policyResponse.ok) throw new Error('unavailable');
          const policyResult = (await policyResponse.json()) as {
            data?: ContributionPolicy[];
          };
          if (!policyResult.data) throw new Error('unavailable');
          setMemberPolicies(policyResult.data);
          setSetupWarnings((current) => ({ ...current, policies: '' }));
        })
        .catch(() =>
          setSetupWarnings((current) => ({
            ...current,
            policies:
              'Submission dates and contribution requirements could not be loaded. Check with an administrator before submitting.',
          })),
        );
      try {
        if (openedId) {
          const detailResponse = await fetch(`/api/v1/questions/${openedId}`, {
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
              publishedRevisionId: string | null;
              domainSlug: string;
              candidate: CandidateQuestion;
              editor: QuestionContent;
              subdomain: string | null;
            };
          };
          // Open the draft even if it breaks a newer rule; saving reports it.
          const parsedEditor = questionContentSchema.safeParse(
            detail.data.editor,
          );
          const loaded = parsedEditor.success
            ? parsedEditor.data
            : detail.data.editor;
          questionIdRef.current = detail.data.id;
          questionVersionRef.current = detail.data.version;
          setQuestionId(detail.data.id);
          setQuestionStatus(detail.data.status);
          setAdminCorrectionDraft(
            detail.data.currentEditSource === 'ADMIN_CORRECTION',
          );
          setPublished(Boolean(detail.data.publishedRevisionId));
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
          const unsent = readUnsent(window.localStorage, userId, openedId);
          // Submitting does not change the version, so check the status too.
          const stillEditable =
            detail.data.status === 'DRAFT' ||
            detail.data.status.startsWith('CHANGES_REQUESTED_') ||
            (detail.data.status === 'APPROVED' && isAdministrator(session));
          if (unsent && stillEditable && unsent.version === detail.data.version)
            applyUnsent(unsent);
          else if (unsent) setOlderEdits(unsent);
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

  function insertImageReference(image: UploadedImage, alt: string) {
    const markdown = imageMarkdown(alt, image.url);
    const textarea = promptRef.current;
    markDraftEdited();
    if (!textarea) {
      setPrompt((current) => current + markdown);
      return;
    }
    // Read the live value: typing may have continued during the upload.
    const next = insertAtCursor(
      textarea.value,
      textarea.selectionStart,
      textarea.selectionEnd,
      markdown,
    );
    // Render now, so a second upload finishing next sees this insertion.
    flushSync(() => setPrompt(next.value));
    textarea.focus();
    textarea.setSelectionRange(next.caret, next.caret);
  }

  // Each inline upload has its own slot, so saving waits for all of them.
  function uploadInlineImage(
    file: File,
    onUploaded: (image: UploadedImage, key: string) => void,
  ) {
    const key = `prompt-inline-${++inlineUploadCountRef.current}`;
    uploadImage(file, key, (image) => onUploaded(image, key));
  }

  function clearInlineUploadErrors() {
    setUploadStates((current) =>
      Object.fromEntries(
        Object.entries(current).filter(
          ([slot, upload]) =>
            !slot.startsWith('prompt-inline-') || upload.status !== 'error',
        ),
      ),
    );
  }

  /** Uploads pasted or dropped images straight into the prompt. */
  function insertImageFiles(files: File[]) {
    clearInlineUploadErrors();
    for (const file of files)
      uploadInlineImage(file, (image) =>
        insertImageReference(image, altFromFile(file)),
      );
  }

  /**
   * Re-hosts a pasted external image URL through the server, which fetches it
   * once (SSRF-hardened) and uploads it to ImgBB, then inserts the hosted
   * reference. The raw URL is never inserted directly.
   */
  async function ingestImageUrl(url: URL) {
    if (auth.status !== 'signed_in') return;
    try {
      const response = await fetch('/api/v1/attachments/image-from-url', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': auth.csrfToken,
        },
        body: JSON.stringify({ url: url.toString() }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        data?: {
          url?: string;
          mediaType?: UploadedImage['mediaType'];
          byteSize?: number;
        };
        error?: { message?: string };
      };
      if (
        response.status !== 201 ||
        !result.data?.url ||
        !result.data.mediaType ||
        typeof result.data.byteSize !== 'number'
      ) {
        notifyError(
          result.error?.message ??
            'The image could not be added. Check the URL and try again.',
        );
        return;
      }
      const alt = altFromImageUrl(url);
      insertImageReference(
        {
          url: result.data.url,
          mediaType: result.data.mediaType,
          byteSize: result.data.byteSize,
          altText: alt,
        },
        alt,
      );
    } catch {
      notifyError(
        'The image could not be added. Check your connection and try again.',
      );
    }
  }

  function insertPendingImage(key: string) {
    const pending = pendingImages.find((item) => item.key === key);
    const alt = pending?.alt.trim();
    if (!pending || !alt) return;
    setPendingImages((current) => current.filter((item) => item.key !== key));
    insertImageReference(pending.image, alt);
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
              altText:
                image.altText.trim() || `Answer choice ${index + 1} image`,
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
  const editableStatus =
    questionStatus === 'DRAFT' ||
    Boolean(questionStatus?.startsWith('CHANGES_REQUESTED_'));
  // Administrators save approved questions directly, and only when they choose
  // to: autosave would publish half-finished edits.
  const editingApproved =
    published &&
    auth.status === 'signed_in' &&
    isAdministrator(auth) &&
    (questionStatus === 'APPROVED' || (editableStatus && adminCorrectionDraft));
  const scopeEditable = !questionId || (editableStatus && !editingApproved);
  const noEnabledRounds =
    questionSettingsLoaded && !Object.values(enabledRounds).some(Boolean);
  const roundUnavailableForNewQuestion =
    noEnabledRounds && !questionIdRef.current;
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
  const latestDecision = [...(questionHistory?.actions ?? [])].sort(
    (left, right) => Date.parse(right.created_at) - Date.parse(left.created_at),
  )[0];
  const requestedChanges =
    latestDecision?.decision === 'REQUEST_CHANGES' &&
    (questionStatus === 'DRAFT' ||
      questionStatus?.startsWith('CHANGES_REQUESTED'))
      ? latestDecision
      : undefined;
  const hasUploadingImage = Object.values(uploadStates).some(
    (upload) => upload.status === 'uploading',
  );
  const questionReadOnly = Boolean(
    questionId && !editableStatus && !editingApproved,
  );

  useEffect(() => {
    // Wait for the subdomain list, or a linked subdomain would be cleared.
    if (round !== 'r1' || !domainSlug || !eligibleSubdomains.length) return;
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
      throw new DraftFieldValidationError(questionFieldIssues(parsed.error));
    return parsed.data;
  }

  const draft = useMemo<{
    snapshot?: string;
    issues: QuestionFieldIssue[];
  }>(() => {
    try {
      return { snapshot: JSON.stringify(buildDraftBody()), issues: [] };
    } catch (error) {
      return { issues: questionFieldIssues(error) };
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
    answerMode,
    correctOptions,
    explanation,
    language,
    constraints,
    sampleInput,
    sampleOutput,
    referenceSolution,
    rubric,
  ]);
  const draftSnapshot = draft.snapshot;
  const draftIssues = draft.issues.length ? draft.issues : serverIssues;
  const issueFor = (target: string) =>
    showFieldErrors
      ? draftIssues.find((issue) => issue.target.startsWith(target))?.message
      : undefined;
  const errorProps = (id: string) =>
    issueFor(id)
      ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` }
      : {};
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
    setServerIssues([]);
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
        if (
          existingId &&
          !editingApproved &&
          snapshot === lastSavedSnapshotRef.current
        ) {
          dropUnsent(window.localStorage, auth.user.id, existingId);
          return { id: existingId, version: existingVersion };
        }
        const draftBody = JSON.parse(snapshot) as ReturnType<
          typeof buildDraftBody
        >;
        const body = existingId
          ? {
              ...draftBody,
              expectedVersion: existingVersion,
              ...(editingApproved ? { publish: true } : {}),
            }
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
          data?: { id: string; version?: number; status?: string };
          error?: {
            message?: string;
            fields?: Array<{ path: string; message: string }>;
          };
        };
        if (result.error?.fields?.length)
          throw new DraftFieldValidationError(
            questionFieldIssues({ fields: result.error.fields }),
          );
        if (!response.ok || !result.data?.id)
          throw new Error(
            result.error?.message || 'The question could not be saved.',
          );
        const version = result.data.version ?? existingVersion;
        questionIdRef.current = result.data.id;
        questionVersionRef.current = version;
        lastSavedSnapshotRef.current = snapshot;
        setQuestionId(result.data.id);
        setQuestionVersion(version);
        setQuestionStatus(result.data.status ?? 'DRAFT');
        void refreshQuestionHistory(result.data.id);
        const userId = auth.user.id;
        if (latestDraftSnapshotRef.current === snapshot) {
          dropUnsent(window.localStorage, userId, existingId);
          setIsDirty(false);
          setRestoredAt(undefined);
        } else {
          moveUnsent(
            window.localStorage,
            userId,
            existingId,
            result.data.id,
            version,
          );
          setIsDirty(true);
        }
        // Leave the address alone if the person has already moved on.
        if (activeRef.current && window.location.pathname === '/questions/new')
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
    if (draftSnapshot === lastSavedSnapshotRef.current) {
      // The edits were undone, so there is nothing left to save.
      dropUnsent(window.localStorage, auth.user.id, questionIdRef.current);
      setIsDirty(false);
      return;
    }
    if (editingApproved || draftSnapshot === attemptedSnapshotRef.current)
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
          setServerIssues(questionFieldIssues(error));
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
    editingApproved,
  ]);

  const userId = auth.status === 'signed_in' ? auth.user.id : undefined;
  useEffect(() => {
    if (!userId || !draftReady || !isDirty || questionReadOnly) return;
    const fields: UnsentFields = {
      round,
      domainSlug,
      subdomain,
      type,
      title,
      prompt,
      ...(questionImage ? { questionImage } : {}),
      options,
      correctOptions,
      answerMode,
      explanation,
      source,
      tags,
      duration,
      language,
      codeLanguage,
      codeBlock,
      sampleInput,
      sampleOutput,
      constraints,
      referenceSolution,
      rubric,
      difficulty,
    };
    if (!questionId && !hasContent(fields)) {
      dropUnsent(window.localStorage, userId);
      return;
    }
    setKeptOnDevice(
      keepUnsent(window.localStorage, userId, questionId, {
        savedAt: Date.now(),
        version: questionVersion,
        fields,
      }),
    );
  }, [
    userId,
    draftReady,
    isDirty,
    questionReadOnly,
    questionId,
    questionVersion,
    round,
    domainSlug,
    subdomain,
    type,
    title,
    prompt,
    questionImage,
    options,
    correctOptions,
    answerMode,
    explanation,
    source,
    tags,
    duration,
    language,
    codeLanguage,
    codeBlock,
    sampleInput,
    sampleOutput,
    constraints,
    referenceSolution,
    rubric,
    difficulty,
  ]);

  // Edits are kept on this device, so only warn when something would be lost.
  const leavingLosesWork =
    hasUploadingImage || (isDirty && !questionReadOnly && !keptOnDevice);
  useEffect(() => {
    if (!leavingLosesWork) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [leavingLosesWork]);

  async function discardUnsent() {
    if (!userId) return;
    if (
      !(await confirmAction(
        questionId
          ? {
              title: 'Discard your unsaved edits?',
              message: 'The question goes back to its last saved version.',
              confirmLabel: 'Discard edits',
              cancelLabel: 'Keep editing',
              danger: true,
            }
          : {
              title: 'Discard this unfinished question?',
              message:
                'It is only kept on this device, so it can’t be restored.',
              confirmLabel: 'Discard and start new',
              cancelLabel: 'Keep writing',
              danger: true,
            },
      ))
    )
      return;
    clearAutosaveTimer();
    dropUnsent(window.localStorage, userId, questionId);
    // Keep the address, which may say which target this question is for.
    navigate(window.location.pathname + window.location.search);
  }

  function focusField(target: string) {
    setMobileTab('edit');
    setPreviewExpanded(false);
    // The field may only become visible after this render.
    window.setTimeout(() => {
      const field =
        document.getElementById(target) ??
        document.getElementById('question-title');
      field?.scrollIntoView({ block: 'center' });
      field?.focus({ preventScroll: true });
    });
  }

  function showIssues(issues: QuestionFieldIssue[]) {
    setShowFieldErrors(true);
    setIssuesOpen(true);
    if (issues[0]) focusField(issues[0].target);
  }

  async function saveDraft() {
    if (questionReadOnly) return;
    clearAutosaveTimer();
    setServerIssues([]);
    if (hasUploadingImage) {
      notifyError('Wait for image uploads to finish before saving.');
      return;
    }
    let snapshot: string;
    try {
      snapshot = JSON.stringify(buildDraftBody());
    } catch (error) {
      const issues = questionFieldIssues(error);
      if (issues.length) showIssues(issues);
      else
        notifyError(actionErrorMessage(error, 'The draft could not be saved.'));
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
        notifySuccess(
          editingApproved ? 'Approved question updated.' : 'Draft saved.',
        );
      } else {
        setSaveState('idle');
      }
    } catch (error) {
      setSaveState('error');
      const issues = questionFieldIssues(error);
      if (issues.length) {
        setServerIssues(issues);
        showIssues(issues);
      }
      notifyError(actionErrorMessage(error, 'The draft could not be saved.'));
    }
  }

  async function submitForReview() {
    if (questionReadOnly) return;
    clearAutosaveTimer();
    setServerIssues([]);
    if (hasUploadingImage) {
      notifyError('Wait for image uploads to finish before submitting.');
      return;
    }
    let snapshot: string;
    try {
      snapshot = JSON.stringify(buildDraftBody());
    } catch (error) {
      const issues = questionFieldIssues(error);
      if (issues.length) showIssues(issues);
      else
        notifyError(
          actionErrorMessage(error, 'The question could not be submitted.'),
        );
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
      notifySuccess('Sent for review.');
      expireWorkCounts();
      if (activeRef.current) navigate(`/questions/${saved.id}`);
    } catch (error) {
      setSaveState('error');
      const issues = questionFieldIssues(error);
      if (issues.length) {
        setServerIssues(issues);
        showIssues(issues);
      }
      notifyError(
        actionErrorMessage(error, 'The question could not be submitted.'),
      );
    }
  }

  async function confirmSubmitForReview() {
    if (questionReadOnly) return;
    if (draft.issues.length) {
      showIssues(draft.issues);
      return;
    }
    const questionLabel = title.trim() || 'Untitled question';
    if (
      await confirmAction({
        title: 'Submit for review?',
        message: `“${questionLabel}” goes to your lead. You can’t edit it while it is being reviewed.`,
        confirmLabel: 'Submit for review',
        cancelLabel: 'Keep editing',
      })
    ) {
      void submitForReview();
    }
  }

  async function confirmSaveApproved() {
    if (!editingApproved) return;
    if (draft.issues.length) {
      showIssues(draft.issues);
      return;
    }
    if (
      await confirmAction({
        title: 'Update this approved question?',
        message: `“${title.trim()}” stays approved and changes right away, without another review. If it was already sent to Recruitment, send it again.`,
        confirmLabel: 'Save changes',
        cancelLabel: 'Keep editing',
      })
    )
      void saveDraft();
  }

  if (auth.status === 'loading' || (auth.status === 'signed_in' && !draftReady))
    return <PortalLoading loading message="" />;
  if (auth.status === 'signed_out')
    return <PortalLoading loading={false} message={formMessage} />;

  const now = Date.now();
  const roundName = round === 'r0' ? 'Round 0' : 'Round 1';
  const submissionWindow = activePolicy && policyWindow(activePolicy, now);
  const due = activePolicy && policyDue(activePolicy);
  const dueIn = due && timeLeft(due.at, now);
  const busy = saveState === 'saving' || saveState === 'submitting';
  const saveLabel =
    saveState === 'saving'
      ? 'Saving…'
      : saveState === 'submitting'
        ? 'Submitting…'
        : saveState === 'error'
          ? 'Not saved'
          : saveState === 'saved' && !isDirty
            ? 'All changes saved'
            : editingApproved
              ? isDirty || questionStatus !== 'APPROVED'
                ? 'Changes not saved yet'
                : 'All changes saved'
              : isDirty
                ? draft.issues.length
                  ? keptOnDevice
                    ? 'Kept on this device'
                    : 'Not saved yet'
                  : 'Saving soon…'
                : questionId
                  ? 'All changes saved'
                  : 'New draft';
  const actionsDisabled =
    roundUnavailableForNewQuestion || busy || hasUploadingImage;
  const showCode = codeOpen || Boolean(codeBlock);
  const locked = questionReadOnly || roundUnavailableForNewQuestion;
  // A saved question can have a type its round no longer takes.
  const typeOptions = (
    [
      ['mcq', 'Multiple choice'],
      ['written', 'Written response'],
    ] as const
  ).flatMap(([value, label]) => {
    if (allowedQuestionTypes[round].includes(value.toUpperCase()))
      return [{ value, label, disabled: false }];
    return type === value
      ? [{ value, label: `${label} (not in this round)`, disabled: true }]
      : [];
  });
  const typeChoices =
    type === 'coding'
      ? [
          ...typeOptions,
          { value: type, label: 'Coding (existing question)', disabled: true },
        ]
      : typeOptions;

  return (
    <PortalLayout session={auth} active="write" title="Write a question">
      <div className="content-wrap write-page">
        <div className="page-heading">
          <div>
            <h1>{questionId ? 'Edit question' : 'Write a question'}</h1>
            {activePolicy && submissionWindow ? (
              <p className="page-subtitle">
                {roundName}: {activePolicy.submitted_count} of{' '}
                {activePolicy.min_count} submitted.{' '}
                {!submissionWindow.acceptsSubmissions ||
                submissionWindow.label === 'Open late'
                  ? submissionWindow.explanation
                  : due && dueIn
                    ? `Due ${formatPolicyDate(due.at, due.timezone)}, ${dueIn}.`
                    : 'No deadline.'}
                {submissionWindow.opensAt &&
                  ` They open ${formatPolicyDate(submissionWindow.opensAt.at, submissionWindow.opensAt.timezone)}.`}
              </p>
            ) : (
              <p className="page-subtitle">
                {roundName} is not taking submissions here yet. You can still
                save a draft.
              </p>
            )}
          </div>
          <StatusChip status={questionStatus} />
        </div>

        {restoredAt && isDirty && !questionReadOnly && (
          <Alert variant="info" className="mb-4" role="status">
            <AlertDescription className="notice-row">
              <span>
                {questionId
                  ? 'Your unsaved edits from '
                  : 'Picking up your unfinished question from '}
                {new Date(restoredAt).toLocaleString(undefined, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
                {questionId ? ' are back.' : '.'}
              </span>
              <Button
                variant="secondary"
                size="compact"
                disabled={saveState === 'saving' || saveState === 'submitting'}
                onClick={() => void discardUnsent()}
              >
                {questionId ? 'Discard edits' : 'Start a new one'}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {olderEdits && !questionReadOnly && (
          <Alert variant="warning" className="mb-4" role="status">
            <AlertDescription className="notice-row">
              <span>
                This question changed after you last edited it here. Your
                unsaved edits are still on this device.
              </span>
              <Button
                variant="secondary"
                size="compact"
                onClick={() => applyUnsent(olderEdits)}
              >
                Use my edits
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {requestedChanges && (
          <section className="requested-changes" aria-label="Requested changes">
            <strong>
              {requestedChanges.stage === 'LEAD'
                ? 'Your lead asked for changes'
                : 'An administrator asked for changes'}
            </strong>
            <p>{requestedChanges.feedback}</p>
          </section>
        )}
        {editingApproved && (
          <Alert variant="info" className="mb-4" role="status">
            <AlertDescription>
              {questionStatus === 'APPROVED'
                ? 'You’re editing an approved question. It changes only when you save, and doesn’t need another review.'
                : 'This edit of an approved question was never finished. The approved version stays as it was until you save.'}
            </AlertDescription>
          </Alert>
        )}
        {adminCorrectionDraft && editableStatus && !editingApproved && (
          <Alert variant="info" className="mb-4" role="status">
            <AlertDescription>
              This correction goes through review. The approved version stays
              published until then.
            </AlertDescription>
          </Alert>
        )}
        {questionReadOnly && (
          <Alert variant="info" className="mb-4" role="status">
            <AlertDescription>
              {questionStatus?.startsWith('REJECTED')
                ? 'This question was rejected, so it can no longer be edited.'
                : questionStatus === 'APPROVED'
                  ? 'This question is approved, so it can no longer be edited.'
                  : 'This question is with reviewers. You can edit it if they ask for changes.'}
            </AlertDescription>
          </Alert>
        )}
        {Object.values(setupWarnings).some(Boolean) && (
          <Alert variant="warning" className="mb-4" role="status">
            <AlertDescription>
              <ul>
                {Object.values(setupWarnings)
                  .filter(Boolean)
                  .map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {noEnabledRounds && (
          <Alert variant="warning" className="mb-4" role="alert">
            <AlertDescription>
              No rounds are open for new questions. Ask an administrator to turn
              one on.
            </AlertDescription>
          </Alert>
        )}

        <div
          className="view-switch mobile-switch"
          role="group"
          aria-label="View"
        >
          <Toggle
            pressed={mobileTab === 'edit'}
            onPressedChange={() => setMobileTab('edit')}
          >
            <PencilLine size={17} /> Edit
          </Toggle>
          <Toggle
            pressed={mobileTab === 'preview'}
            onPressedChange={() => setMobileTab('preview')}
          >
            <Eye size={17} /> Candidate view
          </Toggle>
        </div>

        <div className={`workbench${previewExpanded ? ' preview-full' : ''}`}>
          <section
            className={`editor-pane${mobileTab === 'preview' ? ' mobile-hidden' : ''}`}
            aria-label="Question editor"
            onChangeCapture={(event) => {
              if (
                !questionReadOnly &&
                (event.target as HTMLInputElement).type !== 'file'
              )
                markDraftEdited();
            }}
          >
            <fieldset className="question-editor-fields" disabled={locked}>
              <section
                className="form-section"
                aria-labelledby="placement-title"
              >
                <h2 id="placement-title">Placement</h2>
                <div className="field-grid">
                  <FormField>
                    <span>Round</span>
                    <Choice
                      id="question-round"
                      disabled={
                        locked || !scopeEditable || !questionSettingsLoaded
                      }
                      value={round}
                      onChange={(value) => {
                        markDraftEdited();
                        const next = value as 'r0' | 'r1';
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
                      options={[
                        {
                          value: 'r0',
                          label: `Round 0, general${enabledRounds.r0 ? '' : ' (off)'}`,
                          disabled: !enabledRounds.r0,
                        },
                        {
                          value: 'r1',
                          label: `Round 1, by subdomain${enabledRounds.r1 ? '' : ' (off)'}`,
                          disabled: !enabledRounds.r1,
                        },
                      ]}
                    />
                  </FormField>
                  <FormField>
                    <span>Question type</span>
                    <Choice
                      id="question-type"
                      disabled={
                        locked || !scopeEditable || !questionSettingsLoaded
                      }
                      value={type}
                      onChange={(value) => {
                        markDraftEdited();
                        setType(value as typeof type);
                      }}
                      options={typeChoices}
                    />
                  </FormField>
                  <FormField>
                    <span>Domain</span>
                    <Choice
                      id="question-domain"
                      placeholder="Choose a domain"
                      disabled={
                        locked || !scopeEditable || domains.length === 0
                      }
                      value={domainSlug}
                      onChange={(next) => {
                        markDraftEdited();
                        setDomainSlug(next);
                        const firstSubdomain = eligibleSubdomains.find(
                          (item) => item.domain_slug === next,
                        );
                        setSubdomain(firstSubdomain?.slug ?? '');
                      }}
                      options={domains.map((domain) => ({
                        value: domain.slug,
                        label: domain.name,
                      }))}
                    />
                  </FormField>
                  {round === 'r1' && (
                    <FormField>
                      <span>Subdomain</span>
                      <Choice
                        id="question-subdomain"
                        placeholder="Choose a subdomain"
                        disabled={
                          locked ||
                          !scopeEditable ||
                          domainSubdomains.length === 0
                        }
                        value={subdomain}
                        onChange={(next) => {
                          markDraftEdited();
                          setSubdomain(next);
                        }}
                        options={domainSubdomains.map((item) => ({
                          value: item.slug,
                          label: item.name,
                        }))}
                      />
                      {domainSubdomains.length === 0 && (
                        <small className="field-hint">
                          This domain has no Round 1 subdomains. Ask an
                          administrator to add one.
                        </small>
                      )}
                    </FormField>
                  )}
                </div>
              </section>

              <section
                className="form-section"
                aria-labelledby="question-section"
              >
                <h2 id="question-section">Question</h2>
                <FormField>
                  <span>Title</span>
                  <Input
                    id="question-title"
                    {...errorProps('question-title')}
                    value={title}
                    maxLength={240}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="Closures in a loop"
                  />
                  <FieldError
                    id="question-title-error"
                    message={issueFor('question-title')}
                  />
                </FormField>
                <FormField>
                  <span>Prompt</span>
                  <Textarea
                    ref={promptRef}
                    id="question-prompt"
                    {...errorProps('question-prompt')}
                    className="prompt-input"
                    value={prompt}
                    onChange={(event) => setPrompt(event.target.value)}
                    onPaste={(event) => {
                      const images = Array.from(
                        event.clipboardData.files,
                      ).filter((file) => file.type.startsWith('image/'));
                      if (images.length) {
                        event.preventDefault();
                        insertImageFiles(images);
                        return;
                      }
                      // No image file: a single pasted image-extension URL is
                      // fetched and re-hosted. Any other text pastes normally.
                      const imageUrl = imageUrlFromText(
                        event.clipboardData.getData('text/plain'),
                      );
                      if (!imageUrl) return;
                      event.preventDefault();
                      void ingestImageUrl(imageUrl);
                    }}
                    onDragOver={(event) => {
                      // Without this a dropped file never reaches onDrop.
                      if (event.dataTransfer.types.includes('Files'))
                        event.preventDefault();
                    }}
                    onDrop={(event) => {
                      const files = Array.from(event.dataTransfer.files);
                      if (!files.length) return;
                      // Otherwise the browser leaves the page to open it.
                      event.preventDefault();
                      const images = files.filter((file) =>
                        file.type.startsWith('image/'),
                      );
                      if (images.length) insertImageFiles(images);
                      else notifyError('Choose a PNG, JPEG, or WebP image.');
                    }}
                    rows={5}
                    placeholder="What does this program print?"
                  />
                  <small className="field-hint">
                    Markdown works here: lists, links, tables, `code` and
                    headings.
                  </small>
                  <FieldError
                    id="question-prompt-error"
                    message={issueFor('question-prompt')}
                  />
                </FormField>
                <div className="optional-parts">
                  <Button
                    size="compact"
                    className="border-dashed"
                    onClick={() => inlineFileRef.current?.click()}
                  >
                    <ImagePlus size={17} aria-hidden="true" /> Insert image
                  </Button>
                  <input
                    ref={inlineFileRef}
                    hidden
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    aria-label="Insert image into prompt"
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = '';
                      if (!file) return;
                      clearInlineUploadErrors();
                      uploadInlineImage(file, (image, key) =>
                        setPendingImages((current) => [
                          ...current,
                          { key, image, alt: altFromFile(file) },
                        ]),
                      );
                    }}
                  />
                  {Object.entries(uploadStates)
                    .filter(([slot]) => slot.startsWith('prompt-inline-'))
                    .map(([slot, upload]) =>
                      upload.status === 'uploading' ? (
                        <p key={slot} className="upload-status" role="status">
                          Uploading {upload.progress}%
                        </p>
                      ) : upload.status === 'error' ? (
                        <p
                          key={slot}
                          className="upload-status field-error"
                          role="alert"
                        >
                          {upload.message}
                        </p>
                      ) : null,
                    )}
                  {pendingImages.map((pending) => (
                    <div key={pending.key} className="uploaded-image-row">
                      <img
                        src={pending.image.url}
                        alt=""
                        referrerPolicy="no-referrer"
                      />
                      <FormField className="flex-1">
                        <span>Image description (required)</span>
                        <Input
                          value={pending.alt}
                          required
                          maxLength={250}
                          aria-invalid={!pending.alt.trim()}
                          placeholder="Describe the image for screen readers"
                          onChange={(event) => {
                            const alt = event.target.value;
                            setPendingImages((current) =>
                              current.map((item) =>
                                item.key === pending.key
                                  ? { ...item, alt }
                                  : item,
                              ),
                            );
                          }}
                          onKeyDown={(event) => {
                            if (event.key !== 'Enter') return;
                            event.preventDefault();
                            insertPendingImage(pending.key);
                          }}
                        />
                      </FormField>
                      <Button
                        size="compact"
                        disabled={!pending.alt.trim()}
                        onClick={() => insertPendingImage(pending.key)}
                      >
                        Insert
                      </Button>
                      <IconButton
                        label="Discard image"
                        onClick={() =>
                          setPendingImages((current) =>
                            current.filter((item) => item.key !== pending.key),
                          )
                        }
                      >
                        <X size={17} />
                      </IconButton>
                    </div>
                  ))}
                  <ImageUploadField
                    label={
                      questionImage
                        ? 'Replace question image'
                        : 'Add question image'
                    }
                    altTextId="question-image-alt"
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
                  {!showCode && (
                    <Button
                      size="compact"
                      className="border-dashed"
                      onClick={() => {
                        setCodeOpen(true);
                        window.setTimeout(() =>
                          document.getElementById('question-code')?.focus(),
                        );
                      }}
                    >
                      <Code2 size={17} aria-hidden="true" /> Add code
                    </Button>
                  )}
                </div>
                {showCode && (
                  <div className="code-block-editor">
                    <div className="code-block-heading">
                      <label htmlFor="question-code">Code example</label>
                      <Choice
                        aria-label="Code language"
                        className="w-36"
                        disabled={locked}
                        value={codeLanguage}
                        onChange={(next) => {
                          markDraftEdited();
                          setCodeLanguage(next);
                        }}
                        options={named(
                          'Python',
                          'JavaScript',
                          'Java',
                          'C++',
                          'SQL',
                        )}
                      />
                      <IconButton
                        label="Remove code example"
                        onClick={() => {
                          if (codeBlock) markDraftEdited();
                          setCodeBlock('');
                          setCodeOpen(false);
                        }}
                      >
                        <X size={17} />
                      </IconButton>
                    </div>
                    <Textarea
                      id="question-code"
                      className="code-editor-input"
                      value={codeBlock}
                      maxLength={20000}
                      onChange={(event) => {
                        setCodeOpen(true);
                        setCodeBlock(event.target.value);
                      }}
                      rows={6}
                      spellCheck={false}
                    />
                  </div>
                )}
                <div className="field-grid">
                  <FormField>
                    <span>Difficulty</span>
                    <Choice
                      id="question-difficulty"
                      disabled={locked}
                      value={difficulty}
                      onChange={(next) => {
                        markDraftEdited();
                        setDifficulty(next);
                      }}
                      options={named('Easy', 'Medium', 'Hard')}
                    />
                  </FormField>
                  <FormField>
                    <span>Time limit in seconds</span>
                    <Input
                      id="question-duration"
                      {...errorProps('question-duration')}
                      type="number"
                      min={1}
                      max={86400}
                      value={duration}
                      onChange={(event) =>
                        setDuration(Number(event.target.value) || 1)
                      }
                    />
                    <FieldError
                      id="question-duration-error"
                      message={issueFor('question-duration')}
                    />
                  </FormField>
                </div>
              </section>

              {type === 'mcq' && (
                <section
                  className="form-section"
                  aria-labelledby="answers-title"
                >
                  <div className="form-section-head">
                    <h2 id="answers-title">Answers</h2>
                    <div
                      className="view-switch"
                      role="group"
                      aria-label="How many answers are correct"
                    >
                      {(['single', 'multiple'] as const).map((mode) => (
                        <Toggle
                          key={mode}

                          pressed={answerMode === mode}
                          disabled={!allowedMcqModes[round].includes(mode)}
                          onPressedChange={() => {
                            if (mode === answerMode) return;
                            markDraftEdited();
                            setAnswerMode(mode);
                            if (mode === 'single')
                              setCorrectOptions((current) =>
                                current.slice(0, 1),
                              );
                          }}
                        >
                          {mode === 'single'
                            ? 'One correct'
                            : 'Several correct'}
                        </Toggle>
                      ))}
                    </div>
                  </div>
                  {allowedMcqModes[round].length === 1 && (
                    <p className="field-hint">
                      {allowedMcqModes[round].includes('single')
                        ? 'This round allows one correct answer.'
                        : 'This round allows several correct answers.'}
                    </p>
                  )}
                  {options.map((option, index) => {
                    const letter = String.fromCharCode(65 + index);
                    const correct = correctOptions.includes(option.id);
                    return (
                      <div
                        className={`choice-editor${correct ? ' is-correct' : ''}`}
                        key={option.id}
                      >
                        <span className="choice-letter" aria-hidden="true">
                          {letter}
                        </span>
                        <Input
                          id={`choice-${index}`}
                          aria-invalid={
                            (Boolean(issueFor(`choice-`)) &&
                              !option.text.trim() &&
                              !option.image) ||
                            undefined
                          }
                          aria-label={`Choice ${letter}`}
                          value={option.text}
                          maxLength={2000}
                          onChange={(event) =>
                            updateOption(option.id, event.target.value)
                          }
                          placeholder={`Choice ${letter}`}
                        />
                        <ImageUploadField
                          iconOnly
                          label={`${option.image ? 'Replace' : 'Add'} image ${option.image ? 'for' : 'to'} choice ${letter}`}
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
                        <Toggle
                          id={`choice-correct-${index}`}
                          variant="outline"
                          className="col-start-4 row-start-1 h-10.5 bg-card data-[state=on]:border-success data-[state=on]:bg-success-soft data-[state=on]:text-success data-[state=on]:shadow-none max-sm:px-2.5 [&_svg]:opacity-35 data-[state=on]:[&_svg]:opacity-100"
                          aria-label={`Choice ${letter} is correct`}
                          disabled={locked}
                          pressed={correct}
                          onPressedChange={() => {
                            // With one correct answer, choosing it again keeps it.
                            if (answerMode === 'single' && correct) return;
                            markDraftEdited();
                            setCorrectOptions((current) =>
                              answerMode === 'single'
                                ? [option.id]
                                : current.includes(option.id)
                                  ? current.filter((id) => id !== option.id)
                                  : [...current, option.id],
                            );
                          }}
                        >
                          <Check strokeWidth={3} aria-hidden="true" />
                          Correct
                        </Toggle>
                      </div>
                    );
                  })}
                  {showFieldErrors &&
                    draftIssues
                      .filter((issue) => issue.target.startsWith('choice-'))
                      .map((issue) => (
                        <FieldError
                          key={issue.target}
                          id={`${issue.target}-error`}
                          message={issue.message}
                        />
                      ))}
                </section>
              )}

              {type === 'coding' && (
                <section
                  className="form-section"
                  aria-labelledby="coding-title"
                >
                  <h2 id="coding-title">Task details</h2>
                  <div className="field-grid">
                    <FormField>
                      <span>Answer language</span>
                      <Choice
                        disabled={locked}
                        value={language}
                        onChange={(next) => {
                          markDraftEdited();
                          setLanguage(next);
                        }}
                        options={named('Python', 'JavaScript', 'Java', 'C++')}
                      />
                    </FormField>
                    <FormField>
                      <span>Constraints</span>
                      <Input
                        value={constraints}
                        onChange={(event) => setConstraints(event.target.value)}
                        placeholder="1 ≤ n ≤ 10⁵"
                      />
                    </FormField>
                    <FormField>
                      <span>Example input</span>
                      <Textarea
                        rows={2}
                        value={sampleInput}
                        onChange={(event) => setSampleInput(event.target.value)}
                      />
                    </FormField>
                    <FormField>
                      <span>Example output</span>
                      <Textarea
                        rows={2}
                        value={sampleOutput}
                        onChange={(event) =>
                          setSampleOutput(event.target.value)
                        }
                      />
                    </FormField>
                  </div>
                </section>
              )}

              <section className="form-section" aria-labelledby="notes-title">
                <div className="form-section-head">
                  <h2 id="notes-title">Reviewer notes</h2>
                  <span className="field-hint">
                    <ShieldCheck size={15} aria-hidden="true" /> Hidden from
                    candidates
                  </span>
                </div>
                {type === 'mcq' ? (
                  <FormField>
                    <span>Why is the answer correct?</span>
                    <Textarea
                      value={explanation}
                      onChange={(event) => setExplanation(event.target.value)}
                      rows={3}
                    />
                  </FormField>
                ) : (
                  <FormField>
                    <span>What should a good answer include?</span>
                    <Textarea
                      id="question-rubric"
                      {...errorProps('question-rubric')}
                      value={rubric}
                      onChange={(event) => setRubric(event.target.value)}
                      rows={4}
                    />
                    <FieldError
                      id="question-rubric-error"
                      message={issueFor('question-rubric')}
                    />
                  </FormField>
                )}
                {type === 'coding' && (
                  <FormField>
                    <span>Reference solution</span>
                    <Textarea
                      className="code-editor-input"
                      value={referenceSolution}
                      onChange={(event) =>
                        setReferenceSolution(event.target.value)
                      }
                      rows={5}
                      spellCheck={false}
                    />
                  </FormField>
                )}
                <div className="field-grid">
                  <FormField>
                    <span>Tags</span>
                    <Input
                      id="question-tags"
                      {...errorProps('question-tags')}
                      value={tags}
                      onChange={(event) => setTags(event.target.value)}
                      placeholder="scope, async"
                    />
                    <FieldError
                      id="question-tags-error"
                      message={issueFor('question-tags')}
                    />
                  </FormField>
                  <FormField>
                    <span>Source</span>
                    <Input
                      value={source}
                      onChange={(event) => setSource(event.target.value)}
                      placeholder="A link, or “original”"
                    />
                  </FormField>
                </div>
              </section>
            </fieldset>

            {importantRevisions.length > 0 && questionHistory && (
              <Collapsible className="question-flow">
                <DisclosureTrigger>History</DisclosureTrigger>
                <CollapsibleContent>
                  {importantRevisions.map((revision) => {
                    const events = [
                      ...(revision.edit_source === 'ADMIN_CORRECTION'
                        ? [
                            {
                              id: revision.id,
                              created_at: revision.created_at,
                              label: 'Correction by an administrator',
                              feedback: null,
                            },
                          ]
                        : []),
                      ...questionHistory.submissions
                        .filter((item) => item.revision_id === revision.id)
                        .map((item) => ({
                          id: item.id,
                          created_at: item.created_at,
                          label:
                            item.action === 'ADMIN_LATE_SUBMISSION_EXCEPTION'
                              ? 'Late submission allowed, sent for review'
                              : 'Submitted for review',
                          feedback: null,
                        })),
                      ...questionHistory.actions
                        .filter((action) => action.revision_id === revision.id)
                        .map((action) => ({
                          id: action.id,
                          created_at: action.created_at,
                          label: `${action.decision === 'REQUEST_CHANGES' ? 'Changes requested' : action.decision === 'REJECT' ? 'Rejected' : 'Approved'} by ${action.stage === 'LEAD' ? 'lead' : 'admin'}`,
                          feedback: action.feedback,
                        })),
                    ].sort(
                      (left, right) =>
                        Date.parse(left.created_at) -
                        Date.parse(right.created_at),
                    );
                    return (
                      <div key={revision.id}>
                        <h3>Revision {revision.revision_number}</h3>
                        <ol>
                          {events.map((event) => (
                            <li className="history-entry" key={event.id}>
                              <strong>{event.label}</strong>
                              {event.feedback && <p>{event.feedback}</p>}
                              <small>
                                {new Date(event.created_at).toLocaleString()}
                              </small>
                            </li>
                          ))}
                        </ol>
                      </div>
                    );
                  })}
                </CollapsibleContent>
              </Collapsible>
            )}
          </section>

          <section
            className={`preview-pane${mobileTab === 'edit' ? ' mobile-hidden' : ''}`}
            aria-labelledby="preview-title"
          >
            <div className="preview-head">
              <h2 id="preview-title">Candidate view</h2>
              <IconButton
                label={previewExpanded ? 'Show the editor' : 'Expand preview'}
                className="max-md:hidden"
                aria-pressed={previewExpanded}
                onClick={() => setPreviewExpanded((value) => !value)}
              >
                {previewExpanded ? (
                  <Minimize2 size={17} />
                ) : (
                  <Maximize2 size={17} />
                )}
              </IconButton>
            </div>
            <CandidatePreview
              question={candidateQuestion}
              emptyOptionIds={options
                .filter((option) => !option.text.trim() && !option.image)
                .map((option) => option.id)}
            />
          </section>
        </div>

        <section className="action-bar" aria-label="Draft actions">
          <div className="action-bar-main">
            {questionReadOnly ? (
              <span className="field-hint">
                Need another one in the same place?
              </span>
            ) : (
              <>
                <span
                  className={`saved-state ${saveState === 'error' ? 'error' : isDirty ? 'unsaved' : questionId ? 'saved' : ''}`}
                  role="status"
                >
                  {saveLabel}
                </span>
                {draftIssues.length > 0 && (
                  <UiButton
                    variant="link"
                    type="button"
                    className="h-auto px-0 py-1 font-normal underline"
                    aria-expanded={issuesOpen}
                    aria-controls="draft-issues"
                    onClick={() => setIssuesOpen((value) => !value)}
                  >
                    {draftIssues.length}{' '}
                    {draftIssues.length === 1 ? 'thing' : 'things'} left to fill
                    in
                  </UiButton>
                )}
              </>
            )}
          </div>
          <div className="action-bar-buttons">
            {questionReadOnly ? (
              <ButtonLink
                variant="primary"
                href={newQuestionHref({ round, domain: domainSlug, subdomain })}
              >
                Write another like this
              </ButtonLink>
            ) : editingApproved ? (
              <Button
                variant="primary"
                busy={saveState === 'saving'}
                disabled={
                  actionsDisabled || (!isDirty && questionStatus === 'APPROVED')
                }
                onClick={() => void confirmSaveApproved()}
              >
                Save changes
              </Button>
            ) : (
              <>
                <Button
                  variant="secondary"
                  disabled={actionsDisabled}
                  onClick={() => void saveDraft()}
                >
                  Save draft
                </Button>
                <Button
                  variant="primary"
                  busy={saveState === 'submitting'}
                  disabled={actionsDisabled}
                  onClick={() => void confirmSubmitForReview()}
                >
                  Submit for review
                </Button>
              </>
            )}
          </div>
          {!questionReadOnly && issuesOpen && draftIssues.length > 0 && (
            <div className="draft-issues" id="draft-issues">
              <p>
                {editingApproved
                  ? 'Fill these in to save your changes.'
                  : keptOnDevice
                    ? 'Your work is kept on this device. It saves to your account once these are filled in.'
                    : 'This browser can’t keep unfinished work. It saves to your account once these are filled in.'}
              </p>
              <ul>
                {draftIssues.map((issue) => (
                  <li key={issue.message}>
                    <UiButton
                      variant="link"
                      type="button"
                      className="h-auto px-0 py-1 text-left font-normal whitespace-normal underline"
                      onClick={() => focusField(issue.target)}
                    >
                      {issue.message}
                    </UiButton>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </PortalLayout>
  );
}
