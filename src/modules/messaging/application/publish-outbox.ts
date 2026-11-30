import type { UnitOfWork } from "../../../shared/application/unit-of-work";
import type { OutboxMessage, RetryPolicy } from "../domain/outbox-message";

export interface EventPublisher {
  publish(message: OutboxMessage): Promise<void>;
}

export class PublishOutbox {
  constructor(private readonly uow: UnitOfWork, private readonly publisher: EventPublisher,
    private readonly batchSize: number, private readonly retry: RetryPolicy, private readonly onFailure: (message: OutboxMessage) => void = () => {}) {}

  runBatch(): Promise<number> {
    return this.uow.execute(async repos => {
      const messages = await repos.outbox.lockDue(new Date(), this.batchSize);
      for (const message of messages) {
        try {
          await this.publisher.publish(message);
        } catch {
          message.scheduleRetry(new Date(), this.retry);
          await repos.outbox.update(message);
          this.onFailure(message);
          continue;
        }
        // A publicação confirmada só é marcada após a resposta do SQS.
        message.markPublished(new Date());
        await repos.outbox.update(message);
      }
      return messages.length;
    });
  }
}
