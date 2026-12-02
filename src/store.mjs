import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { digest, Problem, parseDraft } from './domain.mjs';

export class Store {
  constructor(path) {
    if (path !== ':memory:')
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS enquiries (id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, hash TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)));
      CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, enquiry_id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL, details TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_enquiry ON events(enquiry_id, seq);`);
  }
  close() {
    this.db.close();
  }
  transaction(action) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  get(id) {
    const row = this.db
      .prepare('SELECT data FROM enquiries WHERE id=?')
      .get(id);
    if (!row) throw new Problem(404, 'Enquiry not found.');
    return JSON.parse(row.data);
  }
  write(row) {
    this.db
      .prepare('UPDATE enquiries SET data=? WHERE id=?')
      .run(JSON.stringify(row), row.id);
  }
  event(id, kind, message, details = {}, now = Date.now()) {
    this.db
      .prepare(
        'INSERT INTO events(enquiry_id,at,kind,message,details) VALUES(?,?,?,?,?)',
      )
      .run(id, now, kind, message, JSON.stringify(details));
  }
  submit(input, budgetUsd, now = Date.now()) {
    return this.transaction(() => {
      const existing = this.db
        .prepare('SELECT id,hash FROM enquiries WHERE request_key=?')
        .get(input.key);
      if (existing) {
        if (existing.hash !== digest(input))
          throw new Problem(
            409,
            'This key already belongs to a different enquiry. Use a new key.',
          );
        this.event(
          existing.id,
          'duplicate',
          'Repeated enquiry returned the existing run.',
          {},
          now,
        );
        return { enquiry: this.get(existing.id), replayed: true };
      }
      const row = {
        id: randomUUID(),
        key: input.key,
        input,
        status: 'queued',
        stage: 'crm',
        revision: 0,
        draft: null,
        approval: null,
        crmId: null,
        messageId: null,
        onboardingId: null,
        attempts: 0,
        nextAt: now,
        lease: null,
        leaseUntil: 0,
        createdAt: now,
        updatedAt: now,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
        budgetUsd,
        lastError: null,
      };
      this.db
        .prepare(
          'INSERT INTO enquiries(id,request_key,hash,data) VALUES(?,?,?,?)',
        )
        .run(row.id, row.key, digest(input), JSON.stringify(row));
      this.event(row.id, 'received', 'Enquiry saved and queued.', {}, now);
      return { enquiry: row, replayed: false };
    });
  }
  list() {
    return this.db
      .prepare(
        "SELECT data FROM enquiries ORDER BY json_extract(data,'$.createdAt') DESC",
      )
      .all()
      .map((r) => JSON.parse(r.data));
  }
  detail(id) {
    return {
      ...this.get(id),
      events: this.db
        .prepare(
          'SELECT seq,at,kind,message,details FROM events WHERE enquiry_id=? ORDER BY seq',
        )
        .all(id)
        .map((e) => ({ ...e, details: JSON.parse(e.details) })),
    };
  }
  claim(now = Date.now()) {
    return this.transaction(() => {
      const row = this.list()
        .reverse()
        .find(
          (r) =>
            (['queued', 'retry_wait'].includes(r.status) && r.nextAt <= now) ||
            (r.status === 'processing' && r.leaseUntil <= now),
        );
      if (!row) return null;
      const recovered = row.status === 'processing';
      row.status = 'processing';
      row.lease = randomUUID();
      row.leaseUntil = now + 30_000;
      row.attempts++;
      row.updatedAt = now;
      this.write(row);
      this.event(
        row.id,
        recovered ? 'recovered' : 'started',
        recovered
          ? 'Resumed a run after its worker lease expired.'
          : `Started ${row.stage}.`,
        { stage: row.stage, attempt: row.attempts },
        now,
      );
      return row;
    });
  }
  owned(id, lease, action, now = Date.now()) {
    return this.transaction(() => {
      const row = this.get(id);
      if (row.lease !== lease || row.status !== 'processing')
        throw new Problem(409, 'Another worker owns this run.');
      action(row);
      row.updatedAt = now;
      this.write(row);
      return row;
    });
  }
  usage(id, lease, usage, cost, now = Date.now()) {
    return this.owned(
      id,
      lease,
      (row) => {
        row.inputTokens += usage.inputTokens;
        row.outputTokens += usage.outputTokens;
        row.estimatedCostUsd += cost;
        this.event(
          id,
          'model_usage',
          'Recorded model usage and configured cost estimate.',
          { ...usage, estimatedCostUsd: cost },
          now,
        );
      },
      now,
    );
  }
  advance(id, lease, patch, message, now = Date.now()) {
    return this.owned(
      id,
      lease,
      (row) => {
        Object.assign(row, patch, {
          attempts: 0,
          nextAt: now,
          lease: null,
          leaseUntil: 0,
          lastError: null,
        });
        this.event(
          id,
          'advanced',
          message,
          { stage: row.stage, status: row.status },
          now,
        );
      },
      now,
    );
  }
  fail(id, lease, failure, { maxAttempts, retryBaseMs }, now = Date.now()) {
    return this.owned(
      id,
      lease,
      (row) => {
        const retry = failure.temporary && row.attempts < maxAttempts;
        row.status = retry ? 'retry_wait' : 'needs_review';
        row.lastError = failure.message;
        row.nextAt =
          now +
          Math.min(
            30_000,
            Math.max(
              failure.retryAfterMs,
              retryBaseMs * 2 ** (row.attempts - 1),
            ),
          );
        row.lease = null;
        row.leaseUntil = 0;
        this.event(
          id,
          retry ? 'retry_scheduled' : 'review_required',
          failure.message,
          {
            stage: row.stage,
            attempt: row.attempts,
            ...(retry ? { retryAt: row.nextAt } : {}),
          },
          now,
        );
      },
      now,
    );
  }
  saveDraft(id, revision, draft, now = Date.now()) {
    const clean = parseDraft(draft);
    return this.transaction(() => {
      const row = this.get(id);
      if (!(
        row.status === 'awaiting_approval' ||
        (row.status === 'needs_review' && row.stage === 'draft')
      ))
        throw new Problem(
          409,
          'This enquiry is not waiting for a draft review.',
        );
      if (row.revision !== revision)
        throw new Problem(
          409,
          'The draft changed. Reload before saving or approving.',
        );
      row.draft = clean;
      row.revision++;
      row.approval = null;
      row.status = 'awaiting_approval';
      row.lastError = null;
      row.updatedAt = now;
      this.write(row);
      this.event(
        id,
        'draft_edited',
        'A person saved a revised draft. Approval is required.',
        { revision: row.revision },
        now,
      );
      return row;
    });
  }
  decide(id, revision, decision, now = Date.now()) {
    if (!['approve', 'reject'].includes(decision))
      throw new Problem(400, 'Choose approve or reject.');
    return this.transaction(() => {
      const row = this.get(id);
      if (
        row.approval &&
        row.approval.revision === revision &&
        decision === 'approve'
      )
        return row;
      if (
        row.status === 'rejected' &&
        decision === 'reject' &&
        row.revision === revision
      )
        return row;
      if (
        row.status !== 'awaiting_approval' ||
        row.revision !== revision ||
        !row.draft
      )
        throw new Problem(
          409,
          'The draft changed or is no longer waiting for approval. Reload it first.',
        );
      row.status = decision === 'approve' ? 'queued' : 'rejected';
      if (decision === 'approve') {
        row.approval = { revision, hash: digest(row.draft), at: now };
        row.stage = 'delivery';
      }
      row.attempts = 0;
      row.nextAt = now;
      row.updatedAt = now;
      this.write(row);
      this.event(
        id,
        decision === 'approve' ? 'approved' : 'rejected',
        decision === 'approve'
          ? 'Approved this exact draft for the local test inbox.'
          : 'Rejected. No follow-up will be delivered.',
        { revision },
        now,
      );
      return row;
    });
  }
  requeue(id, now = Date.now()) {
    return this.transaction(() => {
      const row = this.get(id);
      if (row.status !== 'needs_review')
        throw new Problem(409, 'Only runs in the review queue can be retried.');
      row.status = 'queued';
      row.attempts = 0;
      row.nextAt = now;
      row.updatedAt = now;
      row.lastError = null;
      this.write(row);
      this.event(
        id,
        'manual_retry',
        'A person queued the failed step again.',
        { stage: row.stage },
        now,
      );
      return row;
    });
  }
}
