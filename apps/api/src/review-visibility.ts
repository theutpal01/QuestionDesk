/**
 * SQL fragment that is true when the user in `userParam` currently holds a role
 * granting lead-review access to the question aliased `q`, with its round
 * aliased `rd`. Role/scope test only: callers keep their own author, editor and
 * status conditions. Arguments are SQL identifiers/placeholders, never input.
 */
export function leadRoleScopeMatch(
  userParam: string,
  { q = 'q', rd = 'rd' }: { q?: string; rd?: string } = {},
): string {
  return `EXISTS (SELECT 1 FROM role_assignments ra WHERE ra.user_id = ${userParam} AND (
    ra.role IN ('ADMIN','COMMUNITY_LEAD') OR (ra.role = 'DOMAIN_LEAD' AND (
      (${rd}.code = 'R0' AND ra.scope = 'R0_GENERAL' AND ra.domain_id = ${q}.domain_id) OR
      (${rd}.code = 'R1' AND ra.scope = 'R1_SUBDOMAIN' AND ra.subdomain_id = ${q}.subdomain_id)))))`;
}

/**
 * SQL fragment that is true when at least one domain lead who can sign in
 * (enabled, and allowlisted or on an allowed email domain), other than the
 * author and the current revision's editor, covers the question aliased `q`,
 * with its round aliased `rd`. Admins and community leads are deliberately not
 * counted, so scopes without a domain lead stay visible. `domainsParam` is the
 * placeholder bound to the allowed email domains.
 */
export function eligibleDomainLeadExists(
  domainsParam: string,
  { q = 'q', rd = 'rd' }: { q?: string; rd?: string } = {},
): string {
  return `EXISTS (SELECT 1 FROM role_assignments ra JOIN users u ON u.id = ra.user_id AND u.enabled
    WHERE (EXISTS (SELECT 1 FROM membership_allowlist al WHERE al.email = u.email_normalized AND al.enabled)
      OR split_part(u.email_normalized, '@', 2) = ANY(${domainsParam}::text[]))
      AND ra.role = 'DOMAIN_LEAD' AND (
      (${rd}.code = 'R0' AND ra.scope = 'R0_GENERAL' AND ra.domain_id = ${q}.domain_id) OR
      (${rd}.code = 'R1' AND ra.scope = 'R1_SUBDOMAIN' AND ra.subdomain_id = ${q}.subdomain_id))
      AND ra.user_id <> ${q}.author_id
      AND ra.user_id IS DISTINCT FROM (SELECT cr.created_by FROM question_revisions cr WHERE cr.id = ${q}.current_revision_id))`;
}
