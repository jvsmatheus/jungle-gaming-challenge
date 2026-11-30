export interface ReceiveInboxProps {
  messageId: string;
  consumerName: string;
  payloadHash: string;
  receivedAt: Date;
}

export interface InboxMessageState extends ReceiveInboxProps {
  processedAt?: Date;
}

export class InboxMessage {
  private constructor(
    public readonly messageId: string,
    public readonly consumerName: string,
    public readonly payloadHash: string,
    private readonly receivedTimestamp: number,
    private processedTimestamp?: number,
  ) {}

  static receive(props: ReceiveInboxProps): InboxMessage {
    if (!props.messageId || !props.consumerName || !props.payloadHash) {
      throw new Error("Identidade da mensagem inválida");
    }
    return InboxMessage.rehydrate(props);
  }

  static rehydrate(state: InboxMessageState): InboxMessage {
    return new InboxMessage(state.messageId, state.consumerName, state.payloadHash,
      state.receivedAt.getTime(), state.processedAt?.getTime());
  }

  get receivedAt(): Date { return new Date(this.receivedTimestamp); }
  get processedAt(): Date | undefined {
    return this.processedTimestamp === undefined ? undefined : new Date(this.processedTimestamp);
  }
  isProcessed(): boolean { return this.processedTimestamp !== undefined; }
  matchesPayload(hash: string): boolean { return this.payloadHash === hash; }

  markProcessed(at: Date): void {
    if (this.isProcessed()) throw new Error("Mensagem já processada");
    this.processedTimestamp = at.getTime();
  }
}
