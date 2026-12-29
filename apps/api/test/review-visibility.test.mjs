import assert from 'node:assert/strict';
import { leadRoleScopeMatch } from '../dist/review-visibility.js';

const sql = leadRoleScopeMatch('$1');
// round gating present for BOTH rounds, org-wide roles present, user param used
assert.match(
  sql,
  /rd\.code\s*=\s*'R0'[\s\S]*R0_GENERAL[\s\S]*ra\.domain_id\s*=\s*q\.domain_id/,
);
assert.match(
  sql,
  /rd\.code\s*=\s*'R1'[\s\S]*R1_SUBDOMAIN[\s\S]*ra\.subdomain_id\s*=\s*q\.subdomain_id/,
);
assert.match(sql, /ra\.role IN \('ADMIN','COMMUNITY_LEAD'\)/);
assert.match(sql, /ra\.user_id\s*=\s*\$1/);
// custom aliases honored
assert.match(
  leadRoleScopeMatch('$3', { q: ' q2', rd: 'rr' }),
  /rr\.code\s*=\s*'R0'/,
);
