import { Logger, ServiceUnavailableException } from '@nestjs/common';
import pg, { type PoolClient, type PoolConfig } from 'pg';

type Release = (error?: Error | boolean) => void;
type ConnectCallback = (
  error: Error | undefined,
  client: PoolClient | undefined,
  release: Release,
) => void;

/** PostgreSQL "too_many_connections": the server, database or user has no free slot. */
const TOO_MANY_CONNECTIONS = '53300';
/** About 7 seconds in total, so an answer still arrives before browsers give up. */
const RETRY_DELAYS_MS = [250, 500, 1000, 1500, 2000, 2000];
const SHARE_FOR_MS = 30_000;
const LOG_EVERY_MS = 60_000;

const isTooManyConnections = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === TOO_MANY_CONNECTIONS;

/** Reaches the browser as a 503 with this text, not as a 500 with a stack trace in the log. */
export class DatabaseFullError extends ServiceUnavailableException {
  constructor(cause: unknown) {
    super('The server is busy right now. Please try again in a moment.', { cause });
  }
}

/**
 * A pg pool for a PostgreSQL server that is shared with other apps and can run out
 * of connection slots. When it is full, requests share the connections this process
 * already holds. If it holds none, they wait a moment and try again.
 *
 * Retrying is safe for writes too: no query has been sent at this point.
 */
export class PatientPool extends pg.Pool {
  private readonly logger = new Logger('Database');
  private readonly configuredMax: number;
  private readonly working = new Set<PoolClient>();
  private shareUntil = 0;
  private lastLogAt = 0;

  constructor(config?: PoolConfig) {
    super(config);
    this.configuredMax = this.options.max;
    this.on('connect', (client) => this.working.add(client));
    this.on('remove', (client) => this.working.delete(client));
  }

  override connect(): Promise<PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<PoolClient> | void {
    const connection = this.connectPatiently();
    if (!callback) return connection;
    connection.then(
      (client) => callback(undefined, client, client.release.bind(client)),
      (error: Error) => callback(error, undefined, () => undefined),
    );
  }

  private async connectPatiently(): Promise<PoolClient> {
    for (let attempt = 0; ; attempt += 1) {
      if (Date.now() >= this.shareUntil) this.options.max = this.configuredMax;
      try {
        return await super.connect();
      } catch (error) {
        if (!isTooManyConnections(error)) throw error;
        this.logFull();
        if (attempt >= RETRY_DELAYS_MS.length) throw new DatabaseFullError(error);

        if (this.working.size > 0) {
          // Queue for a connection we already hold instead of asking for another one.
          this.options.max = this.working.size;
          this.shareUntil = Date.now() + SHARE_FOR_MS;
        } else {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
        }
      }
    }
  }

  private logFull(): void {
    if (Date.now() - this.lastLogAt < LOG_EVERY_MS) return;
    this.lastLogAt = Date.now();
    this.logger.warn(
      `PostgreSQL has no free connection slots. This process holds ${this.working.size} and is sharing or retrying.`,
    );
  }
}
