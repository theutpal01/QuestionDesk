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
