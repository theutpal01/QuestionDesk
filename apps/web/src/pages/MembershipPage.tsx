import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { BriefcaseBusiness, Check, Code2, Palette } from 'lucide-react';
import {
  PortalLayout,
  PortalLoading,
  usePortalSession,
} from '../components/PortalLayout';
import { Button } from '../components/Button';
import { userFacingErrorMessage } from '../components/ToastNotifications';

type Domain = { id: string; slug: string; name: string; category: string };
type Subdomain = {
  id: string;
  name: string;
  domain_id: string;
  domain_name: string;
};

function domainIcon(category: string) {
  if (category === 'DESIGN') return <Palette size={21} strokeWidth={1.8} />;
  if (category === 'MANAGEMENT')
    return <BriefcaseBusiness size={21} strokeWidth={1.8} />;
  return <Code2 size={21} strokeWidth={1.8} />;
}

export function MembershipPage() {
  const { session, loading, message } = usePortalSession();
  const [domains, setDomains] = useState<Domain[]>([]);
  const [subdomains, setSubdomains] = useState<Subdomain[]>([]);
  const [domainId, setDomainId] = useState('');
  const [subdomainId, setSubdomainId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadingOptions, setLoadingOptions] = useState(true);

  useEffect(() => {
    if (!session) return;
    const scoped = session.roles.some(
      (role) => role.role === 'MEMBER' && role.scope !== 'NONE',
    );
    const privileged = session.roles.some((role) => role.role !== 'MEMBER');
    if (scoped || privileged) {
      window.location.replace('/dashboard');
      return;
    }
    void (async () => {
      try {
        const [domainResponse, subdomainResponse] = await Promise.all([
          fetch('/api/v1/questions/domains', { credentials: 'include' }),
          fetch('/api/v1/questions/taxonomy', { credentials: 'include' }),
        ]);
        if (!domainResponse.ok || !subdomainResponse.ok)
          throw new Error('The domain list could not be loaded. Try again.');
        const [domainResult, subdomainResult] = await Promise.all([
          domainResponse.json() as Promise<{ data: Domain[] }>,
          subdomainResponse.json() as Promise<{ data: Subdomain[] }>,
        ]);
        setDomains(domainResult.data);
        setSubdomains(subdomainResult.data);
        setDomainId('');
      } catch (caught) {
        setError(
          userFacingErrorMessage(
            caught instanceof Error ? caught.message : '',
            'The domain list could not be loaded. Refresh the page or try again later.',
          ),
        );
      } finally {
        setLoadingOptions(false);
      }
    })();
  }, [session]);

  const selectedDomain = domains.find((domain) => domain.id === domainId);
  const availableSubdomains = useMemo(
    () => subdomains.filter((item) => item.domain_id === domainId),
    [domainId, subdomains],
  );

  async function saveMembership(event: FormEvent) {
    event.preventDefault();
    if (!session) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/v1/auth/me/membership', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': session.csrfToken,
        },
        body: JSON.stringify({ domainId, subdomainId: subdomainId || null }),
      });
      const payload = (await response.json()) as {
        error?: { message?: string };
      };
      if (!response.ok)
        throw new Error(
          payload.error?.message ?? 'Your membership could not be saved.',
        );
      window.location.assign('/dashboard');
    } catch (caught) {
      setError(
        userFacingErrorMessage(
          caught instanceof Error ? caught.message : '',
          'Your membership could not be saved. Try again.',
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  if (loading || (session && loadingOptions))
    return <PortalLoading loading message="" />;
  if (!session) return <PortalLoading loading={false} message={message} />;

  return (
    <PortalLayout session={session} active="dashboard" title="Choose your area">
      <div className="content-wrap membership-page">
        <h1>Which area do you work in?</h1>
        <p className="page-subtitle">
          This decides which questions you can write. An administrator can
          change it later.
        </p>
        {error && (
          <p className="portal-notice error" role="alert">
            {error}
          </p>
        )}
        {domains.length === 0 ? (
          <div className="empty-state">
            <strong>No areas to choose from yet</strong>
            <p>Ask an administrator to add domains, then refresh this page.</p>
          </div>
        ) : (
          <form onSubmit={(event) => void saveMembership(event)}>
            <fieldset className="domain-options">
              <legend className="sr-only">Domain</legend>
              {domains.map((domain) => (
                <label className="domain-option" key={domain.id}>
                  <input
                    className="sr-only"
                    type="radio"
                    name="domain"
                    required
                    checked={domain.id === domainId}
                    onChange={() => {
                      setDomainId(domain.id);
                      setSubdomainId('');
                    }}
                  />
                  {domainIcon(domain.category)}
                  <strong>{domain.name}</strong>
                  <Check size={18} strokeWidth={3} aria-hidden="true" />
                </label>
              ))}
            </fieldset>
            {selectedDomain && availableSubdomains.length > 0 && (
              <label className="field">
                <span>
                  Subdomain <small>Optional</small>
                </span>
                <select
                  value={subdomainId}
                  onChange={(event) => setSubdomainId(event.target.value)}
                >
                  <option value="">All of {selectedDomain.name}</option>
                  {availableSubdomains.map((subdomain) => (
                    <option key={subdomain.id} value={subdomain.id}>
                      {subdomain.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Button
              variant="primary"
              type="submit"
              busy={busy}
              disabled={!domainId}
            >
              Save and continue
            </Button>
          </form>
        )}
      </div>
    </PortalLayout>
  );
}
