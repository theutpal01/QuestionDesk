import assert from 'node:assert/strict';
import { leadRoleScopeMatch } from '../dist/review-visibility.js';

// Each round branch is matched as one contiguous AND-joined fragment.
const r0Branch = (q, rd) =>
  new RegExp(
    `\\(${rd}\\.code = 'R0'\\s+AND\\s+ra\\.scope = 'R0_GENERAL'\\s+AND\\s+ra\\.domain_id = ${q}\\.domain_id\\)`,
  );
const r1Branch = (q, rd) =>
  new RegExp(
    `\\(${rd}\\.code = 'R1'\\s+AND\\s+ra\\.scope = 'R1_SUBDOMAIN'\\s+AND\\s+ra\\.subdomain_id = ${q}\\.subdomain_id\\)`,
  );

const sql = leadRoleScopeMatch('$1');
// round gating present for BOTH rounds, org-wide roles present, user param used
assert.match(sql, r0Branch('q', 'rd'));
assert.match(sql, r1Branch('q', 'rd'));
assert.match(sql, /ra\.role IN \('ADMIN','COMMUNITY_LEAD'\)/);
assert.match(sql, /ra\.user_id\s*=\s*\$1/);
// custom aliases honored
const aliased = leadRoleScopeMatch('$3', { q: 'q2', rd: 'rr' });
assert.match(aliased, r0Branch('q2', 'rr'));
assert.match(aliased, r1Branch('q2', 'rr'));
assert.match(aliased, /ra\.user_id\s*=\s*\$3/);
