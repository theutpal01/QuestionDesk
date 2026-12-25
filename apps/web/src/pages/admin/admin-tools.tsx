import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/Button';
import { confirmAction } from '@/components/ConfirmDialog';
import { EmptyState, ListSkeleton } from '@/components/Feedback';
import { notifyError, notifySuccess } from '@/components/ToastNotifications';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { AdminTab } from '@/lib/admin-sections';
import { runEach } from '@/lib/run-each';
import type { PortalSession } from '@/lib/session';

export type FieldProblem = { path: string; message: string };
export class AdminRequestError extends Error {
  constructor(
    message: string,
    readonly fields?: FieldProblem[],
  ) {
    super(message);
  }
}

type AdminTools = {
  session: PortalSession;
  /** The `data` of a reply. Paths are under `/admin` unless they start `/api`. */
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
  /** The whole reply, for the few that carry more than `data`. */
  requestAll: <T>(path: string, init?: RequestInit) => Promise<T>;
  /** True while a change is being saved, anywhere in the console. */
  busy: boolean;
  /**
   * Makes a change. A returned text is shown as the success message, and a
   * failure is shown to the person. Resolves to whether it worked.
   */
  run: (
    change: () => Promise<string | void>,
    fallback: string,
  ) => Promise<boolean>;
  openTab: (tab: AdminTab) => void;
  /** What each section last loaded, so going back to one is immediate. */
  loaded: Map<string, unknown>;
  setUpdating: (updating: boolean) => void;
};

const AdminContext = createContext<AdminTools | null>(null);

export function useAdmin() {
  const tools = useContext(AdminContext);
  if (!tools) throw new Error('useAdmin needs AdminProvider.');
  return tools;
}

export function AdminProvider({
  session,
  openTab,
  setUpdating,
  children,
}: Pick<AdminTools, 'session' | 'openTab' | 'setUpdating'> & {
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [loaded] = useState(() => new Map<string, unknown>());
  const requestAll = useCallback(
    async <T,>(path: string, init?: RequestInit): Promise<T> => {
      const response = await fetch(
        path.startsWith('/api/') ? path : `/api/v1/admin${path}`,
        {
          credentials: 'include',
          ...init,
          headers: {
            ...(init?.body ? { 'content-type': 'application/json' } : {}),
            ...(init?.method && init.method !== 'GET'
              ? { 'x-csrf-token': session.csrfToken }
              : {}),
          },
        },
      );
      const payload = (await response.json()) as T & {
        error?: { message?: string; fields?: FieldProblem[] };
      };
      if (!response.ok)
        throw new AdminRequestError(
          payload.error?.message ??
            'The administrator request could not be completed.',
          payload.error?.fields,
        );
      return payload;
    },
    [session.csrfToken],
  );
  const request = useCallback(
    async <T,>(path: string, init?: RequestInit) =>
      (await requestAll<{ data: T }>(path, init)).data,
    [requestAll],
  );
  const run = useCallback<AdminTools['run']>(async (change, fallback) => {
    setBusy(true);
    try {
      const message = await change();
      if (message) notifySuccess(message);
      return true;
    } catch (caught) {
      notifyError(
        caught instanceof Error && caught.message ? caught : fallback,
      );
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return (
    <AdminContext
      value={{
        session,
        request,
        requestAll,
        busy,
        run,
        openTab,
        loaded,
        setUpdating,
      }}
    >
      {children}
    </AdminContext>
  );
}

/** Loads what a section shows, starting from what it showed last time. */
export function useSectionData<T>(key: string, load: () => Promise<T>) {
  const { loaded, setUpdating } = useAdmin();
  const [data, setData] = useState<T | null>(
    () => (loaded.get(key) as T | undefined) ?? null,
  );
  const [failed, setFailed] = useState(false);
  const latestLoad = useRef(load);
  latestLoad.current = load;
  const requestId = useRef(0);

  const update = useCallback(
    (next: T) => {
      loaded.set(key, next);
      setData(next);
    },
    [key, loaded],
  );
  const reload = useCallback(async () => {
    const id = ++requestId.current;
    setUpdating(true);
    try {
      const next = await latestLoad.current();
      // A slower, older reply must not replace a newer one.
      if (id !== requestId.current) return;
      setFailed(false);
      update(next);
    } catch (caught) {
      if (id !== requestId.current) return;
      setFailed(true);
      notifyError(caught);
    } finally {
      if (id === requestId.current) setUpdating(false);
    }
  }, [setUpdating, update]);
  useEffect(() => {
    void reload();
    return () => {
      requestId.current += 1;
      setUpdating(false);
    };
  }, [reload, setUpdating]);

  return { data, failed, reload, update };
}

/** Stands in for a section until it has something to show. */
export function SectionPending({
  name,
  failed,
  onRetry,
}: {
  name: string;
  failed: boolean;
  onRetry: () => Promise<void>;
}) {
  return failed ? (
    <EmptyState
      title={`${name} could not be loaded`}
      action={<Button onClick={() => void onRetry()}>Try again</Button>}
    />
  ) : (
    <ListSkeleton label={`Loading ${name.toLowerCase()}`} rows={4} />
  );
}

/** Turns access on or off for several rows, and keeps a list of failures. */
export function useBulkAccess<Row extends { email: string; enabled: boolean }>({
  change,
  message,
  reload,
}: {
  change: (row: Row, enabled: boolean) => Promise<unknown>;
  message: (enabled: boolean) => string;
  reload: () => Promise<void>;
}) {
  const { run } = useAdmin();
  const [failures, setFailures] = useState<
    Array<{ email: string; message: string }>
  >([]);

  async function apply(rows: Row[], enabled: boolean) {
    const affected = rows.filter((row) => row.enabled !== enabled);
    if (!affected.length) {
      notifySuccess(
        `The selected accounts are already ${enabled ? 'enabled' : 'disabled'}.`,
      );
      return false;
    }
    const count = `${affected.length} account${affected.length === 1 ? '' : 's'}`;
    const verb = enabled ? 'Enable' : 'Disable';
    if (
      !(await confirmAction({
        title: `${verb} ${count}?`,
        message: message(enabled),
        confirmLabel: `${verb} ${count}`,
        danger: !enabled,
      }))
    )
      return false;
    setFailures([]);
    return run(async () => {
      const result = await runEach(affected, (row) => change(row, enabled));
      setFailures(
        result.failed.map(({ item, message: reason }) => ({
          email: item.email,
          message: reason,
        })),
      );
      await reload();
      if (result.done)
        return `${result.done} account${result.done === 1 ? '' : 's'} ${enabled ? 'enabled' : 'disabled'}.`;
    }, 'The accounts could not be changed.');
  }

  const report = failures.length > 0 && (
    <Alert variant="destructive" role="alert">
      <TriangleAlert aria-hidden="true" />
      <AlertTitle>
        {failures.length} account{failures.length === 1 ? ' was' : 's were'} not
        changed
      </AlertTitle>
      <AlertDescription>
        <ul className="grid gap-1">
          {failures.map((item) => (
            <li key={item.email} className="wrap-anywhere">
              <strong>{item.email}:</strong> {item.message}
            </li>
          ))}
        </ul>
        <Button size="compact" className="mt-2" onClick={() => setFailures([])}>
          Dismiss
        </Button>
      </AlertDescription>
    </Alert>
  );
  return { apply, report };
}
