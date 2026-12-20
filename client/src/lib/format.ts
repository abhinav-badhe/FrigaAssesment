export function human(value: string) {
  return value.slice(0, 1).toUpperCase() + value.slice(1).toLowerCase().replaceAll('_', ' ');
}
export const dateTime = (value: string) =>
  new Date(value).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
export function duration(ms: number) {
  const minutes = Math.floor(Math.abs(ms) / 60000);
  if (minutes < 1) return '<1m';
  const days = Math.floor(minutes / 1440),
    hours = Math.floor(minutes / 60) % 24;
  return [days && days + 'd', hours && hours + 'h', minutes % 60 && (minutes % 60) + 'm']
    .filter(Boolean)
    .join(' ');
}
export const severityOptions = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export const statusOptions = [
  'OPEN',
  'INVESTIGATING',
  'IDENTIFIED',
  'MONITORING',
  'RESOLVED',
] as const;
