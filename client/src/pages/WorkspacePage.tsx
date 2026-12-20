import { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '../providers/AuthProvider';
import { api, type Role } from '../api/http';
import { getMembers, type Member } from '../hooks/useDirectory';
import { Page } from '../components/Layout';
import { Loading, Failure, Pager } from '../components/Common';
import { Button, Card, Modal, Select } from '../components/ui/primitives';
import { human } from '../lib/format';

export function WorkspacePage() {
  const { session } = useAuth();
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page') || 1);
  const client = useQueryClient();
  const [edit, setEdit] = useState<{ member: Member; role: Role } | null>(null);
  const admin = session?.user.role === 'ADMIN';
  const query = useQuery({
    queryKey: ['team', page],
    enabled: admin,
    queryFn: ({ signal }) => getMembers(page, 10, signal),
  });
  const update = useMutation({
    mutationFn: ({ member, role }: NonNullable<typeof edit>) =>
      api.patch('/users/' + member.id + '/role', { role }),
    onSuccess: async () => {
      setEdit(null);
      toast.success('Role updated');
      await Promise.all(
        ['members', 'team', 'session'].map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
    },
  });
  if (!admin) return <Navigate to="/" replace />;
  return (
    <Page title="Team management">
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <Failure error={query.error} retry={query.refetch} />
      ) : (
        <Card className="max-w-4xl p-0">
          <div className="border-b border-border p-5">
            <h2>Team members ({query.data.meta.total})</h2>
            <p className="mt-1 text-[13px] text-muted-foreground">
              Changing a role signs that member out on all devices.
            </p>
          </div>
          {query.data.data.map((member) => (
            <div
              key={member.id}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3"
            >
              <div className="min-w-0 font-semibold wrap-anywhere">
                {member.name}
                {member.id === session.user.id && (
                  <span className="ml-2 text-xs text-muted-foreground">(you)</span>
                )}
              </div>
              <Select
                className="w-36"
                aria-label={'Role for ' + member.name}
                value={member.role}
                onChange={(e) => {
                  update.reset();
                  setEdit({ member, role: e.target.value as Role });
                }}
              >
                <option value="ADMIN">Admin</option>
                <option value="ENGINEER">Engineer</option>
                <option value="VIEWER">Viewer</option>
              </Select>
            </div>
          ))}
          <Pager meta={query.data.meta} go={(p) => setParams({ page: String(p) })} />
        </Card>
      )}
      {edit && (
        <Modal
          title="Change role"
          description={
            'Change ' +
            edit.member.name +
            ' from ' +
            human(edit.member.role!) +
            ' to ' +
            human(edit.role) +
            '? They will need to sign in again.'
          }
          onClose={() => setEdit(null)}
          busy={update.isPending}
        >
          {update.isError && <Failure error={update.error} />}
          <div className="mt-4 flex justify-end gap-2">
            <Button disabled={update.isPending} onClick={() => setEdit(null)}>
              Cancel
            </Button>
            <Button
              variant="default"
              disabled={update.isPending}
              onClick={() => update.mutate(edit)}
            >
              Change role
            </Button>
          </div>
        </Modal>
      )}
    </Page>
  );
}
