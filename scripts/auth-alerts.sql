-- Counts only (no emails, IPs or ids): the alert workflow's log is public on a public repo.
select
  countIf(event_message like '%"path":"/token"%' and event_message like '%"status":4%') as failed_signins,
  countIf(event_message like '%"path":"/factors/%/verify"%' and event_message like '%"status":4%') as failed_mfa,
  countIf(event_message like '%"path":"/recover"%') as password_resets,
  countIf(event_message like '%"path":"/signup"%') as signups,
  countIf(event_message like '%"status":429%') as rate_limited,
  count() as events
from logs
where source = 'auth_logs'
