import { ServiceUnavailableException } from '@nestjs/common';
import pg, { type PoolClient, type PoolConfig } from 'pg';
type Release = (error?: Error | boolean) => void;
type ConnectCallback = (error: Error | undefined, client: PoolClient | undefined, release: Release) => void;
export declare class DatabaseFullError extends ServiceUnavailableException {
    constructor(cause: unknown);
}
export declare class PatientPool extends pg.Pool {
    private readonly logger;
    private readonly configuredMax;
    private readonly working;
    private shareUntil;
    private lastLogAt;
    constructor(config?: PoolConfig);
    connect(): Promise<PoolClient>;
    connect(callback: ConnectCallback): void;
    private connectPatiently;
    private logFull;
}
export {};
