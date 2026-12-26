export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

interface Logger {
  info(obj: object, msg?: string): void;
}

/**
 * Development mailer: writes the message to the log instead of sending it, and keeps it in `outbox`
 * so tests (and a future dev inbox page) can read it. The real provider adapter replaces this.
 */
export class ConsoleMailer implements Mailer {
  readonly outbox: MailMessage[] = [];

  constructor(
    private readonly from: string,
    private readonly logger: Logger,
  ) {}

  async send(message: MailMessage): Promise<void> {
    this.outbox.push(message);
    this.logger.info({ mail: { from: this.from, to: message.to, subject: message.subject, text: message.text, attachments: message.attachments?.map((a) => a.filename) } }, 'mail (console driver, not sent)');
  }
}
