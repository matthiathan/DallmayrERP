-- telemetry-config enforces one-minute device heartbeats independently of sales mode.
-- Keep dashboard classification consistent with the actual device configuration.
update public.telemetry_policies
set heartbeat_interval_minutes = 1
where heartbeat_interval_minutes is distinct from 1;
