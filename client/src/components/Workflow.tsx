import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { isAxiosError } from 'axios';
import { toast } from 'sonner';
import { UserPlus, UserCheck } from 'lucide-react';
import { useAuth } from '../providers/AuthProvider';
import type { Incident, Transition } from '../api/incidents';
import { useIncidentActions, useIncident } from '../hooks/useIncidents';
import { useDirectory } from '../hooks/useDirectory';
import { Button, Modal, Field, Select, Textarea } from './ui/primitives';
import { Failure } from './Common';
import { human } from '../lib/format';

type Action = 'CLAIM' | 'ASSIGN' | Transition['to'];
type Viewer = { id: string; role: string };
export function available(doc: Incident, user: Viewer): Action[] {
  if (doc.status === 'RESOLVED' || user.role === 'VIEWER') return [];
  const actions: Action[] = [];
  if (!doc.assigneeId) actions.push('CLAIM');
  if (user.role !== 'ADMIN' && doc.reporterId !== user.id && doc.assigneeId !== user.id)
    return actions;
  actions.push('ASSIGN');
  if (doc.status === 'OPEN' && doc.assigneeId) actions.push('INVESTIGATING');
  if (doc.status === 'INVESTIGATING') actions.push('IDENTIFIED');
  if (doc.status === 'IDENTIFIED') actions.push('MONITORING');
  if (doc.status === 'MONITORING') {
    actions.push('INVESTIGATING');
    if (doc.source === 'MANUAL' || doc.recoveryConfirmedAt) actions.push('RESOLVED');
  }
  return actions;
}
function label(action: Action, doc: Incident) {
  return {
    CLAIM: 'Claim incident',
    ASSIGN: doc.assigneeId ? 'Reassign incident' : 'Assign engineer',
    INVESTIGATING: doc.status === 'MONITORING' ? 'Return to investigation' : 'Start investigation',
    IDENTIFIED: 'Record diagnosis',
    MONITORING: 'Start monitoring',
    RESOLVED: 'Resolve incident',
  }[action];
}
export function Workflow({ doc }: { doc: Incident }) {
  const user = useAuth().session!.user;
  const [editing, setEditing] = useState<{ action: Action; original: Incident } | null>(null);
  const actions = available(doc, user);
  return (
    <>
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t border-border pt-4">
          {actions.map((action) => (
            <Button
              key={action}
              variant={
                action === 'ASSIGN' || (action === 'INVESTIGATING' && doc.status === 'MONITORING')
                  ? 'outline'
                  : 'default'
              }
              onClick={(event) => {
                // WebKit doesn't focus a clicked button before opening the dialog.
                event.currentTarget.focus();
                setEditing({ action, original: doc });
              }}
            >
              {action === 'ASSIGN' ? <UserPlus /> : action === 'CLAIM' ? <UserCheck /> : null}
              {label(action, doc)}
            </Button>
          ))}
        </div>
      )}
      {doc.status === 'MONITORING' && doc.source === 'AUTOMATIC' && !doc.recoveryConfirmedAt && (
        <p className="text-[13px] text-caution">Resolution requires confirmed service recovery.</p>
      )}
      {editing && <EditDialog {...editing} user={user} close={() => setEditing(null)} />}
    </>
  );
}

function EditDialog({
  original,
  action,
  user,
  close,
}: {
  original: Incident;
  action: Action;
  user: Viewer;
  close: () => void;
}) {
  const [snapshot, setSnapshot] = useState(original);
  const [conflict, setConflict] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const { owners, person, members } = useDirectory();
  const { refetch, isFetching } = useIncident(original.id);
  const { assign, transition } = useIncidentActions();
  const required = z.string().trim().min(1, 'This field is required.').max(1000);
  const schema = z.object({
    assigneeId:
      action === 'ASSIGN'
        ? z.string().min(1, 'Select an engineer or Admin.')
        : z.string().optional(),
    note: ['IDENTIFIED', 'MONITORING', 'RESOLVED'].includes(action)
      ? required
      : z.string().trim().max(1000).optional(),
    rootCause: action === 'RESOLVED' ? required : z.string().optional(),
  });
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(schema) });
  const changed = snapshot.version !== original.version;
  const valid = available(snapshot, user).includes(action) && snapshot.status === original.status;
  const title = label(action, original);
  const field =
    action === 'IDENTIFIED'
      ? 'Diagnosis'
      : action === 'MONITORING'
        ? 'Mitigation note'
        : action === 'RESOLVED'
          ? 'Resolution summary'
          : 'Reason for returning';
  const error = assign.error ?? transition.error;
  return (
    <Modal
      title={title}
      description={snapshot.code + ' · ' + snapshot.title}
      onClose={close}
      busy={isSubmitting}
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={handleSubmit(async (values) => {
          if (conflict || !valid || (changed && !reviewed)) return;
          const { id, version: expectedVersion } = snapshot;
          try {
            if (action === 'CLAIM' || action === 'ASSIGN') {
              await assign.mutateAsync({
                id,
                input: {
                  expectedVersion,
                  assigneeId: action === 'CLAIM' ? user.id : values.assigneeId!,
                },
              });
            } else {
              let input: Transition;
              switch (action) {
                case 'IDENTIFIED':
                  input = { to: action, expectedVersion, diagnosis: values.note! };
                  break;
                case 'MONITORING':
                  input = { to: action, expectedVersion, mitigation: values.note! };
                  break;
                case 'RESOLVED':
                  input = {
                    to: action,
                    expectedVersion,
                    rootCause: values.rootCause!,
                    resolution: values.note!,
                  };
                  break;
                case 'INVESTIGATING':
                  input = { to: action, expectedVersion, note: values.note || undefined };
                  break;
              }
              await transition.mutateAsync({ id, input });
            }
            toast.success(
              action === 'RESOLVED'
                ? 'Incident resolved'
                : action === 'CLAIM'
                  ? 'Incident claimed'
                  : action === 'ASSIGN'
                    ? 'Assignment updated'
                    : 'Incident status updated',
            );
            close();
          } catch (err) {
            if (
              isAxiosError(err) &&
              err.response?.status === 409 &&
              err.response.data?.error?.code === 'STALE_VERSION'
            ) {
              setConflict(true);
              setReviewed(false);
            }
          }
        })}
      >
        {action === 'ASSIGN' && (
          <Field label="New owner" error={errors.assigneeId?.message}>
            <Select required {...register('assigneeId')}>
              <option value="">Choose an owner</option>
              {owners
                .filter((o) => o.id !== snapshot.assigneeId)
                .map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        {action === 'ASSIGN' && members.isError && (
          <Failure error={members.error} retry={members.refetch} />
        )}
        {action === 'CLAIM' && <p>You will become the owner of this incident.</p>}
        {action === 'INVESTIGATING' && original.status === 'OPEN' && (
          <p>Move this incident to Investigating?</p>
        )}
        {action === 'RESOLVED' && (
          <>
            <p className="text-[13px] text-muted-foreground">
              Resolved incidents become read-only.
            </p>
            <Field label="Root cause" error={errors.rootCause?.message}>
              <Textarea required maxLength={1000} {...register('rootCause')} />
            </Field>
          </>
        )}
        {(['IDENTIFIED', 'MONITORING', 'RESOLVED'].includes(action) ||
          (action === 'INVESTIGATING' && original.status === 'MONITORING')) && (
          <Field label={field} required={action !== 'INVESTIGATING'} error={errors.note?.message}>
            <Textarea
              maxLength={1000}
              required={action !== 'INVESTIGATING'}
              {...register('note')}
            />
          </Field>
        )}
        {conflict ? (
          <div className="space-y-2" role="alert">
            <p className="text-danger">
              This incident changed. Your draft is preserved. Reload and review the latest version.
            </p>
            <Button
              type="button"
              disabled={isFetching}
              onClick={async () => {
                const result = await refetch();
                if (result.isError || !result.data) {
                  toast.error('Reload failed. Try again.');
                  return;
                }
                setSnapshot(result.data);
                setConflict(false);
                assign.reset();
                transition.reset();
              }}
            >
              Reload latest
            </Button>
          </div>
        ) : (
          error && <Failure error={error} />
        )}
        {changed && !conflict && (
          <div className="space-y-2 rounded-md bg-primary/10 p-3 text-[13px]">
            <p>
              Version {snapshot.version} · {human(snapshot.status)} · {person(snapshot.assigneeId)}
            </p>
            <p>{snapshot.events.at(-1)?.note}</p>
            {valid ? (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={reviewed}
                  onChange={(e) => setReviewed(e.target.checked)}
                />
                I reviewed the latest changes
              </label>
            ) : (
              <p>This action is no longer available. Copy your draft before closing.</p>
            )}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" disabled={isSubmitting} onClick={close}>
            Cancel
          </Button>
          <Button
            variant="default"
            disabled={isSubmitting || conflict || !valid || (changed && !reviewed)}
          >
            {isSubmitting ? 'Saving…' : title}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
