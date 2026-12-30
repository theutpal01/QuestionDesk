import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import pg from 'pg';
import { setTimeout as delay } from 'node:timers/promises';
import { loadRecruitmentImportSelection } from '../dist/recruitment-import-data.js';

test('authenticated draft revision, scoped review, publication, and replacement preserve the prior bank revision', async () => {
  const databaseUrl = process.env.DATABASE_URL;
  if (
    process.env.RUN_DATABASE_TESTS !== '1' ||
    !databaseUrl ||
    !new URL(databaseUrl).pathname.endsWith('_test')
  ) {
    throw new Error(
      'Set RUN_DATABASE_TESTS=1 and use a DATABASE_URL whose database name ends in _test.',
    );
  }

  const pool = new pg.Pool({ connectionString: databaseUrl, max: 4 });
  const suffix = randomUUID();
  const port = '43180';
  const server = spawn(process.execPath, ['apps/api/dist/server.js'], {
    // Set here so the suite does not depend on the caller's environment.
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: port,
      GOOGLE_ALLOWED_DOMAINS: 'example.test',
    },
    stdio: 'inherit',
  });
  const baseUrl = `http://127.0.0.1:${port}/api/v1`;
  const sessions = new Map();

  function sha256(value) {
    return createHash('sha256').update(value).digest();
  }
  async function seedUser(
    email,
    displayName,
    role,
    scope = 'NONE',
    domainId = null,
  ) {
    const inserted = await pool.query(
      'INSERT INTO users (email, email_verified, display_name) VALUES ($1, true, $2) RETURNING id',
      [email, displayName],
    );
    const userId = inserted.rows[0].id;
    await pool.query(
      'INSERT INTO membership_allowlist (email, enabled) VALUES ($1, true)',
      [email],
    );
    if (role === 'MEMBER') {
      await pool.query(
        "INSERT INTO role_assignments (user_id, role, scope) VALUES ($1, 'MEMBER', 'NONE')",
        [userId],
      );
    } else if (role === 'DOMAIN_LEAD') {
      await pool.query(
        'INSERT INTO role_assignments (user_id, role, scope, domain_id) VALUES ($1, $2::user_role, $3::review_scope, $4)',
        [userId, role, scope, domainId],
      );
      await pool.query(
        "INSERT INTO role_assignments (user_id, role, scope) VALUES ($1, 'MEMBER', 'NONE')",
        [userId],
      );
    }
    const sessionToken = `session-${randomUUID()}`;
    const csrfToken = `csrf-${randomUUID()}`;
    await pool.query(
      `INSERT INTO auth_sessions (token_hash, csrf_token_hash, user_id, expires_at)
       VALUES ($1, $2, $3, now() + interval '1 hour')`,
      [sha256(sessionToken), sha256(csrfToken), userId],
    );
    sessions.set(email, { sessionToken, csrfToken, userId });
    return userId;
  }
  function requestAs(email, path, init = {}) {
    const session = sessions.get(email);
    const headers = new Headers(init.headers);
    headers.set(
      'cookie',
      `gdg_session=${session.sessionToken}; gdg_csrf=${session.csrfToken}`,
    );
    if (init.body) headers.set('content-type', 'application/json');
    if (!['GET', 'HEAD'].includes(init.method ?? 'GET'))
      headers.set('x-csrf-token', session.csrfToken);
    return fetch(`${baseUrl}${path}`, { ...init, headers });
  }
  async function json(response) {
    return response.json();
  }

  try {
    const adminEmail = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
    assert.ok(
      adminEmail,
      'CI must provision the initial administrator before this test.',
    );
    const admin = await pool.query(
      `SELECT u.id FROM users u JOIN membership_allowlist a ON a.email = u.email_normalized AND a.enabled
       JOIN role_assignments r ON r.user_id = u.id AND r.role = 'ADMIN' WHERE u.email_normalized = $1`,
      [adminEmail],
    );
    assert.ok(
      admin.rows[0],
      'Bootstrap administrator should be present and allowlisted.',
    );
    const adminUserId = admin.rows[0].id;
    const leadEmail = `lead-${suffix}@example.test`;
    const secondLeadEmail = `second-lead-${suffix}@example.test`;
    const outOfScopeLeadEmail = `other-scope-lead-${suffix}@example.test`;
    const memberEmail = `member-${suffix}@example.test`;
    const scopedPeerEmail = `scoped-peer-${suffix}@example.test`;
    const technical = await pool.query(
      "SELECT id FROM domains WHERE slug = 'technical'",
    );
    assert.ok(technical.rows[0], 'Catalog seed must include Technical domain.');
    await seedUser(
      leadEmail,
      'Workflow Lead',
      'DOMAIN_LEAD',
      'R0_GENERAL',
      technical.rows[0].id,
    );
    await seedUser(
      secondLeadEmail,
      'Second Workflow Lead',
      'DOMAIN_LEAD',
      'R0_GENERAL',
      technical.rows[0].id,
    );
    const outOfScopeLeadId = await seedUser(
      outOfScopeLeadEmail,
      'Out-of-scope Lead',
      'MEMBER',
    );
    const python = await pool.query(
      "SELECT id, domain_id FROM subdomains WHERE slug = 'python'",
    );
    assert.ok(
      python.rows[0],
      'Catalog seed must include the Python subdomain.',
    );
    await pool.query(
      "INSERT INTO role_assignments (user_id, role, scope, domain_id, subdomain_id) VALUES ($1, 'DOMAIN_LEAD', 'R1_SUBDOMAIN', $2, $3)",
      [outOfScopeLeadId, python.rows[0].domain_id, python.rows[0].id],
    );
    await seedUser(memberEmail, 'Workflow Member', 'MEMBER');
    const memberUserId = sessions.get(memberEmail).userId;
    const scopedPeerId = await seedUser(
      scopedPeerEmail,
      'Scoped Peer',
      'MEMBER',
    );
    await pool.query(
      "INSERT INTO role_assignments (user_id, role, scope, domain_id) VALUES ($1, 'MEMBER', 'R0_GENERAL', $2)",
      [scopedPeerId, technical.rows[0].id],
    );
    const adminSessionToken = `session-${randomUUID()}`;
    const adminCsrfToken = `csrf-${randomUUID()}`;
    await pool.query(
      `INSERT INTO auth_sessions (token_hash, csrf_token_hash, user_id, expires_at)
       VALUES ($1, $2, $3, now() + interval '1 hour')`,
      [sha256(adminSessionToken), sha256(adminCsrfToken), adminUserId],
    );
    sessions.set(adminEmail, {
      sessionToken: adminSessionToken,
      csrfToken: adminCsrfToken,
      userId: adminUserId,
    });
    const round = await pool.query("SELECT id FROM rounds WHERE code = 'R0'");
    assert.ok(round.rows[0], 'Catalog seed must include Round 0.');
    await pool.query(
      "DELETE FROM contribution_policies WHERE round_id = $1 AND scope_type = 'ROUND'",
      [round.rows[0].id],
    );
    await pool.query(
      `INSERT INTO contribution_policies
         (round_id, scope_type, timezone, min_count, counting_rule, late_submission_rule, revision_after_deadline_rule, created_by)
       VALUES ($1, 'ROUND', 'UTC', 0, 'SUBMITTED', 'CLOSE', 'ALLOW', $2)`,
      [round.rows[0].id, adminUserId],
    );

    let ready = false;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (server.exitCode !== null)
        throw new Error(
          `API server exited before the integration workflow (code ${server.exitCode}).`,
        );
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/v1/ready`, {
          signal: AbortSignal.timeout(1_000),
        });
        const body = await json(response);
        if (response.ok && body?.data?.schema === 'ready') {
          ready = true;
          break;
        }
      } catch {
        /* Server is still starting. */
      }
      await delay(250);
    }
    assert.ok(
      ready,
      'API should become ready with the migrated PostgreSQL database.',
    );

    const roleUpdate = await requestAs(
      adminEmail,
      `/admin/users/${memberUserId}/roles`,
      {
        method: 'PUT',
        body: JSON.stringify({
          roles: [
            {
              role: 'DOMAIN_LEAD',
              scope: 'R0_GENERAL',
              domainId: technical.rows[0].id,
            },
            // Authors can only write in areas they are assigned to.
            {
              role: 'MEMBER',
              scope: 'R1_SUBDOMAIN',
              subdomainId: python.rows[0].id,
            },
          ],
        }),
      },
    );
    assert.equal(
      roleUpdate.status,
      200,
      'Admin should be able to assign a domain-scoped Round 0 lead role.',
    );
    const savedRole = await pool.query(
      "SELECT role, scope, domain_id FROM role_assignments WHERE user_id = $1 AND role = 'DOMAIN_LEAD'",
      [memberUserId],
    );
    assert.deepEqual(savedRole.rows, [
      {
        role: 'DOMAIN_LEAD',
        scope: 'R0_GENERAL',
        domain_id: technical.rows[0].id,
      },
    ]);

    const privilegedMembership = await requestAs(
      memberEmail,
      '/auth/me/membership',
      {
        method: 'POST',
        body: JSON.stringify({ domainId: technical.rows[0].id }),
      },
    );
    assert.equal(
      privilegedMembership.status,
      422,
      'Privileged users must not self-assign a member domain scope.',
    );
    const selfAssignedScope = await pool.query(
      "SELECT 1 FROM role_assignments WHERE user_id = $1 AND role = 'MEMBER' AND scope = 'R0_GENERAL'",
      [memberUserId],
    );
    assert.equal(
      selfAssignedScope.rowCount,
      0,
      'The rejected membership request must not create a member scope.',
    );

    const memberMe = await requestAs(memberEmail, '/auth/me');
    assert.equal(memberMe.status, 200);
    assert.equal((await json(memberMe)).data.user.email, memberEmail);

    const optionIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const unknownSubdomainResponse = await requestAs(
      memberEmail,
      '/questions',
      {
        method: 'POST',
        body: JSON.stringify({
          round: 'r1',
          domainSlug: 'technical',
          subdomainSlug: `missing-${suffix}`,
          content: {
            type: 'mcq',
            title: 'Unconfigured subdomain',
            prompt: 'This should be rejected.',
            difficulty: 'MEDIUM',
            durationSeconds: 60,
            tags: [],
            options: optionIds.map((id) => ({ id, text: 'Choice' })),
            answerMode: 'single',
            correctOptionIds: [optionIds[0]],
            explanation: '',
          },
        }),
      },
    );
    assert.equal(unknownSubdomainResponse.status, 422);
    assert.equal(
      (await json(unknownSubdomainResponse)).error.code,
      'INVALID_SUBDOMAIN',
    );
    const invalidR0Settings = await requestAs(adminEmail, '/admin/rounds/R0', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: true,
        mcqAnswerModes: ['single', 'multiple'],
        allowedTypes: ['MCQ', 'CODING'],
        eligibleSubdomainIds: [],
        minDurationSeconds: 1,
        maxDurationSeconds: 86400,
        difficultyMarks: { EASY: 1, MEDIUM: 2, HARD: 3 },
        openAt: null,
        closeAt: null,
        timezone: 'Asia/Kolkata',
      }),
    });
    assert.equal(invalidR0Settings.status, 422);
    const invalidRoundEligibility = await requestAs(
      adminEmail,
      '/admin/rounds/R1',
      {
        method: 'PUT',
        body: JSON.stringify({
          enabled: true,
          mcqAnswerModes: ['single', 'multiple'],
          allowedTypes: ['MCQ'],
          eligibleSubdomainIds: [randomUUID()],
          minDurationSeconds: 1,
          maxDurationSeconds: 86400,
          difficultyMarks: { EASY: 1, MEDIUM: 2, HARD: 3 },
          openAt: null,
          closeAt: null,
          timezone: 'Asia/Kolkata',
        }),
      },
    );
    assert.equal(invalidRoundEligibility.status, 422);
    assert.equal(
      (await json(invalidRoundEligibility)).error.code,
      'INVALID_ROUND_SUBDOMAINS',
    );
    const mcqOnlyR1 = await requestAs(adminEmail, '/admin/rounds/R1', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: true,
        mcqAnswerModes: ['single', 'multiple'],
        allowedTypes: ['MCQ'],
        eligibleSubdomainIds: [python.rows[0].id],
        minDurationSeconds: 120,
        maxDurationSeconds: 300,
        difficultyMarks: { EASY: 1, MEDIUM: 2, HARD: 3 },
        openAt: null,
        closeAt: null,
        timezone: 'Asia/Kolkata',
      }),
    });
    assert.equal(mcqOnlyR1.status, 200);
    const configuredDurationBounds = await pool.query(
      `SELECT min_duration_seconds, max_duration_seconds FROM rounds WHERE code = 'R1'`,
    );
    assert.deepEqual(configuredDurationBounds.rows[0], {
      min_duration_seconds: 120,
      max_duration_seconds: 300,
    });
    const invalidDurationRange = await requestAs(
      adminEmail,
      '/admin/rounds/R1',
      {
        method: 'PUT',
        body: JSON.stringify({
          enabled: true,
          mcqAnswerModes: ['single', 'multiple'],
          allowedTypes: ['MCQ'],
          eligibleSubdomainIds: [python.rows[0].id],
          minDurationSeconds: 301,
          maxDurationSeconds: 300,
          difficultyMarks: { EASY: 1, MEDIUM: 2, HARD: 3 },
          openAt: null,
          closeAt: null,
          timezone: 'Asia/Kolkata',
        }),
      },
    );
    assert.equal(invalidDurationRange.status, 422);
    const tooShortQuestion = await requestAs(memberEmail, '/questions', {
      method: 'POST',
      body: JSON.stringify({
        round: 'r1',
        domainSlug: 'technical',
        subdomainSlug: 'python',
        content: {
          type: 'mcq',
          title: 'Below round duration',
          prompt: 'This duration is below the configured range.',
          difficulty: 'MEDIUM',
          durationSeconds: 60,
          tags: [],
          options: optionIds.map((id) => ({ id, text: 'Choice' })),
          answerMode: 'single',
          correctOptionIds: [optionIds[0]],
          explanation: '',
        },
      }),
    });
    assert.equal(tooShortQuestion.status, 422);
    assert.equal(
      (await json(tooShortQuestion)).error.code,
      'DURATION_OUT_OF_RANGE',
    );
    const durationClient = await pool.connect();
    try {
      await durationClient.query('BEGIN');
      const invalidQuestion = await durationClient.query(
        `INSERT INTO questions (author_id, round_id, type, domain_id, subdomain_id)
         VALUES ($1, (SELECT id FROM rounds WHERE code = 'R1'), 'MCQ', $2, $3) RETURNING id`,
        [memberUserId, python.rows[0].domain_id, python.rows[0].id],
      );
      await durationClient.query(
        `INSERT INTO question_revisions (question_id, revision_number, title, prompt_markdown, difficulty, duration_seconds, edit_source, created_by)
         VALUES ($1, 1, 'Database duration guard', 'Out of range', 'MEDIUM', 60, 'MIGRATION', $2)`,
        [invalidQuestion.rows[0].id, memberUserId],
      );
      await assert.rejects(
        durationClient.query(
          'SET CONSTRAINTS question_revision_duration_limits IMMEDIATE',
        ),
        /outside the configured round limits/,
      );
    } finally {
      await durationClient.query('ROLLBACK');
      durationClient.release();
    }
    const candidateTaxonomy = await requestAs(
      memberEmail,
      '/questions/taxonomy',
    );
    assert.deepEqual(
      (await json(candidateTaxonomy)).data.map((item) => item.slug),
      ['python'],
    );
    const disabledRoundType = await requestAs(memberEmail, '/questions', {
      method: 'POST',
      body: JSON.stringify({
        round: 'r1',
        domainSlug: 'technical',
        subdomainSlug: 'python',
        content: {
          type: 'coding',
          title: 'Disabled type question',
          prompt: 'This type is disabled for round one.',
          difficulty: 'MEDIUM',
          durationSeconds: 60,
          tags: [],
          language: 'Python',
          constraints: '',
          sampleInput: '',
          sampleOutput: '',
          referenceSolution: '',
          rubric: '',
        },
      }),
    });
    assert.equal(disabledRoundType.status, 422);
    assert.equal(
      (await json(disabledRoundType)).error.code,
      'ROUND_TYPE_DISABLED',
    );
    const excludedSubdomain = await requestAs(memberEmail, '/questions', {
      method: 'POST',
      body: JSON.stringify({
        round: 'r1',
        domainSlug: 'technical',
        subdomainSlug: 'frontend',
        content: {
          type: 'mcq',
          title: 'Excluded subdomain question',
          prompt: 'This category is not eligible.',
          difficulty: 'MEDIUM',
          durationSeconds: 120,
          tags: [],
          options: optionIds.map((id) => ({ id, text: 'Choice' })),
          answerMode: 'single',
          correctOptionIds: [optionIds[0]],
          explanation: '',
        },
      }),
    });
    assert.equal(excludedSubdomain.status, 422);
    assert.equal(
      (await json(excludedSubdomain)).error.code,
      'INVALID_SUBDOMAIN',
    );
    const closedR1Settings = await requestAs(adminEmail, '/admin/rounds/R1', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: true,
        mcqAnswerModes: ['single', 'multiple'],
        allowedTypes: ['MCQ', 'WRITTEN'],
        eligibleSubdomainIds: [python.rows[0].id],
        minDurationSeconds: 1,
        maxDurationSeconds: 86400,
        difficultyMarks: { EASY: 1, MEDIUM: 2, HARD: 3 },
        openAt: null,
        closeAt: new Date(Date.now() - 60_000).toISOString(),
        timezone: 'Asia/Kolkata',
      }),
    });
    assert.equal(closedR1Settings.status, 200);
    const roundOne = await pool.query(
      "SELECT id FROM rounds WHERE code = 'R1'",
    );
    await pool.query(
      "DELETE FROM contribution_policies WHERE round_id = $1 AND scope_type = 'ROUND'",
      [roundOne.rows[0].id],
    );
    await pool.query(
      `INSERT INTO contribution_policies
         (round_id, scope_type, timezone, min_count, counting_rule, late_submission_rule, revision_after_deadline_rule, created_by)
       VALUES ($1, 'ROUND', 'UTC', 0, 'SUBMITTED', 'WARN', 'ALLOW', $2)`,
      [roundOne.rows[0].id, adminUserId],
    );
    const closedRoundQuestion = await requestAs(memberEmail, '/questions', {
      method: 'POST',
      body: JSON.stringify({
        round: 'r1',
        domainSlug: 'technical',
        subdomainSlug: 'python',
        content: {
          type: 'written',
          title: 'Closed round question',
          prompt: 'This is outside the round schedule.',
          difficulty: 'MEDIUM',
          durationSeconds: 60,
          tags: [],
          rubric: '',
        },
      }),
    });
    assert.equal(closedRoundQuestion.status, 201);
    const closedDraft = (await json(closedRoundQuestion)).data;
    const closedSubmission = await requestAs(
      memberEmail,
      `/questions/${closedDraft.id}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ expectedVersion: closedDraft.version }),
      },
    );
    assert.equal(closedSubmission.status, 409);
    assert.equal((await json(closedSubmission)).error.code, 'ROUND_CLOSED');
    await pool.query(
      "DELETE FROM contribution_policies WHERE round_id = $1 AND scope_type = 'ROUND'",
      [roundOne.rows[0].id],
    );
    const content = {
      type: 'mcq',
      title: 'Trace a Python function',
      prompt: 'What value is returned?',
      difficulty: 'MEDIUM',
      durationSeconds: 90,
      tags: ['workflow-test'],
      codeBlock: {
        language: 'Python',
        code: 'def total(values):\n    return sum(values)',
      },
      options: optionIds.map((id, index) => ({ id, text: String(index + 1) })),
      answerMode: 'single',
      correctOptionIds: [optionIds[2]],
      explanation: 'Private answer explanation',
    };
    const outOfScopeQuestion = await requestAs(
      outOfScopeLeadEmail,
      '/questions',
      {
        method: 'POST',
        body: JSON.stringify({ round: 'r0', domainSlug: 'technical', content }),
      },
    );
    assert.equal(outOfScopeQuestion.status, 403);
    assert.equal(
      (await json(outOfScopeQuestion)).error.code,
      'QUESTION_SCOPE_FORBIDDEN',
      'Authors must not write outside their assigned areas.',
    );
    const createdResponse = await requestAs(memberEmail, '/questions', {
      method: 'POST',
      body: JSON.stringify({ round: 'r0', domainSlug: 'technical', content }),
    });
    const createdBody = await json(createdResponse);
    assert.equal(createdResponse.status, 201, JSON.stringify(createdBody));
    const created = (await json(await requestAs(memberEmail, '/questions')))
      .data;
    const questionId = createdBody.data.id;
    assert.ok(created.some((item) => item.id === questionId));
    const ownDashboardResponse = await requestAs(memberEmail, '/dashboard/me');
    assert.equal(ownDashboardResponse.status, 200);
    const ownDashboard = (await json(ownDashboardResponse)).data;
    // This question, and the draft that could not be submitted to a closed round.
    assert.equal(ownDashboard.metrics.total, 2);
    assert.equal(ownDashboard.metrics.drafts, 2);
    assert.ok(
      ownDashboard.recentQuestions.some((item) => item.id === questionId),
    );
    const otherDashboardResponse = await requestAs(
      outOfScopeLeadEmail,
      '/dashboard/me',
    );
    assert.equal(otherDashboardResponse.status, 200);
    const otherDashboard = (await json(otherDashboardResponse)).data;
    assert.equal(otherDashboard.metrics.total, 0);
    assert.equal(otherDashboard.recentQuestions.length, 0);

    const savedContent = {
      ...content,
      title: 'Trace a Python function (revision 2)',
    };
    const saveResponse = await requestAs(
      memberEmail,
      `/questions/${questionId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          round: 'r0',
          domainSlug: 'technical',
          content: savedContent,
          expectedVersion: 1,
        }),
      },
    );
    const saveBody = await json(saveResponse);
    assert.equal(saveResponse.status, 200, JSON.stringify(saveBody));
    const saved = saveBody.data;
    assert.equal(saved.version, 2);

    const staleResponse = await requestAs(
      memberEmail,
      `/questions/${questionId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          round: 'r0',
          domainSlug: 'technical',
          content: savedContent,
          expectedVersion: 1,
        }),
      },
    );
    assert.equal(staleResponse.status, 409);
    assert.equal(
      (await json(staleResponse)).error.code,
      'STALE_QUESTION_VERSION',
    );

    await pool.query(
      "DELETE FROM contribution_policies WHERE round_id = $1 AND scope_type = 'ROUND'",
      [round.rows[0].id],
    );
    const unconfiguredPolicyResponse = await requestAs(
      memberEmail,
      `/questions/${questionId}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ expectedVersion: 2 }),
      },
    );
    assert.equal(unconfiguredPolicyResponse.status, 409);
    assert.equal(
      (await json(unconfiguredPolicyResponse)).error.code,
      'POLICY_NOT_CONFIGURED',
    );
    await pool.query(
      `INSERT INTO contribution_policies
         (round_id, scope_type, timezone, min_count, counting_rule, late_submission_rule, revision_after_deadline_rule, created_by)
       VALUES ($1, 'ROUND', 'UTC', 0, 'SUBMITTED', 'CLOSE', 'ALLOW', $2)`,
      [round.rows[0].id, adminUserId],
    );

    const submitResponse = await requestAs(
      memberEmail,
      `/questions/${questionId}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ expectedVersion: 2 }),
      },
    );
    const submitBody = await json(submitResponse);
    assert.equal(submitResponse.status, 200, JSON.stringify(submitBody));
    const submitted = submitBody.data;
    assert.equal(
      submitted.status,
      'SUBMITTED',
      'Authors are not shown which review stage their question has reached.',
    );
    const submittedRecord = await pool.query(
      'SELECT status FROM questions WHERE id = $1',
      [questionId],
    );
    assert.equal(submittedRecord.rows[0].status, 'PENDING_LEAD');
    const peerQuestions = await json(
      await requestAs(scopedPeerEmail, '/questions'),
    );
    assert.ok(
      !peerQuestions.data.some((item) => item.id === questionId),
      'A scoped member should not see another member’s question in their list.',
    );
    assert.equal(
      (await requestAs(scopedPeerEmail, `/questions/${questionId}`)).status,
      404,
      'A scoped member should not read another member’s private answer.',
    );
    assert.equal(
      (await requestAs(scopedPeerEmail, `/questions/${questionId}/history`))
        .status,
      404,
      'A scoped member should not read another member’s revision history.',
    );
    assert.equal(
      (await requestAs(leadEmail, `/questions/${questionId}`)).status,
      200,
      'An assigned reviewer should still read the question for review.',
    );
    assert.equal(
      (await requestAs(leadEmail, `/questions/${questionId}/history`)).status,
      200,
      'An assigned reviewer should still read history for review.',
    );
    const reviewerDashboard = (
      await json(await requestAs(leadEmail, '/dashboard/me'))
    ).data;
    assert.equal(reviewerDashboard.reviewQueueCount, 1);
    const progressResponse = await requestAs(
      memberEmail,
      '/questions/policies/me',
    );
    assert.equal(progressResponse.status, 200);
    const progress = (await json(progressResponse)).data.find(
      (policy) => policy.round === 'R0',
    );
    assert.equal(progress?.submitted_count, 1);

    const selfReview = await requestAs(
      memberEmail,
      `/questions/${questionId}/lead-review`,
      {
        method: 'POST',
        body: JSON.stringify({
          expectedRevisionId: saved.revisionId,
          decision: 'APPROVE',
        }),
      },
    );
    assert.equal(selfReview.status, 403);
    assert.equal((await json(selfReview)).error.code, 'SELF_REVIEW_FORBIDDEN');

    const outOfScopeReview = await requestAs(
      outOfScopeLeadEmail,
      `/questions/${questionId}/lead-review`,
      {
        method: 'POST',
        body: JSON.stringify({
          expectedRevisionId: saved.revisionId,
          decision: 'APPROVE',
        }),
      },
    );
    assert.equal(outOfScopeReview.status, 403);
    assert.equal(
      (await json(outOfScopeReview)).error.code,
      'REVIEW_SCOPE_FORBIDDEN',
    );

    const concurrentLeadReviews = await Promise.all(
      [leadEmail, secondLeadEmail].map((email) =>
        requestAs(email, `/questions/${questionId}/lead-review`, {
          method: 'POST',
          body: JSON.stringify({
            expectedRevisionId: saved.revisionId,
            decision: 'APPROVE',
          }),
        }),
      ),
    );
    const concurrentLeadResults = await Promise.all(
      concurrentLeadReviews.map(async (response) => ({
        status: response.status,
        body: await json(response),
      })),
    );
    assert.deepEqual(
      concurrentLeadResults.map((result) => result.status).sort(),
      [200, 409],
    );
    assert.equal(
      concurrentLeadResults.find((result) => result.status === 200)?.body.data
        .status,
      'PENDING_ADMIN',
    );
    assert.equal(
      concurrentLeadResults.find((result) => result.status === 409)?.body.error
        .code,
      'REVIEW_STAGE_CLOSED',
    );
    const leadActionCount = await pool.query(
      "SELECT count(*)::int AS count FROM review_actions WHERE question_id = $1 AND revision_id = $2 AND stage = 'LEAD'",
      [questionId, saved.revisionId],
    );
    assert.equal(
      leadActionCount.rows[0].count,
      1,
      'Concurrent eligible leads cannot overwrite or duplicate a submitted decision.',
    );
    const leadProgress = (
      await json(await requestAs(memberEmail, '/questions/policies/me'))
    ).data.find((policy) => policy.round === 'R0');
    assert.equal(leadProgress?.submitted_count, 1);
    assert.equal(
      'lead_approved_count' in leadProgress,
      false,
      'Progress must not tell authors that a lead has already approved.',
    );

    const adminReview = await requestAs(
      adminEmail,
      `/questions/${questionId}/admin-review`,
      {
        method: 'POST',
        body: JSON.stringify({
          expectedRevisionId: saved.revisionId,
          decision: 'APPROVE',
        }),
      },
    );
    const adminReviewBody = await json(adminReview);
    assert.equal(adminReview.status, 200, JSON.stringify(adminReviewBody));
    assert.equal(adminReviewBody.data.status, 'APPROVED');
    const approvedProgress = (
      await json(await requestAs(memberEmail, '/questions/policies/me'))
    ).data.find((policy) => policy.round === 'R0');
    assert.equal(approvedProgress?.submitted_count, 1);
    const adminSummaryResponse = await requestAs(
      adminEmail,
      '/admin/dashboard',
    );
    assert.equal(adminSummaryResponse.status, 200);
    const adminSummary = (await json(adminSummaryResponse)).data;
    assert.ok(adminSummary.uniqueContributors >= 1);
    assert.ok(adminSummary.submittedCount >= 1);
    assert.ok(adminSummary.leadApprovedCount >= 1);
    assert.ok(adminSummary.fullyApprovedCount >= 1);
    assert.ok(
      adminSummary.roundDomainCounts.some((item) => item.round === 'R0'),
    );
    assert.ok(Array.isArray(adminSummary.recentActivity));
    const taxonomyResponse = await requestAs(adminEmail, '/admin/taxonomy');
    assert.equal(taxonomyResponse.status, 200);
    assert.ok(
      (await json(taxonomyResponse)).data.some(
        (item) => item.subdomain_slug === 'python',
      ),
    );
    const taxonomyDomainSlug = `workflow-${suffix}`;
    const taxonomySubdomainSlug = `workflow-topic-${suffix}`;
    const createDomain = await requestAs(
      adminEmail,
      '/admin/taxonomy/domains',
      {
        method: 'POST',
        body: JSON.stringify({
          slug: taxonomyDomainSlug,
          name: 'Workflow Test',
          category: 'TECHNICAL',
        }),
      },
    );
    const createdDomainBody = await json(createDomain);
    assert.equal(createDomain.status, 201, JSON.stringify(createdDomainBody));
    const createSubdomain = await requestAs(
      adminEmail,
      '/admin/taxonomy/subdomains',
      {
        method: 'POST',
        body: JSON.stringify({
          domainSlug: taxonomyDomainSlug,
          slug: taxonomySubdomainSlug,
          name: 'Workflow Topic',
        }),
      },
    );
    const createdSubdomainBody = await json(createSubdomain);
    assert.equal(
      createSubdomain.status,
      201,
      JSON.stringify(createdSubdomainBody),
    );
    const taxonomyItem = createdSubdomainBody.data;
    const renameSubdomain = await requestAs(
      adminEmail,
      `/admin/taxonomy/subdomains/${taxonomyItem.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ name: 'Workflow Topic Renamed' }),
      },
    );
    assert.equal(renameSubdomain.status, 200);
    assert.equal(
      (await json(renameSubdomain)).data.name,
      'Workflow Topic Renamed',
    );
    const taxonomyBeforeRoundSetup = await requestAs(
      adminEmail,
      '/questions/taxonomy',
    );
    assert.ok(
      !(await json(taxonomyBeforeRoundSetup)).data.some(
        (item) => item.slug === taxonomySubdomainSlug,
      ),
      'A new subdomain is not offered until it is added to Round 1.',
    );
    const addToRoundOne = await requestAs(adminEmail, '/admin/rounds/R1', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: true,
        mcqAnswerModes: ['single', 'multiple'],
        allowedTypes: ['MCQ', 'WRITTEN'],
        eligibleSubdomainIds: [python.rows[0].id, taxonomyItem.id],
        minDurationSeconds: 1,
        maxDurationSeconds: 86400,
        difficultyMarks: { EASY: 1, MEDIUM: 2, HARD: 3 },
        openAt: null,
        closeAt: null,
        timezone: 'Asia/Kolkata',
      }),
    });
    assert.equal(addToRoundOne.status, 200);
    const authorTaxonomy = await requestAs(adminEmail, '/questions/taxonomy');
    assert.equal(authorTaxonomy.status, 200);
    assert.ok(
      (await json(authorTaxonomy)).data.some(
        (item) =>
          item.slug === taxonomySubdomainSlug &&
          item.name === 'Workflow Topic Renamed',
      ),
    );
    const scopedTaxonomy = await requestAs(memberEmail, '/questions/taxonomy');
    assert.deepEqual(
      (await json(scopedTaxonomy)).data.map((item) => item.slug),
      ['python'],
      'Authors are only offered the subdomains they are assigned to.',
    );
    const disableSubdomain = await requestAs(
      adminEmail,
      `/admin/taxonomy/subdomains/${taxonomyItem.id}`,
      { method: 'PATCH', body: JSON.stringify({ enabled: false }) },
    );
    assert.equal(disableSubdomain.status, 200);
    assert.equal((await json(disableSubdomain)).data.enabled, false);
    const disabledAuthorTaxonomy = await requestAs(
      adminEmail,
      '/questions/taxonomy',
    );
    assert.equal(disabledAuthorTaxonomy.status, 200);
    assert.ok(
      !(await json(disabledAuthorTaxonomy)).data.some(
        (item) => item.slug === taxonomySubdomainSlug,
      ),
    );

    const bankResponse = await requestAs(
      adminEmail,
      '/questions/bank?round=R0&tag=workflow-test',
    );
    assert.equal(bankResponse.status, 200);
    const bank = (await json(bankResponse)).data;
    const published = bank.find((item) => item.id === questionId);
    assert.ok(published);
    assert.equal(published.candidate.title, savedContent.title);
    assert.deepEqual(published.candidate.codeBlock, content.codeBlock);
    assert.equal('correctOptionIds' in published.candidate, false);
    assert.equal('explanation' in published.candidate, false);

    const exportResponse = await requestAs(
      adminEmail,
      '/questions/bank/export',
      {
        method: 'POST',
        body: JSON.stringify({ ids: [questionId], format: 'csv' }),
      },
    );
    assert.equal(exportResponse.status, 200);
    assert.match(exportResponse.headers.get('content-type') ?? '', /text\/csv/);
    const csv = await exportResponse.text();
    assert.match(csv, /Trace a Python function \(revision 2\)/);
    assert.match(csv, /def total\(values\):/);
    assert.doesNotMatch(csv, /Private answer explanation|correctOptionIds/);

    const outOfScopeExport = await requestAs(
      outOfScopeLeadEmail,
      '/questions/bank/export',
      {
        method: 'POST',
        body: JSON.stringify({ ids: [questionId], format: 'csv' }),
      },
    );
    assert.equal(outOfScopeExport.status, 404);
    assert.equal(
      (await json(outOfScopeExport)).error.code,
      'EXPORT_SELECTION_UNAVAILABLE',
    );

    const replacement = {
      ...savedContent,
      title: 'Replacement still under review',
    };
    const authorReplacement = await requestAs(
      memberEmail,
      `/questions/${questionId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          round: 'r0',
          domainSlug: 'technical',
          content: replacement,
          expectedVersion: 2,
        }),
      },
    );
    assert.equal(authorReplacement.status, 409);
    assert.equal(
      (await json(authorReplacement)).error.code,
      'QUESTION_NOT_EDITABLE',
      'Only an administrator can correct an approved question.',
    );
    const replacementResponse = await requestAs(
      adminEmail,
      `/questions/${questionId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          round: 'r0',
          domainSlug: 'technical',
          content: replacement,
          expectedVersion: 2,
        }),
      },
    );
    const replacementBody = await json(replacementResponse);
    assert.equal(
      replacementResponse.status,
      200,
      JSON.stringify(replacementBody),
    );
    const replacementSaved = replacementBody.data;
    assert.equal(replacementSaved.status, 'DRAFT');

    const bankAfterEdit = await requestAs(
      adminEmail,
      '/questions/bank?round=R0&tag=workflow-test',
    );
    const stillPublished = (await json(bankAfterEdit)).data.find(
      (item) => item.id === questionId,
    );
    assert.ok(
      stillPublished,
      'The last fully approved version remains in the bank while its replacement is edited.',
    );
    assert.equal(stillPublished.candidate.title, savedContent.title);
    const events = await pool.query(
      "SELECT count(*)::int AS count FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'QUESTION_APPROVED'",
      [questionId],
    );
    assert.equal(
      events.rows[0].count,
      1,
      'Final approval should enqueue one Sheets outbox event.',
    );

    // An administrator can finish an open correction, or edit an approved
    // question, without another review.
    const publishEdit = (email, content, expectedVersion, extra = {}) =>
      requestAs(email, `/questions/${questionId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          round: 'r0',
          domainSlug: 'technical',
          content,
          expectedVersion,
          publish: true,
          ...extra,
        }),
      });
    for (const email of [memberEmail, leadEmail]) {
      const denied = await publishEdit(email, replacement, 3);
      assert.equal(denied.status, 403);
      assert.equal((await json(denied)).error.code, 'ADMIN_REQUIRED');
    }
    const reopened = await requestAs(adminEmail, `/questions/${questionId}`);
    assert.equal(
      reopened.status,
      200,
      'Administrators can reopen an unfinished correction.',
    );
    const submittedBefore = (
      await json(await requestAs(memberEmail, '/dashboard/me'))
    ).data.metrics.submitted;
    let editedVersion = 3;
    for (const title of ['Finished correction', 'Edited while approved']) {
      const edited = await publishEdit(
        adminEmail,
        { ...savedContent, title, durationSeconds: 30 },
        editedVersion,
      );
      const editedBody = await json(edited);
      assert.equal(edited.status, 200, JSON.stringify(editedBody));
      editedVersion += 1;
      assert.equal(editedBody.data.status, 'APPROVED');
      assert.equal(editedBody.data.version, editedVersion);
      const row = await pool.query(
        `SELECT q.status, q.current_revision_id, q.published_revision_id, r.duration_seconds,
           (SELECT count(*)::int FROM outbox_events o WHERE o.payload->>'revisionId' = r.id::text) AS exports,
           (SELECT string_agg(stage::text || ':' || decision::text, ',') FROM review_actions a WHERE a.revision_id = r.id) AS approvals
         FROM questions q JOIN question_revisions r ON r.id = q.published_revision_id WHERE q.id = $1`,
        [questionId],
      );
      assert.deepEqual(row.rows[0], {
        status: 'APPROVED',
        current_revision_id: editedBody.data.revisionId,
        published_revision_id: editedBody.data.revisionId,
        duration_seconds: 30,
        exports: 1,
        approvals: 'ADMIN:APPROVE',
      });
      const listed = (
        await json(
          await requestAs(
            adminEmail,
            '/questions/bank?round=R0&tag=workflow-test',
          ),
        )
      ).data.filter((item) => item.id === questionId);
      assert.equal(listed.length, 1);
      assert.equal(listed[0].candidate.title, title);
    }
    const submittedAfter = (
      await json(await requestAs(memberEmail, '/dashboard/me'))
    ).data.metrics.submitted;
    assert.ok(
      submittedAfter >= submittedBefore && submittedAfter >= 1,
      'An administrator edit must not lower what the author has submitted.',
    );
    const staleEdit = await publishEdit(adminEmail, savedContent, 3);
    assert.equal(staleEdit.status, 409);
    assert.equal((await json(staleEdit)).error.code, 'STALE_QUESTION_VERSION');
    const movedEdit = await publishEdit(
      adminEmail,
      savedContent,
      editedVersion,
      { round: 'r1', domainSlug: 'technical', subdomainSlug: 'python' },
    );
    assert.equal(movedEdit.status, 409);
    assert.equal((await json(movedEdit)).error.code, 'QUESTION_SCOPE_LOCKED');

    const sheetIntegration = await pool.query(
      `INSERT INTO sheet_integrations (spreadsheet_id, round0_tab, round1_tab, enabled)
       VALUES ($1, 'Round 0', 'Round 1', false) RETURNING id`,
      [`workflow-sheet-${suffix}`],
    );
    const failedJob = await pool.query(
      `INSERT INTO sheet_sync_jobs (integration_id, question_id, revision_id, status, attempts, last_error)
       VALUES ($1, $2, $3, 'FAILED', 5, 'Google Sheets quota temporarily exceeded') RETURNING id`,
      [sheetIntegration.rows[0].id, questionId, saved.revisionId],
    );
    const memberSheetJobs = await requestAs(
      memberEmail,
      '/admin/integrations/sheets/jobs',
    );
    assert.equal(memberSheetJobs.status, 403);
    const adminSheetJobs = await requestAs(
      adminEmail,
      '/admin/integrations/sheets/jobs',
    );
    const adminSheetJobsBody = await json(adminSheetJobs);
    assert.equal(
      adminSheetJobs.status,
      200,
      JSON.stringify(adminSheetJobsBody),
    );
    const visibleFailure = adminSheetJobsBody.data.find(
      (job) => job.id === failedJob.rows[0].id,
    );
    assert.equal(visibleFailure?.status, 'FAILED');
    assert.equal(
      visibleFailure?.last_error,
      'Google Sheets quota temporarily exceeded',
    );
    const retrySheetJob = await requestAs(
      adminEmail,
      `/admin/integrations/sheets/jobs/${failedJob.rows[0].id}/retry`,
      { method: 'POST' },
    );
    const retrySheetJobBody = await json(retrySheetJob);
    assert.equal(retrySheetJob.status, 200, JSON.stringify(retrySheetJobBody));
    assert.equal(retrySheetJobBody.data.status, 'PENDING');
    const retriedJobRecord = await pool.query(
      'SELECT status, attempts, last_error FROM sheet_sync_jobs WHERE id = $1',
      [failedJob.rows[0].id],
    );
    assert.deepEqual(retriedJobRecord.rows[0], {
      status: 'PENDING',
      attempts: 0,
      last_error: null,
    });
    const retryAudit = await pool.query(
      "SELECT count(*)::int AS count FROM audit_events WHERE actor_id = $1 AND action = 'SHEETS_JOB_RETRY_REQUESTED' AND entity_id = $2",
      [sessions.get(adminEmail).userId, failedJob.rows[0].id],
    );
    assert.equal(retryAudit.rows[0].count, 1);
    const retryPendingJob = await requestAs(
      adminEmail,
      `/admin/integrations/sheets/jobs/${failedJob.rows[0].id}/retry`,
      { method: 'POST' },
    );
    assert.equal(retryPendingJob.status, 409);
    assert.equal(
      (await json(retryPendingJob)).error.code,
      'SHEET_JOB_NOT_FAILED',
    );

    const memberArchive = await requestAs(
      scopedPeerEmail,
      `/questions/${questionId}/archive`,
      {
        method: 'POST',
        body: JSON.stringify({
          reason: 'Member cannot archive shared questions.',
        }),
      },
    );
    assert.equal(memberArchive.status, 403);
    assert.equal((await json(memberArchive)).error.code, 'ADMIN_REQUIRED');
    const missingArchiveReason = await requestAs(
      adminEmail,
      `/questions/${questionId}/archive`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: 'short' }),
      },
    );
    assert.equal(missingArchiveReason.status, 422);
    const archiveResponse = await requestAs(
      adminEmail,
      `/questions/${questionId}/archive`,
      {
        method: 'POST',
        body: JSON.stringify({
          reason:
            'Question is no longer needed for the current recruitment cycle.',
        }),
      },
    );
    const archiveBody = await json(archiveResponse);
    assert.equal(archiveResponse.status, 200, JSON.stringify(archiveBody));
    assert.equal(archiveBody.data.archived, true);
    const archivedRecord = await pool.query(
      'SELECT deleted_at FROM questions WHERE id = $1',
      [questionId],
    );
    assert.ok(
      archivedRecord.rows[0]?.deleted_at,
      'Archiving soft-deletes the question without removing revision history.',
    );
    const archiveAudit = await pool.query(
      `SELECT summary->>'reason' AS reason FROM audit_events WHERE entity_type = 'QUESTION' AND entity_id = $1 AND action = 'QUESTION_ARCHIVED'`,
      [questionId],
    );
    assert.equal(
      archiveAudit.rows[0]?.reason,
      'Question is no longer needed for the current recruitment cycle.',
    );
    const bankAfterArchive = await requestAs(
      adminEmail,
      '/questions/bank?round=R0&tag=workflow-test',
    );
    assert.ok(
      !(await json(bankAfterArchive)).data.some(
        (item) => item.id === questionId,
      ),
    );

    const reopenR1 = await requestAs(adminEmail, '/admin/rounds/R1', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: true,
        mcqAnswerModes: ['single', 'multiple'],
        allowedTypes: ['MCQ'],
        eligibleSubdomainIds: [python.rows[0].id],
        minDurationSeconds: 120,
        maxDurationSeconds: 300,
        difficultyMarks: { EASY: 1, MEDIUM: 2, HARD: 3 },
        openAt: null,
        closeAt: null,
        timezone: 'Asia/Kolkata',
      }),
    });
    assert.equal(reopenR1.status, 200, JSON.stringify(await json(reopenR1)));
    const roundOneContent = {
      type: 'mcq',
      title: 'Round duration edit',
      prompt: 'The saved revision must remain within round duration bounds.',
      difficulty: 'MEDIUM',
      durationSeconds: 120,
      tags: [],
      options: optionIds.map((id) => ({ id, text: 'Choice' })),
      answerMode: 'single',
      correctOptionIds: [optionIds[0]],
      explanation: '',
    };
    const roundOneQuestionResponse = await requestAs(
      memberEmail,
      '/questions',
      {
        method: 'POST',
        body: JSON.stringify({
          round: 'r1',
          domainSlug: 'technical',
          subdomainSlug: 'python',
          content: roundOneContent,
        }),
      },
    );
    const roundOneQuestion = await json(roundOneQuestionResponse);
    assert.equal(
      roundOneQuestionResponse.status,
      201,
      JSON.stringify(roundOneQuestion),
    );
    const invalidDurationEdit = await requestAs(
      memberEmail,
      `/questions/${roundOneQuestion.data.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          round: 'r1',
          domainSlug: 'technical',
          subdomainSlug: 'python',
          content: { ...roundOneContent, durationSeconds: 60 },
          expectedVersion: 1,
        }),
      },
    );
    assert.equal(invalidDurationEdit.status, 422);
    assert.equal(
      (await json(invalidDurationEdit)).error.code,
      'DURATION_OUT_OF_RANGE',
    );

    // Two different people must approve, and nobody approves their own edit.
    const dualEmail = `dual-${suffix}@example.test`;
    const secondAdminEmail = `second-admin-${suffix}@example.test`;
    const dualId = await seedUser(
      dualEmail,
      'Lead And Admin',
      'DOMAIN_LEAD',
      'R0_GENERAL',
      technical.rows[0].id,
    );
    await seedUser(secondAdminEmail, 'Second Admin', 'MEMBER');
    for (const id of [dualId, sessions.get(secondAdminEmail).userId])
      await pool.query(
        "INSERT INTO role_assignments (user_id, role, scope) VALUES ($1, 'ADMIN', 'NONE')",
        [id],
      );
    const post = (email, path, body) =>
      requestAs(email, path, { method: 'POST', body: JSON.stringify(body) });
    const review = (email, id, stage, revisionId) =>
      post(email, `/questions/${id}/${stage}-review`, {
        expectedRevisionId: revisionId,
        decision: 'APPROVE',
      });
    const expectError = async (response, status, code) => {
      const body = await json(response);
      assert.equal(response.status, status, JSON.stringify(body));
      assert.equal(body.error.code, code);
    };
    const inQueue = async (email, id) =>
      (await json(await requestAs(email, '/questions/reviews'))).data.some(
        (item) => item.id === id,
      );
    const queueCount = async (email) =>
      (await json(await requestAs(email, '/dashboard/me'))).data
        .reviewQueueCount;
    const draftBody = { round: 'r0', domainSlug: 'technical', content };
    const shared = (
      await json(await post(scopedPeerEmail, '/questions', draftBody))
    ).data;
    assert.equal(
      (
        await post(scopedPeerEmail, `/questions/${shared.id}/submit`, {
          expectedVersion: 1,
        })
      ).status,
      200,
    );
    assert.equal(
      (await review(dualEmail, shared.id, 'lead', shared.revisionId)).status,
      200,
    );
    await expectError(
      await review(dualEmail, shared.id, 'admin', shared.revisionId),
      403,
      'SECOND_REVIEWER_REQUIRED',
    );
    assert.equal(await inQueue(dualEmail, shared.id), false);
    assert.equal(await inQueue(secondAdminEmail, shared.id), true);
    assert.equal(await queueCount(dualEmail), 0);
    assert.equal(await queueCount(secondAdminEmail), 1);
    assert.equal(
      (await review(secondAdminEmail, shared.id, 'admin', shared.revisionId))
        .status,
      200,
    );
    const correct = async (email, expectedVersion) => {
      const response = await requestAs(email, `/questions/${shared.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...draftBody, expectedVersion }),
      });
      const body = await json(response);
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.equal(
        (
          await post(email, `/questions/${shared.id}/submit`, {
            expectedVersion: body.data.version,
          })
        ).status,
        200,
      );
      return body.data;
    };
    const correction = await correct(dualEmail, 1);
    assert.equal(await inQueue(dualEmail, shared.id), false);
    // An assignment made before this rule existed must not get around it.
    await pool.query(
      `INSERT INTO review_assignments (question_id, revision_id, stage, reviewer_id, scope)
       VALUES ($1, $2, 'LEAD', $3, 'R0_GENERAL') ON CONFLICT DO NOTHING`,
      [shared.id, correction.revisionId, dualId],
    );
    await expectError(
      await review(dualEmail, shared.id, 'lead', correction.revisionId),
      403,
      'SELF_REVIEW_FORBIDDEN',
    );
    assert.equal(
      (await review(leadEmail, shared.id, 'lead', correction.revisionId))
        .status,
      200,
    );
    await expectError(
      await review(dualEmail, shared.id, 'admin', correction.revisionId),
      403,
      'SELF_REVIEW_FORBIDDEN',
    );
    assert.equal(await inQueue(dualEmail, shared.id), false);
    assert.equal(
      (
        await review(
          secondAdminEmail,
          shared.id,
          'admin',
          correction.revisionId,
        )
      ).status,
      200,
    );

    const privateDraft = (
      await json(await post(scopedPeerEmail, '/questions', draftBody))
    ).data;
    await expectError(
      await post(leadEmail, `/questions/${privateDraft.id}/archive`, {
        reason: 'Leads cannot archive drafts they cannot open.',
      }),
      404,
      'QUESTION_NOT_FOUND',
    );
    assert.equal(
      (
        await post(leadEmail, `/questions/${shared.id}/archive`, {
          reason: 'Leads can still archive published questions.',
        })
      ).status,
      200,
    );

    await expectError(
      await requestAs(memberEmail, '/questions', {
        method: 'POST',
        body: '{bad',
      }),
      400,
      'INVALID_REQUEST',
    );
    await expectError(
      await post(memberEmail, '/questions', {
        ...draftBody,
        content: { ...content, title: 'null\u0000byte' },
      }),
      400,
      'INVALID_REQUEST',
    );
    await expectError(
      await requestAs(adminEmail, '/questions/bank?search=%00'),
      400,
      'INVALID_REQUEST',
    );
    await expectError(
      await requestAs(memberEmail, '/questions/not-an-id', {
        method: 'DELETE',
      }),
      404,
      'QUESTION_NOT_FOUND',
    );

    const setEnabled = (enabled) =>
      requestAs(
        adminEmail,
        `/admin/users/${sessions.get(secondLeadEmail).userId}/status`,
        { method: 'PATCH', body: JSON.stringify({ enabled }) },
      );
    assert.equal((await setEnabled(false)).status, 200);
    assert.equal((await setEnabled(true)).status, 200);
    assert.equal(
      (await requestAs(secondLeadEmail, '/auth/me')).status,
      401,
      'Disabling an account must end its sessions for good.',
    );

    const burst = [];
    for (let batch = 0; batch < 7; batch += 1)
      burst.push(
        ...(await Promise.all(
          Array.from({ length: 10 }, () =>
            post(dualEmail, '/questions', draftBody),
          ),
        )),
      );
    assert.equal(burst.filter((item) => item.status === 201).length, 60);
    assert.equal(burst.filter((item) => item.status === 429).length, 10);

    // Adds a new current revision made by another user.
    const editAs = async (questionId, revisionId, editorId) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const edit = await client.query(
          `INSERT INTO question_revisions (question_id, revision_number, title, prompt_markdown, difficulty,
             duration_seconds, tags, candidate_payload, private_payload, editor_payload, edit_source, created_by)
           SELECT question_id, revision_number + 1, title, prompt_markdown, difficulty,
             duration_seconds, tags, candidate_payload, private_payload, editor_payload, 'ADMIN_CORRECTION', $2
           FROM question_revisions WHERE id = $1 RETURNING id`,
          [revisionId, editorId],
        );
        await client.query(
          `INSERT INTO question_options (id, revision_id, ordinal, text_markdown, is_correct)
           SELECT gen_random_uuid(), $2, ordinal, text_markdown, is_correct
           FROM question_options WHERE revision_id = $1`,
          [revisionId, edit.rows[0].id],
        );
        await client.query(
          'UPDATE questions SET current_revision_id = $2 WHERE id = $1',
          [questionId, edit.rows[0].id],
        );
        await client.query('COMMIT');
        return edit.rows[0].id;
      } finally {
        client.release();
      }
    };

    await test('lead-review visibility follows current role and scope', async () => {
      const otherDomain = await pool.query(
        "SELECT id FROM domains WHERE slug <> 'technical' AND id <> $1 LIMIT 1",
        [technical.rows[0].id],
      );
      const otherSubdomain = await pool.query(
        "SELECT id, domain_id FROM subdomains WHERE slug = 'frontend'",
      );
      const grant = (
        userId,
        role,
        scope,
        domainId = null,
        subdomainId = null,
      ) =>
        pool.query(
          'INSERT INTO role_assignments (user_id, role, scope, domain_id, subdomain_id) VALUES ($1, $2::user_role, $3::review_scope, $4, $5)',
          [userId, role, scope, domainId, subdomainId],
        );
      const seed = async (name, ...grants) => {
        const email = `vis-${name}-${suffix}@example.test`;
        const userId = await seedUser(email, `Visibility ${name}`, 'MEMBER');
        for (const [role, scope, domainId, subdomainId] of grants)
          await grant(userId, role, scope, domainId, subdomainId);
        return email;
      };
      const id = (email) => sessions.get(email).userId;
      const r0Scope = ['R0_GENERAL', technical.rows[0].id];
      const r1Scope = [
        'R1_SUBDOMAIN',
        python.rows[0].domain_id,
        python.rows[0].id,
      ];

      const author = await seed(
        'author',
        ['MEMBER', ...r0Scope],
        ['MEMBER', ...r1Scope],
      );
      const r0Lead = await seed('r0-lead', ['DOMAIN_LEAD', ...r0Scope]);
      const otherR0Lead = await seed('other-r0-lead', [
        'DOMAIN_LEAD',
        'R0_GENERAL',
        otherDomain.rows[0].id,
      ]);
      const r1Lead = await seed('r1-lead', ['DOMAIN_LEAD', ...r1Scope]);
      const otherR1Lead = await seed('other-r1-lead', [
        'DOMAIN_LEAD',
        'R1_SUBDOMAIN',
        otherSubdomain.rows[0].domain_id,
        otherSubdomain.rows[0].id,
      ]);
      const leadX = await seed(
        'lead-x',
        ['DOMAIN_LEAD', ...r0Scope],
        ['MEMBER', ...r0Scope],
      );
      const visAdmin = await seed('admin', ['ADMIN', 'NONE']);
      const community = await seed('community', ['COMMUNITY_LEAD', 'NONE']);
      // Members may hold a review scope without being a lead.
      const r0Member = await seed('r0-member', ['MEMBER', ...r0Scope]);
      const r1Member = await seed('r1-member', ['MEMBER', ...r1Scope]);

      const created = [];
      const pendingLead = async (email, round) => {
        const response = await post(email, '/questions', {
          round,
          domainSlug: 'technical',
          ...(round === 'r1' ? { subdomainSlug: 'python' } : {}),
          content: { ...content, durationSeconds: 120 },
        });
        const body = await json(response);
        assert.equal(response.status, 201, JSON.stringify(body));
        created.push(body.data.id);
        // Set the status directly so that no review_assignments row exists.
        await pool.query(
          "UPDATE questions SET status = 'PENDING_LEAD' WHERE id = $1",
          [body.data.id],
        );
        return body.data;
      };

      try {
        const r0 = (await pendingLead(author, 'r0')).id;
        const r1 = (await pendingLead(author, 'r1')).id;
        const authoredByX = (await pendingLead(leadX, 'r0')).id;
        const editedByX = await pendingLead(author, 'r0');
        // Revisions are immutable, so lead X's edit is a new current revision.
        await editAs(editedByX.id, editedByX.revisionId, id(leadX));
        const rows = await pool.query(
          'SELECT 1 FROM review_assignments WHERE question_id = ANY($1::uuid[])',
          [created],
        );
        assert.equal(rows.rowCount, 0);

        const expectations = [
          [r0Lead, [r0, authoredByX, editedByX.id]],
          [otherR0Lead, []],
          [r1Lead, [r1]],
          [otherR1Lead, []],
          [r0Member, []],
          [r1Member, []],
          [leadX, [r0]],
          [visAdmin, [r0, r1, authoredByX, editedByX.id]],
          [community, [r0, r1, authoredByX, editedByX.id]],
        ];
        for (const [email, visible] of expectations) {
          const queue = (
            await json(await requestAs(email, '/questions/reviews'))
          ).data.map((item) => item.id);
          assert.deepEqual(
            queue.filter((item) => created.includes(item)).sort(),
            [...visible].sort(),
            `queue of ${email}`,
          );
          assert.equal(
            await queueCount(email),
            queue.length,
            `dashboard count of ${email}`,
          );
        }
      } finally {
        // Admins see every PENDING_LEAD question, so leave none behind.
        await pool.query(
          'UPDATE questions SET deleted_at = now() WHERE id = ANY($1::uuid[])',
          [created],
        );
      }
    });

    await test('lead review and question open follow current role and scope', async () => {
      const otherDomain = await pool.query(
        "SELECT id FROM domains WHERE slug <> 'technical' LIMIT 1",
      );
      const seed = async (
        name,
        role,
        scope,
        domainId = null,
        subdomainId = null,
      ) => {
        const email = `gate-${name}-${suffix}@example.test`;
        const userId = await seedUser(email, `Gate ${name}`, 'MEMBER');
        await pool.query(
          'INSERT INTO role_assignments (user_id, role, scope, domain_id, subdomain_id) VALUES ($1, $2::user_role, $3::review_scope, $4, $5)',
          [userId, role, scope, domainId, subdomainId],
        );
        return email;
      };
      const id = (email) => sessions.get(email).userId;
      const technicalId = technical.rows[0].id;
      const author = await seed('author', 'MEMBER', 'R0_GENERAL', technicalId);
      await pool.query(
        "INSERT INTO role_assignments (user_id, role, scope, domain_id, subdomain_id) VALUES ($1, 'MEMBER', 'R1_SUBDOMAIN', $2, $3)",
        [id(author), python.rows[0].domain_id, python.rows[0].id],
      );
      // Every reviewer is created after the questions would have been routed.
      const lead = await seed('lead', 'DOMAIN_LEAD', 'R0_GENERAL', technicalId);
      const otherLead = await seed(
        'other-lead',
        'DOMAIN_LEAD',
        'R0_GENERAL',
        otherDomain.rows[0].id,
      );
      const gateAdmin = await seed('admin', 'ADMIN', 'NONE');
      const community = await seed('community', 'COMMUNITY_LEAD', 'NONE');

      const created = [];
      const pendingLead = async (email, round = 'r0') => {
        const response = await post(email, '/questions', {
          round,
          domainSlug: 'technical',
          ...(round === 'r1' ? { subdomainSlug: 'python' } : {}),
          content: { ...content, durationSeconds: 120 },
        });
        const body = await json(response);
        assert.equal(response.status, 201, JSON.stringify(body));
        created.push(body.data.id);
        // Set the status directly so that no review_assignments row exists.
        await pool.query(
          "UPDATE questions SET status = 'PENDING_LEAD' WHERE id = $1",
          [body.data.id],
        );
        return body.data;
      };
      const readStatuses = async (email, questionId) => [
        (await requestAs(email, `/questions/${questionId}`)).status,
        (await requestAs(email, `/questions/${questionId}/history`)).status,
      ];
      const approveLead = async (email, question) => {
        const response = await review(
          email,
          question.id,
          'lead',
          question.revisionId,
        );
        const body = await json(response);
        assert.equal(response.status, 200, JSON.stringify(body));
        assert.equal(body.data.status, 'PENDING_ADMIN');
        const record = await pool.query(
          'SELECT status FROM questions WHERE id = $1',
          [question.id],
        );
        assert.equal(record.rows[0].status, 'PENDING_ADMIN');
      };
      const refused = async (email, question) => {
        await expectError(
          await review(email, question.id, 'lead', question.revisionId),
          403,
          'REVIEW_SCOPE_FORBIDDEN',
        );
        assert.deepEqual(await readStatuses(email, question.id), [404, 404]);
      };

      try {
        const byLead = await pendingLead(author);
        const byAdmin = await pendingLead(author);
        const byCommunity = await pendingLead(author);
        const roundOne = await pendingLead(author, 'r1');
        const editedByLead = await pendingLead(author);
        const editedRevisionId = await editAs(
          editedByLead.id,
          editedByLead.revisionId,
          id(lead),
        );
        const rows = await pool.query(
          'SELECT 1 FROM review_assignments WHERE question_id = ANY($1::uuid[])',
          [created],
        );
        assert.equal(rows.rowCount, 0);

        assert.deepEqual(await readStatuses(lead, byLead.id), [200, 200]);
        await refused(otherLead, byLead);
        // An R0 lead has no access to an R1 question in the same domain.
        await refused(lead, roundOne);
        // The current editor can neither open nor review their own edit.
        await expectError(
          await review(lead, editedByLead.id, 'lead', editedRevisionId),
          403,
          'SELF_REVIEW_FORBIDDEN',
        );
        assert.deepEqual(await readStatuses(lead, editedByLead.id), [404, 404]);

        await approveLead(lead, byLead);
        assert.deepEqual(await readStatuses(lead, byLead.id), [404, 404]);

        for (const [email, question] of [
          [gateAdmin, byAdmin],
          [community, byCommunity],
        ]) {
          assert.deepEqual(await readStatuses(email, question.id), [200, 200]);
          await approveLead(email, question);
          await expectError(
            await review(email, question.id, 'admin', question.revisionId),
            403,
            'SECOND_REVIEWER_REQUIRED',
          );
        }
      } finally {
        // Admins see every PENDING_LEAD question, so leave none behind.
        await pool.query(
          'UPDATE questions SET deleted_at = now() WHERE id = ANY($1::uuid[])',
          [created],
        );
      }
    });
    await test('lead coverage follows role grants and submission writes no lead rows', async () => {
      // A fresh domain so that no lead seeded elsewhere covers it.
      const slug = `coverage-${randomUUID()}`;
      const domain = await pool.query(
        "INSERT INTO domains (slug, name, category) VALUES ($1, 'Coverage Gap', 'TECHNICAL') RETURNING id",
        [slug],
      );
      const domainId = domain.rows[0].id;
      const seed = async (name, role) => {
        const email = `coverage-${name}-${suffix}@example.test`;
        const userId = await seedUser(email, `Coverage ${name}`, 'MEMBER');
        await pool.query(
          "INSERT INTO role_assignments (user_id, role, scope, domain_id) VALUES ($1, $2::user_role, 'R0_GENERAL', $3)",
          [userId, role, domainId],
        );
        return email;
      };
      const author = await seed('author', 'MEMBER');

      // Round 1 subdomains in the same domain, each with its own coverage.
      const subdomain = async (name) => {
        const inserted = await pool.query(
          'INSERT INTO subdomains (domain_id, slug, name) VALUES ($1, $2, $2) RETURNING id',
          [domainId, `${name}-${slug}`],
        );
        const subdomainId = inserted.rows[0].id;
        await pool.query(
          "INSERT INTO round_subdomains (round_id, subdomain_id) SELECT id, $1 FROM rounds WHERE code = 'R1'",
          [subdomainId],
        );
        return { id: subdomainId, slug: `${name}-${slug}` };
      };
      const grantR1 = (email, role, target) =>
        pool.query(
          "INSERT INTO role_assignments (user_id, role, scope, domain_id, subdomain_id) VALUES ($1, $2::user_role, 'R1_SUBDOMAIN', $3, $4)",
          [sessions.get(email).userId, role, domainId, target.id],
        );
      // Submissions need a Round 1 policy.
      await pool.query(
        "DELETE FROM contribution_policies WHERE scope_type = 'ROUND' AND round_id = (SELECT id FROM rounds WHERE code = 'R1')",
      );
      await pool.query(
        `INSERT INTO contribution_policies
           (round_id, scope_type, timezone, min_count, counting_rule, late_submission_rule, revision_after_deadline_rule, created_by)
         SELECT id, 'ROUND', 'UTC', 0, 'SUBMITTED', 'CLOSE', 'ALLOW', $1 FROM rounds WHERE code = 'R1'`,
        [adminUserId],
      );
      const covered1 = await subdomain('covered');
      const gap1 = await subdomain('gap');
      const solo1 = await subdomain('solo');
      for (const target of [covered1, gap1, solo1])
        await grantR1(author, 'MEMBER', target);

      const created = [];
      const submit = async (target) => {
        const draft = await post(author, '/questions', {
          round: target ? 'r1' : 'r0',
          domainSlug: slug,
          ...(target ? { subdomainSlug: target.slug } : {}),
          content: { ...content, durationSeconds: 120 },
        });
        const draftBody = await json(draft);
        assert.equal(draft.status, 201, JSON.stringify(draftBody));
        const { id, revisionId } = draftBody.data;
        created.push(id);
        const response = await post(author, `/questions/${id}/submit`, {
          expectedVersion: 1,
        });
        const body = await json(response);
        assert.equal(response.status, 200, JSON.stringify(body));
        const record = await pool.query(
          'SELECT status FROM questions WHERE id = $1',
          [id],
        );
        assert.equal(record.rows[0].status, 'PENDING_LEAD');
        return { id, revisionId, routingIssue: body.data.routingIssue };
      };
      const issueIds = async () => {
        const response = await requestAs(
          adminEmail,
          '/questions/admin/routing-issues',
        );
        assert.equal(response.status, 200);
        return (await json(response)).data.map((item) => item.id);
      };
      const withoutLead = async () =>
        (await json(await requestAs(adminEmail, '/admin/dashboard'))).data
          .questionsWithoutLead;
      const leadRows = async (questionId) =>
        (
          await pool.query(
            "SELECT count(*)::int AS count FROM review_assignments WHERE question_id = $1 AND stage = 'LEAD'",
            [questionId],
          )
        ).rows[0].count;

      try {
        const before = await withoutLead();
        const uncovered = await submit();
        assert.equal(uncovered.routingIssue, true);
        assert.ok((await issueIds()).includes(uncovered.id));
        assert.equal(await withoutLead(), before + 1);

        // A disabled lead is no coverage.
        const lead = await seed('lead', 'DOMAIN_LEAD');
        const setEnabled = (enabled) =>
          pool.query('UPDATE users SET enabled = $2 WHERE id = $1', [
            sessions.get(lead).userId,
            enabled,
          ]);
        await setEnabled(false);
        assert.ok((await issueIds()).includes(uncovered.id));
        await setEnabled(true);
        assert.ok(!(await issueIds()).includes(uncovered.id));
        assert.equal(await withoutLead(), before);

        const covered = await submit();
        assert.equal(covered.routingIssue, false);
        assert.ok(!(await issueIds()).includes(covered.id));
        assert.equal(await withoutLead(), before);
        assert.equal(await leadRows(covered.id), 0);
        assert.equal(await leadRows(uncovered.id), 0);

        // The domain has an R0 lead, which does not cover Round 1.
        const gap = await submit(gap1);
        assert.equal(gap.routingIssue, true);
        assert.ok((await issueIds()).includes(gap.id));
        assert.equal(await withoutLead(), before + 1);

        const r1Lead = await seed('r1-lead', 'MEMBER');
        await grantR1(r1Lead, 'DOMAIN_LEAD', covered1);
        const roundOne = await submit(covered1);
        assert.equal(roundOne.routingIssue, false);
        assert.ok(!(await issueIds()).includes(roundOne.id));
        assert.equal(await withoutLead(), before + 1);
        assert.equal(await leadRows(roundOne.id), 0);

        // A lead cannot review their own question, so it is not covered.
        await grantR1(author, 'DOMAIN_LEAD', solo1);
        const own = await submit(solo1);
        assert.equal(own.routingIssue, true, 'author is the only lead');
        assert.ok((await issueIds()).includes(own.id));
        assert.equal(await withoutLead(), before + 2);

        // The same applies to the editor of the current revision.
        await editAs(
          roundOne.id,
          roundOne.revisionId,
          sessions.get(r1Lead).userId,
        );
        assert.ok((await issueIds()).includes(roundOne.id));
        assert.equal(await withoutLead(), before + 3);

        await expectError(
          await post(
            adminEmail,
            `/questions/admin/routing-issues/${uncovered.id}/assign`,
            {
              expectedRevisionId: uncovered.revisionId,
              reason: 'Assigning one question is retired.',
            },
          ),
          410,
          'ROUTING_ASSIGN_RETIRED',
        );
      } finally {
        await pool.query(
          'UPDATE questions SET deleted_at = now() WHERE id = ANY($1::uuid[])',
          [created],
        );
        await pool.query(
          'UPDATE subdomains SET enabled = false WHERE domain_id = $1',
          [domainId],
        );
        await pool.query('UPDATE domains SET enabled = false WHERE id = $1', [
          domainId,
        ]);
      }
    });
    // A fresh R0 domain with its own author, for routing-issue checks.
    const routingScope = async (name) => {
      const slug = `${name}-${randomUUID()}`;
      const inserted = await pool.query(
        "INSERT INTO domains (slug, name, category) VALUES ($1, 'Routing Check', 'TECHNICAL') RETURNING id",
        [slug],
      );
      const domainId = inserted.rows[0].id;
      const seed = async (who, role, host = 'example.test') => {
        const email = `${name}-${who}-${suffix}@${host}`;
        const userId = await seedUser(email, `${name} ${who}`, 'MEMBER');
        await pool.query(
          "INSERT INTO role_assignments (user_id, role, scope, domain_id) VALUES ($1, $2::user_role, 'R0_GENERAL', $3)",
          [userId, role, domainId],
        );
        return email;
      };
      const author = await seed('author', 'MEMBER');
      const created = [];
      const submit = async () => {
        const draft = await post(author, '/questions', {
          round: 'r0',
          domainSlug: slug,
          content: { ...content, durationSeconds: 120 },
        });
        const draftBody = await json(draft);
        assert.equal(draft.status, 201, JSON.stringify(draftBody));
        const { id } = draftBody.data;
        created.push(id);
        const response = await post(author, `/questions/${id}/submit`, {
          expectedVersion: 1,
        });
        const body = await json(response);
        assert.equal(response.status, 200, JSON.stringify(body));
        return { id, routingIssue: body.data.routingIssue };
      };
      const cleanUp = async () => {
        await pool.query(
          'UPDATE questions SET deleted_at = now() WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
          [created],
        );
        await pool.query('UPDATE domains SET enabled = false WHERE id = $1', [
          domainId,
        ]);
      };
      return { seed, submit, cleanUp };
    };
    const listed = async (id) => {
      const response = await requestAs(
        adminEmail,
        '/questions/admin/routing-issues',
      );
      assert.equal(response.status, 200);
      return (await json(response)).data.some((item) => item.id === id);
    };
    const uncoveredCount = async () =>
      (await json(await requestAs(adminEmail, '/admin/dashboard'))).data
        .questionsWithoutLead;

    await test('archived questions are not routing issues', async () => {
      const scope = await routingScope('archived');
      try {
        const before = await uncoveredCount();
        const question = await scope.submit();
        assert.equal(await listed(question.id), true);
        assert.equal(await uncoveredCount(), before + 1);
        const archived = await post(
          adminEmail,
          `/questions/${question.id}/archive`,
          { reason: 'Withdrawn while waiting for a lead.' },
        );
        assert.equal(archived.status, 200);
        assert.equal(await listed(question.id), false, 'archived is listed');
        assert.equal(await uncoveredCount(), before);
      } finally {
        await scope.cleanUp();
      }
    });

    await test('a lead who cannot sign in gives no coverage', async () => {
      const scope = await routingScope('signin');
      const disallow = (email) =>
        pool.query(
          'UPDATE membership_allowlist SET enabled = false WHERE email = $1',
          [email],
        );
      try {
        // Outside the allowed domains, so only the allowlist lets them in.
        const lead = await scope.seed('lead', 'DOMAIN_LEAD', 'outside.test');
        const before = await uncoveredCount();
        const question = await scope.submit();
        assert.equal(question.routingIssue, false);
        assert.equal(await listed(question.id), false);

        await disallow(lead);
        assert.equal((await requestAs(lead, '/auth/me')).status, 401);
        assert.equal(await listed(question.id), true, 'gap is not listed');
        assert.equal(await uncoveredCount(), before + 1);
        assert.equal((await scope.submit()).routingIssue, true);

        // An allowed email domain is enough without an allowlist entry.
        const domainLead = await scope.seed('domain-lead', 'DOMAIN_LEAD');
        await disallow(domainLead);
        assert.equal((await requestAs(domainLead, '/auth/me')).status, 200);
        assert.equal(await listed(question.id), false);
        assert.equal(await uncoveredCount(), before);
      } finally {
        await scope.cleanUp();
      }
    });

    await test('the Recruitment sync sends every field an author can set', async () => {
      const slug = `sync-${randomUUID()}`;
      const domain = await pool.query(
        "INSERT INTO domains (slug, name, category) VALUES ($1, 'Sync Check', 'TECHNICAL') RETURNING id",
        [slug],
      );
      const domainId = domain.rows[0].id;
      const target = `target-${domainId}`;
      await pool.query(
        "INSERT INTO recruitment_catalog_cache (object_type, target_id, slug, name) VALUES ('DOMAIN', $1, $2, 'Sync Check')",
        [target, slug],
      );
      await pool.query(
        "INSERT INTO recruitment_catalog_mappings (object_type, questiondesk_id, recruitment_id, target_label, created_by) VALUES ('DOMAIN', $1, $2, 'Sync Check', $3)",
        [domainId, target, adminUserId],
      );
      const round = await pool.query(
        "SELECT difficulty_marks FROM rounds WHERE code = 'R0'",
      );
      const picture = (name, mediaType) => ({
        url: `https://i.ibb.co/sync/${name}`,
        altText: `Picture ${name}`,
        mediaType,
        byteSize: 1024,
      });
      const sent = ({ url, altText, mediaType }) => ({
        url,
        alt_text: altText,
        media_type: mediaType,
      });
      const questionImage = picture('question.png', 'image/png');
      const optionImage = picture('option.webp', 'image/webp');
      const optionIds = Array.from({ length: 4 }, () => randomUUID());
      try {
        await pool.query(
          `UPDATE rounds SET difficulty_marks = '{"EASY": 1, "MEDIUM": 3, "HARD": 5}' WHERE code = 'R0'`,
        );
        const created = await post(adminEmail, '/questions', {
          round: 'r0',
          domainSlug: slug,
          content: {
            type: 'mcq',
            title: 'Everything set',
            prompt: 'What does this print?',
            difficulty: 'MEDIUM',
            durationSeconds: 75,
            tags: ['python', 'lists'],
            source: 'Club notes',
            image: questionImage,
            codeBlock: { language: 'Python', code: 'print(1)\n' },
            answerMode: 'multiple',
            options: [
              { id: optionIds[0], text: '`1`' },
              { id: optionIds[1], text: 'See picture', image: optionImage },
              { id: optionIds[2], text: '', image: optionImage },
              { id: optionIds[3], text: '4' },
            ],
            correctOptionIds: [optionIds[0], optionIds[2]],
            explanation: 'Because.',
          },
        });
        const body = await json(created);
        assert.equal(created.status, 201, JSON.stringify(body));
        const { id } = body.data;
        await pool.query(
          "UPDATE questions SET status = 'APPROVED', published_revision_id = current_revision_id WHERE id = $1",
          [id],
        );
        const selection = await loadRecruitmentImportSelection(pool, {
          rounds: ['R0'],
          questionIds: [id],
          limit: 100,
        });
        assert.deepEqual(selection.excluded, []);
        const [item] = selection.items;
        const { options, ...answer } = item.content;
        assert.deepEqual(
          { ...item, content: answer },
          {
            source_question_id: id,
            source_revision_id: body.data.revisionId,
            round: 'R0',
            domain: {
              source_id: domainId,
              slug,
              name: 'Sync Check',
              target_id: target,
            },
            subdomain: null,
            type: 'MCQ',
            title: 'Everything set',
            prompt_markdown:
              'What does this print?\n\n```python\nprint(1)\n```',
            duration_seconds: 75,
            difficulty: 'MEDIUM',
            max_marks: 3,
            question_image: sent(questionImage),
            tags: ['python', 'lists'],
            source_reference: 'Club notes',
            content: { answer_mode: 'multiple', explanation: 'Because.' },
          },
        );
        assert.deepEqual(
          options.map(({ source_option_id: _, ...option }) => option),
          [
            ['`1`', null, true],
            ['See picture', sent(optionImage), false],
            ['', sent(optionImage), true],
            ['4', null, false],
          ].map(([text_markdown, image, is_correct], index) => ({
            ordinal: index + 1,
            text_markdown,
            image,
            is_correct,
          })),
        );
      } finally {
        await pool.query(
          "UPDATE rounds SET difficulty_marks = $1 WHERE code = 'R0'",
          [round.rows[0].difficulty_marks],
        );
        await pool.query('UPDATE domains SET enabled = false WHERE id = $1', [
          domainId,
        ]);
      }
    });
  } finally {
    if (server.exitCode === null) {
      server.kill('SIGTERM');
      await Promise.race([
        new Promise((resolve) => server.once('exit', resolve)),
        delay(5_000).then(() => server.kill('SIGKILL')),
      ]);
    }
    await pool.end();
  }
});
