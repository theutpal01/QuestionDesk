import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BriefcaseBusiness,
  Check,
  Code2,
  Layers3,
  Palette,
  Sparkles,
} from 'lucide-react';
import { PortalLayout, usePortalSession } from '../components/PortalLayout';
import { userFacingErrorMessage } from '../components/ToastNotifications';

type Domain = { id: string; slug: string; name: string; category: string };
type Subdomain = { id: string; name: string; domain_id: string; domain_name: string };

function domainIcon(category: string) {
  if (category === 'DESIGN') return <Palette size={21} strokeWidth={1.8} />;
  if (category === 'MANAGEMENT')
    return <BriefcaseBusiness size={21} strokeWidth={1.8} />;
  return <Code2 size={21} strokeWidth={1.8} />;
}

export function MembershipPage() {
  const { session, loading } = usePortalSession();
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
      const payload = (await response.json()) as { error?: { message?: string } };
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
    return <main className="portal-loading">Loading your membership setup…</main>;

  if (!session)
    return (
      <main className="portal-loading">
        <p>Sign in to set your domain and subdomain.</p>
        <a className="submit-button" href="/api/v1/auth/google/start">Sign in with Google</a>
      </main>
    );

  return (
    <PortalLayout session={session} active="dashboard" title="Your membership">
      <div className="membership-page">
        <section className="membership-onboarding" aria-labelledby="membership-title">
          <aside className="membership-story" aria-label="Membership setup introduction">
            <div className="membership-story-top">
              <span className="membership-story-icon"><Layers3 size={19} /></span>
              <span>COMMUNITY PROFILE <b>·</b> 01</span>
            </div>
            <div className="membership-orbit" aria-hidden="true">
              <span className="orbit orbit-one" />
              <span className="orbit orbit-two" />
              <span className="orbit orbit-three" />
              <span className="orbit-center"><Sparkles size={26} /></span>
              <span className="orbit-node orbit-node-one"><Code2 size={16} /></span>
              <span className="orbit-node orbit-node-two"><Palette size={16} /></span>
            </div>
            <div className="membership-story-copy">
              <p className="membership-overline">Your work, your community</p>
              <h2>Good work<br />starts with<br /><em>belonging.</em></h2>
              <p>Tell us where you work so the portal can put the right questions and people in reach.</p>
            </div>
            <div className="membership-story-foot">
              <span>DOMAIN</span><i /><span>SUBDOMAIN</span><i /><span>YOU</span>
            </div>
          </aside>

          <div className="membership-form-panel">
            <div className="membership-step-row">
              <span><b>01</b> <span>YOUR AREA</span></span>
              <span>ONE QUICK STEP</span>
            </div>
            <div className="membership-heading">
              <p className="membership-overline">Welcome, {session.user.displayName.split(' ')[0]}</p>
              <h1 id="membership-title">Where do you<br className="membership-title-break" /> do your best work?</h1>
              <p>Choose a domain to make this space yours. Add a subdomain if you have one.</p>
            </div>

            {error && <p className="membership-error" role="alert">{error}</p>}
            {domains.length === 0 ? (
              <div className="membership-empty">
                <p>No domains are available yet.</p>
                <span>Please contact an administrator to finish setting up your account.</span>
              </div>
            ) : (
              <form onSubmit={(event) => void saveMembership(event)}>
                <fieldset className="membership-domain-fieldset">
                  <legend><span>Choose your domain</span><small>Required</small></legend>
                  <div className="membership-domain-grid">
                    {domains.map((domain) => {
                      const selected = domain.id === domainId;
                      return (
                        <button
                          className={`membership-domain-option${selected ? ' is-selected' : ''}`}
                          key={domain.id}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => {
                            setDomainId(domain.id);
                            setSubdomainId('');
                          }}
                        >
                          <span className="membership-domain-icon">{domainIcon(domain.category)}</span>
                          <span className="membership-domain-name">{domain.name}</span>
                          <span className="membership-domain-category">{domain.category.toLowerCase()}</span>
                          <span className="membership-domain-check" aria-hidden="true">
                            {selected && <Check size={14} strokeWidth={3} />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                {selectedDomain && (
                  <div className="membership-subdomain-wrap">
                    <label className="membership-subdomain-label" htmlFor="membership-subdomain">
                      <span><b>Have a specialty?</b><small>Choose a subdomain if it fits your work.</small></span>
                      <span className="membership-optional">OPTIONAL</span>
                    </label>
                    <div className="membership-select-wrap">
                      <select
                        id="membership-subdomain"
                        value={subdomainId}
                        onChange={(event) => setSubdomainId(event.target.value)}
                        disabled={availableSubdomains.length === 0}
                      >
                        <option value="">I work across {selectedDomain.name}</option>
                        {availableSubdomains.map((subdomain) => (
                          <option key={subdomain.id} value={subdomain.id}>{subdomain.name}</option>
                        ))}
                      </select>
                      <ArrowRight size={17} aria-hidden="true" />
                    </div>
                  </div>
                )}

                <div className="membership-form-footer">
                  <p><span className="membership-footer-check"><Check size={13} /></span> You can ask an administrator to change this later.</p>
                  <button className="membership-continue" type="submit" disabled={busy || !domainId}>
                    <span>{busy ? 'Saving your profile…' : 'Save and continue'}</span>
                    {!busy && <ArrowRight size={17} />}
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>
      </div>
    </PortalLayout>
  );
}
