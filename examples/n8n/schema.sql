CREATE TABLE IF NOT EXISTS sendmq_demo_events (
    event_id text PRIMARY KEY,
    payload jsonb NOT NULL
);
