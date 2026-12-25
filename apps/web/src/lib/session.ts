export type PortalSession = {
  user: { id: string; email: string; displayName: string };
  roles: Array<{
    role: 'MEMBER' | 'DOMAIN_LEAD' | 'ADMIN' | 'COMMUNITY_LEAD';
    scope: string;
    domainId: string | null;
    subdomainId: string | null;
  }>;
  csrfToken: string;
};
type SessionResult = { session: PortalSession | null; message: string };

let cached: PortalSession | null = null;

/** The last confirmed session, so moving between pages does not show a loader. */
export const cachedSession = () => cached;

/**
 * Checks the session with the server. A connection problem keeps the known
 * session; only the server can end it.
 */
export async function loadSession(): Promise<SessionResult> {
  try {
    const response = await fetch('/api/v1/auth/me', { credentials: 'include' });
    if (response.ok) {
      const { data } = (await response.json()) as { data: PortalSession };
      // Keep the same object when nothing changed so pages do not reload data.
      if (JSON.stringify(data) !== JSON.stringify(cached)) cached = data;
      return { session: cached, message: '' };
    }
    if (response.status === 401) {
      cached = null;
      return { session: null, message: '' };
    }
    if (response.status === 403) {
      cached = null;
      return {
        session: null,
        message:
          'This account does not have access to QuestionDesk. Ask an administrator if you think it should.',
      };
    }
    return {
      session: cached,
      message:
        response.status === 503
          ? 'The portal needs its database and Google sign-in settings before it can open.'
          : 'Your sign-in could not be checked right now. Refresh the page to try again.',
    };
  } catch {
    return {
      session: cached,
      message:
        'The sign-in service could not be reached. Check your connection, then refresh the page.',
    };
  }
}
