import { useCallback, useState, type ComponentType } from 'react';
import { Button } from '../components/Button';
import { FormField } from '../components/FormField';
import {
  NoAccess,
  PortalLayout,
  PortalLoading,
  usePortalSession,
} from '../components/PortalLayout';
import { ADMIN_SECTIONS, type AdminTab } from '../lib/admin-sections';
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import { AdminProvider } from './admin/admin-tools';
import { AllowlistSection } from './admin/AllowlistSection';
import { DomainsSection } from './admin/DomainsSection';
import { HistorySection } from './admin/HistorySection';
import { OverviewSection } from './admin/OverviewSection';
import { PeopleSection } from './admin/PeopleSection';
import { RecruitmentSection } from './admin/RecruitmentSection';
import { RoundsSection } from './admin/RoundsSection';
import { RulesSection } from './admin/RulesSection';
import { SheetsSection } from './admin/SheetsSection';

const tabs = ADMIN_SECTIONS.flatMap((group) => group.tabs);
const SECTIONS: Record<AdminTab, ComponentType> = {
  overview: OverviewSection,
  audit: HistorySection,
  people: PeopleSection,
  allowlist: AllowlistSection,
  rounds: RoundsSection,
  taxonomy: DomainsSection,
  policies: RulesSection,
  sheets: SheetsSection,
  recruitment: RecruitmentSection,
};

/** The console's frame. Each section loads and saves its own data. */
export function AdminPage() {
  const { session, loading, message } = usePortalSession();
  const [tab, setTab] = useState<AdminTab>(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    return tabs.find((item) => item.id === requested)?.id ?? 'overview';
  });
  const [updating, setUpdating] = useState(false);
  const openTab = useCallback((id: AdminTab) => {
    setTab(id);
    window.history.replaceState(null, '', `/admin?tab=${id}`);
  }, []);

  if (loading || !session)
    return <PortalLoading loading={loading} message={message} />;
  if (
    !session.roles.some(
      (role) => role.role === 'ADMIN' || role.role === 'COMMUNITY_LEAD',
    )
  )
    return (
      <NoAccess message="The admin console is for administrators and community leads." />
    );

  const Section = SECTIONS[tab];
  return (
    <PortalLayout session={session} active="admin" title="Admin console">
      <div className="content-wrap admin-page">
        <div className="page-heading">
          <h1>Admin console</h1>
          {updating && (
            <p className="admin-loading" role="status">
              <Spinner aria-hidden="true" /> Updating
            </p>
          )}
        </div>
        <FormField className="admin-picker mb-6 md:hidden">
          <span>Section</span>
          <NativeSelect
            value={tab}
            onChange={(event) => {
              const next = tabs.find((item) => item.id === event.target.value);
              if (next) openTab(next.id);
            }}
          >
            {ADMIN_SECTIONS.map((group) => (
              <NativeSelectOptGroup key={group.label} label={group.label}>
                {group.tabs.map((item) => (
                  <NativeSelectOption key={item.id} value={item.id}>
                    {item.label}
                  </NativeSelectOption>
                ))}
              </NativeSelectOptGroup>
            ))}
          </NativeSelect>
        </FormField>
        <nav className="admin-tabs" aria-label="Admin settings">
          {ADMIN_SECTIONS.map((group) => (
            <div key={group.label} role="group" aria-label={group.label}>
              <span className="admin-tab-group" aria-hidden="true">
                {group.label}
              </span>
              {group.tabs.map(({ id, label, icon: Icon }) => (
                <Button
                  key={id}
                  variant="quiet"
                  size="compact"
                  aria-current={tab === id ? 'page' : undefined}
                  className={
                    tab === id
                      ? 'justify-start bg-primary-soft text-primary-strong hover:bg-primary-soft hover:text-primary-strong'
                      : 'justify-start font-medium hover:text-foreground'
                  }
                  onClick={() => openTab(id)}
                >
                  <Icon aria-hidden="true" />
                  {label}
                </Button>
              ))}
            </div>
          ))}
        </nav>
        <AdminProvider
          session={session}
          openTab={openTab}
          setUpdating={setUpdating}
        >
          <Section key={tab} />
        </AdminProvider>
      </div>
    </PortalLayout>
  );
}
