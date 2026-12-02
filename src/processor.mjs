import {
  digest,
  estimateCost,
  followup,
  ProviderFailure,
  validateExtraction,
} from './domain.mjs';

export class Processor {
  constructor(
    store,
    providers,
    { maxAttempts = 3, retryBaseMs = 1000, now = Date.now } = {},
  ) {
    this.store = store;
    this.providers = providers;
    this.options = { maxAttempts, retryBaseMs };
    this.now = now;
  }
  async tick(limit = 8) {
    let processed = 0;
    for (; processed < limit; processed++) {
      const row = this.store.claim(this.now());
      if (!row) break;
      try {
        await this.step(row);
      } catch (error) {
        if (error?.status === 409) continue;
        const failure =
          error instanceof ProviderFailure
            ? error
            : new ProviderFailure(
                'This step stopped unexpectedly. Inspect the service logs before retrying.',
              );
        this.store.fail(row.id, row.lease, failure, this.options, this.now());
      }
    }
    return { processed };
  }
  async step(row) {
    const advance = (patch, message) =>
      this.store.advance(row.id, row.lease, patch, message, this.now());
    switch (row.stage) {
      case 'crm': {
        const crmId = await this.providers.crm(row);
        return advance(
          { crmId, stage: 'draft', status: 'queued' },
          'Saved one CRM enquiry.',
        );
      }
      case 'draft': {
        if (
          row.estimatedCostUsd + this.providers.modelReserve(row.input.notes) >
          row.budgetUsd
        )
          throw new ProviderFailure(
            'The model budget would be exceeded. Write a reviewed draft manually or change the deployment budget.',
          );
        const result = await this.providers.draft(row);
        const cost = estimateCost(result.usage, this.providers.rates);
        const updated = this.store.usage(
          row.id,
          row.lease,
          result.usage,
          cost,
          this.now(),
        );
        if (updated.estimatedCostUsd > row.budgetUsd)
          throw new ProviderFailure(
            'The reported model usage exceeded the budget. Review this run.',
          );
        const extraction = validateExtraction(result.content, row.input.notes);
        return advance(
          {
            draft: followup(row.input.name, extraction),
            extraction,
            revision: row.revision + 1,
            status: 'awaiting_approval',
          },
          'Draft prepared. A person must approve it before delivery.',
        );
      }
      case 'delivery': {
        if (
          !row.approval ||
          row.approval.revision !== row.revision ||
          row.approval.hash !== digest(row.draft)
        )
          throw new ProviderFailure(
            'The message does not match an approved draft. It was not delivered.',
          );
        const messageId = await this.providers.deliver(row);
        return advance(
          { messageId, stage: 'onboarding', status: 'queued' },
          'Delivered the approved draft to the local test inbox.',
        );
      }
      case 'onboarding': {
        const onboardingId = await this.providers.onboard(row);
        return advance(
          { onboardingId, status: 'completed' },
          'Created one internal onboarding task.',
        );
      }
      default:
        throw new ProviderFailure('Unknown workflow stage. Review this run.');
    }
  }
}
