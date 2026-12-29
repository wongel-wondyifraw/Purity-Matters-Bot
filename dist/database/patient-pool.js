import { Logger, ServiceUnavailableException } from '@nestjs/common';
import pg from 'pg';
const TOO_MANY_CONNECTIONS = '53300';
const RETRY_DELAYS_MS = [250, 500, 1000, 1500, 2000, 2000];
const SHARE_FOR_MS = 30_000;
const LOG_EVERY_MS = 60_000;
const isTooManyConnections = (error) => error?.code === TOO_MANY_CONNECTIONS;
export class DatabaseFullError extends ServiceUnavailableException {
    constructor(cause) {
        super('The server is busy right now. Please try again in a moment.', { cause });
    }
}
export class PatientPool extends pg.Pool {
    logger = new Logger('Database');
    configuredMax;
    working = new Set();
    shareUntil = 0;
    lastLogAt = 0;
    constructor(config) {
        super(config);
        this.configuredMax = this.options.max;
        this.on('connect', (client) => this.working.add(client));
        this.on('remove', (client) => this.working.delete(client));
    }
    connect(callback) {
        const connection = this.connectPatiently();
        if (!callback)
            return connection;
        connection.then((client) => callback(undefined, client, client.release.bind(client)), (error) => callback(error, undefined, () => undefined));
    }
    async connectPatiently() {
        for (let attempt = 0;; attempt += 1) {
            if (Date.now() >= this.shareUntil)
                this.options.max = this.configuredMax;
            try {
                return await super.connect();
            }
            catch (error) {
                if (!isTooManyConnections(error))
                    throw error;
                this.logFull();
                if (attempt >= RETRY_DELAYS_MS.length)
                    throw new DatabaseFullError(error);
                if (this.working.size > 0) {
                    this.options.max = this.working.size;
                    this.shareUntil = Date.now() + SHARE_FOR_MS;
                }
                else {
                    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
                }
            }
        }
    }
    logFull() {
        if (Date.now() - this.lastLogAt < LOG_EVERY_MS)
            return;
        this.lastLogAt = Date.now();
        this.logger.warn(`PostgreSQL has no free connection slots. This process holds ${this.working.size} and is sharing or retrying.`);
    }
}
//# sourceMappingURL=patient-pool.js.map