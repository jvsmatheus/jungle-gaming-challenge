import { IntegrationEvent, immutableJson } from "../../../shared/domain/integration-event";

export interface OutboxMessageState {
  id: string;
  aggregateId: string;
  eventType: string;
  payload: Readonly<Record<string, unknown>>;
  occurredAt: Date;
  attempts: number;
  nextAttemptAt?: Date;
  publishedAt?: Date;
}

export interface RetryPolicy {
  baseMs: number;
  maxMs: number;
}

export class OutboxMessage {
  private constructor(
    public readonly id: string,
    public readonly aggregateId: string,
    public readonly eventType: string,
    public readonly payload: Readonly<Record<string, unknown>>,
    private readonly occurredTimestamp: number,
    private _attempts: number,
    private nextTimestamp?: number,
    private publishedTimestamp?: number,
  ) {}

  static enqueue(event: IntegrationEvent<unknown>): OutboxMessage {
    return OutboxMessage.rehydrate({
      id: event.eventId, aggregateId: event.aggregateId, eventType: event.eventType,
      payload: event.toJSON(), occurredAt: event.occurredAt, attempts: 0,
    });
  }

  static rehydrate(state: OutboxMessageState): OutboxMessage {
    return new OutboxMessage(state.id, state.aggregateId, state.eventType,
      immutableJson(state.payload), state.occurredAt.getTime(), state.attempts,
      state.nextAttemptAt?.getTime(), state.publishedAt?.getTime());
  }

  get occurredAt(): Date { return new Date(this.occurredTimestamp); }
  get attempts(): number { return this._attempts; }
  get nextAttemptAt(): Date | undefined {
    return this.nextTimestamp === undefined ? undefined : new Date(this.nextTimestamp);
  }
  get publishedAt(): Date | undefined {
    return this.publishedTimestamp === undefined ? undefined : new Date(this.publishedTimestamp);
  }

  isPending(): boolean { return this.publishedTimestamp === undefined; }
  isDue(now: Date): boolean {
    return this.isPending() && (this.nextTimestamp === undefined || this.nextTimestamp <= now.getTime());
  }

  markPublished(at: Date): void {
    if (!this.isPending()) throw new Error("Evento já publicado");
    this.publishedTimestamp = at.getTime();
    this.nextTimestamp = undefined;
  }

  scheduleRetry(now: Date, policy: RetryPolicy, random: () => number = Math.random): void {
    if (!this.isPending()) throw new Error("Evento já publicado");
    if (!Number.isSafeInteger(policy.baseMs) || !Number.isSafeInteger(policy.maxMs) ||
        policy.baseMs <= 0 || policy.maxMs < policy.baseMs) {
      throw new Error("Política de retry inválida");
    }
    const sample = random();
    if (!Number.isFinite(sample) || sample < 0 || sample >= 1) throw new Error("Jitter inválido");
    const maximum = Math.min(policy.maxMs, policy.baseMs * 2 ** Math.min(this._attempts, 53));
    this._attempts++;
    this.nextTimestamp = now.getTime() + Math.floor(sample * maximum);
  }
}
