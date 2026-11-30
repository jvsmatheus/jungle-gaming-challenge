export interface EventContext {
  eventId: string;
  correlationId: string;
  causationId?: string;
  occurredAt: Date;
}

export interface IntegrationEventProps<T> extends EventContext {
  aggregateId: string;
  data: T;
}

// Clona o JSON para não manter referências mutáveis ao objeto de origem.
function freezeJson<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
  return value;
}

export function immutableJson<T>(value: T): T {
  return freezeJson(JSON.parse(JSON.stringify(value)) as T);
}

export abstract class IntegrationEvent<T> {
  abstract readonly eventType: string;
  abstract readonly version: number;
  readonly eventId: string;
  readonly aggregateId: string;
  readonly correlationId: string;
  readonly causationId?: string;
  readonly data: Readonly<T>;
  private readonly timestamp: number;

  protected constructor(props: IntegrationEventProps<T>) {
    this.eventId = props.eventId;
    this.aggregateId = props.aggregateId;
    this.correlationId = props.correlationId;
    this.causationId = props.causationId;
    this.timestamp = props.occurredAt.getTime();
    this.data = immutableJson(props.data);
  }

  get occurredAt(): Date { return new Date(this.timestamp); }

  toJSON() {
    return {
      eventId: this.eventId, eventType: this.eventType, aggregateId: this.aggregateId,
      correlationId: this.correlationId, causationId: this.causationId,
      occurredAt: this.occurredAt.toISOString(), version: this.version, data: this.data,
    };
  }
}
