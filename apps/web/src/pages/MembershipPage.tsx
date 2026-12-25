import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from 'react';
import { BriefcaseBusiness, Code2, Palette } from 'lucide-react';
import {
  PortalLayout,
  PortalLoading,
  usePortalSession,
} from '../components/PortalLayout';
import { Button } from '../components/Button';
import { userFacingErrorMessage } from '../components/ToastNotifications';
import { EmptyState } from '../components/Feedback';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Choice } from '../components/Choice';
import { FormField } from '../components/FormField';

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
  const [loadError, setLoadError] = useState('');
  const [loadingOptions, setLoadingOptions] = useState(true);

  const loadOptions = useCallback(async () => {
    setLoadingOptions(true);
    setLoadError('');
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
      setLoadError(
        userFacingErrorMessage(
          caught instanceof Error ? caught.message : '',
          'The domain list could not be loaded. Check your connection, then try again.',
        ),
      );
    } finally {
      setLoadingOptions(false);
    }
  }, []);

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
    void loadOptions();
  }, [session, loadOptions]);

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
          <Alert variant="destructive" className="mb-4" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {loadError ? (
          <EmptyState
            role="alert"
            title="Areas could not be loaded"
            action={
              <Button onClick={() => void loadOptions()}>Try again</Button>
            }
          >
            {loadError}
          </EmptyState>
        ) : domains.length === 0 ? (
          <EmptyState title="No areas to choose from yet">
            Ask an administrator to add domains, then refresh this page.
          </EmptyState>
        ) : (
          <form onSubmit={(event) => void saveMembership(event)}>
            <RadioGroup
              className="domain-options"
              aria-label="Domain"
              name="domain"
              required
              value={domainId}
              onValueChange={(next) => {
                setDomainId(next);
                setSubdomainId('');
              }}
            >
              {domains.map((domain) => (
                <Label className="domain-option" key={domain.id}>
                  {domainIcon(domain.category)}
                  <strong>{domain.name}</strong>
                  <RadioGroupItem value={domain.id} className="ml-auto" />
                </Label>
              ))}
            </RadioGroup>
            {selectedDomain && availableSubdomains.length > 0 && (
              <FormField className="w-85 max-w-full">
                <span>
                  Subdomain <small>Optional</small>
                </span>
                <Choice
                  value={subdomainId}
                  onChange={setSubdomainId}
                  options={[
                    { value: '', label: `All of ${selectedDomain.name}` },
                    ...availableSubdomains.map((item) => ({
                      value: item.id,
                      label: item.name,
                    })),
                  ]}
                />
              </FormField>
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
