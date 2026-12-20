import { Activity } from 'lucide-react';
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2 text-xl font-bold tracking-tight">
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary text-surface">
        <Activity aria-hidden size={22} strokeWidth={2.5} />
      </span>
      <span className={compact ? 'sr-only' : ''}>IncidentFlow</span>
    </div>
  );
}
