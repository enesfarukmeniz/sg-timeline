// The parts of Graphile Worker's own tables the admin page reads (schema graphile_worker, created
// by the worker). Not generated: they belong to Graphile, not to our migrations.
export interface GraphileJobs {
    id: string;
    queue_name: string | null;
    task_identifier: string;
    key: string | null;
    run_at: Date;
    attempts: number;
    max_attempts: number;
    last_error: string | null;
    locked_at: Date | null;
    updated_at: Date;
}

export interface GraphileKnownCrontabs {
    identifier: string;
    known_since: Date;
    last_execution: Date | null;
}

export interface GraphileTables {
    'graphile_worker.jobs': GraphileJobs;
    'graphile_worker._private_known_crontabs': GraphileKnownCrontabs;
}
