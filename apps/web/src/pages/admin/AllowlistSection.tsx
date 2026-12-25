import { useState } from 'react';
import { Plus, UserPlus } from 'lucide-react';
import { FormSheet, SectionHeader } from '@/components/AdminParts';
import { Button } from '@/components/Button';
import { DataTable } from '@/components/DataTable';
import { EmptyState } from '@/components/Feedback';
import { CheckField, FormField } from '@/components/FormField';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { AllowlistData, AllowEntry } from './admin-data';
import {
  SectionPending,
  useAdmin,
  useBulkAccess,
  useSectionData,
} from './admin-tools';

export function AllowlistSection() {
  const { session, request, run, busy } = useAdmin();
  const { data, failed, reload } = useSectionData('allowlist', () =>
    request<AllowlistData>('/allowlist'),
  );
  const [adding, setAdding] = useState(false);
  const [newEmails, setNewEmails] = useState('');

  const change = (entry: AllowEntry, enabled: boolean) =>
    request(`/allowlist/${encodeURIComponent(entry.email)}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    });
  const bulk = useBulkAccess<AllowEntry>({
    change,
    message: (enabled) =>
      enabled
        ? 'They will be able to sign in with Google.'
        : 'They will not be able to sign in, unless anyone at their email domain can.',
    reload,
  });

  async function addAccounts() {
    const emails = newEmails
      .split(/[\s,;]+/)
      .map((email) => email.trim())
      .filter(Boolean);
    if (!emails.length) return false;
    return run(async () => {
      let message = 'Account added to the sign-in allowlist.';
      if (emails.length === 1)
        await request('/allowlist', {
          method: 'POST',
          body: JSON.stringify({ email: emails[0] }),
        });
      else {
        const { count } = await request<{ count: number }>('/allowlist/bulk', {
          method: 'POST',
          body: JSON.stringify({ emails }),
        });
        message = `Approved ${count} account${count === 1 ? '' : 's'} for sign-in.`;
      }
      await reload();
      return message;
    }, 'Could not approve the accounts.');
  }

  if (!data)
    return (
      <SectionPending
        name="Sign-in allowlist"
        failed={failed}
        onRetry={reload}
      />
    );
  const { entries, allowedDomains } = data;
  return (
    <section className="admin-section">
      <SectionHeader
        title="Sign-in allowlist"
        action={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus /> Add accounts
          </Button>
        }
      >
        {allowedDomains.length ? (
          <>
            Anyone at{' '}
            <strong className="text-foreground">
              {allowedDomains.map((domain) => `@${domain}`).join(', ')}
            </strong>{' '}
            can sign in, and so can the enabled accounts below. To block someone
            at an allowed domain, disable them under People &amp; roles.
          </>
        ) : (
          'Only the enabled accounts below can sign in with Google.'
        )}
      </SectionHeader>
      {bulk.report}
      <DataTable
        label="Sign-in allowlist"
        rows={entries}
        rowKey={(entry) => entry.email}
        rowName={(entry) => entry.email}
        search={{ label: 'Find an email', text: (entry) => entry.email }}
        counted={{ one: 'account', many: 'accounts' }}
        empty={
          <EmptyState icon={<UserPlus />} title="No accounts yet">
            Add the people who should be able to sign in.
          </EmptyState>
        }
        columns={[
          {
            id: 'email',
            label: 'Email',
            className: 'wrap-anywhere',
            cell: (entry) => entry.email,
            sort: (entry) => entry.email,
          },
          {
            id: 'enabled',
            label: 'Can sign in',
            cell: (entry) => (
              <CheckField className="text-sm md:min-h-0">
                <Switch
                  aria-label={`${entry.email} can sign in`}
                  checked={entry.enabled}
                  disabled={busy || entry.email === session.user.email}
                  onCheckedChange={(enabled) =>
                    void run(async () => {
                      await change(entry, enabled);
                      await reload();
                      return `${entry.email} ${enabled ? 'enabled' : 'disabled'}.`;
                    }, 'Could not update the allowlist.')
                  }
                />
                {entry.enabled ? 'Yes' : 'No'}
              </CheckField>
            ),
            sort: (entry) => (entry.enabled ? 0 : 1),
          },
          {
            id: 'approver',
            label: 'Approved by',
            cell: (entry) => entry.approved_by_name ?? 'Set up with the portal',
            sort: (entry) => entry.approved_by_name,
          },
          {
            id: 'added',
            label: 'Added',
            cell: (entry) =>
              new Date(entry.created_at).toLocaleDateString(undefined, {
                dateStyle: 'medium',
              }),
            sort: (entry) => Date.parse(entry.created_at),
          },
        ]}
        bulk={{
          canSelect: (entry) => entry.email !== session.user.email,
          actions: (rows, clear) => (
            <>
              <Button
                size="compact"
                busy={busy}
                onClick={() =>
                  void bulk.apply(rows, true).then((ok) => ok && clear())
                }
              >
                Enable
              </Button>
              <Button
                variant="danger"
                size="compact"
                busy={busy}
                onClick={() =>
                  void bulk.apply(rows, false).then((ok) => ok && clear())
                }
              >
                Disable
              </Button>
            </>
          ),
        }}
      />
      {adding && (
        <FormSheet
          title="Add accounts"
          description="They can sign in with Google straight away."
          submitLabel="Add accounts"
          busy={busy}
          submitDisabled={!newEmails.trim()}
          onSubmit={addAccounts}
          onClose={() => {
            setNewEmails('');
            setAdding(false);
          }}
        >
          <FormField>
            <span>Email addresses</span>
            <Textarea
              rows={8}
              value={newEmails}
              onChange={(event) => setNewEmails(event.target.value)}
              placeholder={'person1@example.org\nperson2@example.org'}
            />
            <small className="field-hint">
              One, or up to 500 separated by lines, commas or semicolons.
            </small>
          </FormField>
        </FormSheet>
      )}
    </section>
  );
}
