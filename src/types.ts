export type HealthStatus = 'UP' | 'DOWN' | 'PENDING';

export interface Website {
  id: number;
  name: string;
  url: string;
  enabled: boolean;
  current_status: HealthStatus;
  last_status_code: number | null;
  last_response_time_ms: number | null;
  last_error: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface HealthCheckRecord {
  id: number;
  website_id: number;
  website_name: string;
  website_url: string;
  http_status_code: number | null;
  health_status: 'UP' | 'DOWN';
  response_time_ms: number;
  error_message: string | null;
  checked_at: string;
}

export interface MonitoringSettings {
  is_running: boolean;
  interval_minutes: number;
  timeout_seconds: number;
  last_run_at: string | null;
  is_checking_now?: boolean;
}

export interface ActivityEvent {
  id: number;
  website_id: number;
  website_name: string;
  website_url: string;
  event_type: 'CHECK' | 'FAILURE' | 'RECOVERY';
  health_status: 'UP' | 'DOWN';
  http_status_code: number | null;
  response_time_ms: number;
  error_message: string | null;
  checked_at: string;
}

export interface DashboardSummary {
  total_websites: number;
  enabled_websites: number;
  websites_up: number;
  websites_down: number;
  websites_pending: number;
  average_response_time_ms: number;
  overall_availability_pct: number;
}

export interface DashboardPayload {
  summary: DashboardSummary;
  websites: Website[];
  recent_activity: ActivityEvent[];
  history_series: HealthCheckRecord[];
  monitoring: MonitoringSettings;
}
