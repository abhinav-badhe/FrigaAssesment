import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { Brand } from '../components/Brand';
import { useAuth } from '../providers/AuthProvider';
import { api, errorMessage, queryClient, type Role } from '../api/http';

type Member = { id: string; name: string; role: Role };
function Team() {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['team', page],
    queryFn: async () =>
      (
        await api.get<{ data: Member[]; meta: { total: number } }>('/users', {
          params: { page, limit: 20 },
        })
      ).data,
  });
  const update = useMutation({
    mutationFn: ({ id, role }: Pick<Member, 'id' | 'role'>) =>
      api.patch('/users/' + id + '/role', { role }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['session'] });
      await queryClient.invalidateQueries({ queryKey: ['team'] });
    },
  });
  return (
    <section className="card">
      <h2>Team access</h2>
      <p>Changing a role signs that member out on all devices.</p>
      {query.isPending && <p role="status">Loading team…</p>}
      {query.isError && <button onClick={() => void query.refetch()}>Retry loading team</button>}
      {update.isError && (
        <p className="error" role="alert">
          {errorMessage(update.error)}
        </p>
      )}
      {update.isSuccess && <p role="status">Role updated.</p>}
      {query.data?.data.map((member) => (
        <div className="row" key={member.id}>
          <span>{member.name}</span>
          <select
            aria-label={'Role for ' + member.name}
            value={member.role}
            disabled={update.isPending}
            onChange={(event) => {
              const role = event.target.value as Role;
              if (confirm('Change ' + member.name + ' to ' + role + '?'))
                update.mutate({ id: member.id, role });
            }}
          >
            <option value="ADMIN">Admin</option>
            <option value="ENGINEER">Engineer</option>
            <option value="VIEWER">Viewer</option>
          </select>
        </div>
      ))}
      {page > 1 && <button onClick={() => setPage(page - 1)}>Previous</button>}
      {query.data && query.data.meta.total > page * 20 && (
        <button onClick={() => setPage(page + 1)}>Next</button>
      )}
    </section>
  );
}
export function WorkspacePage() {
  const { session, signOut } = useAuth();
  const logout = useMutation({ mutationFn: signOut });
  return (
    <main className="workspace">
      <header className="row">
        <Brand />
        <button disabled={logout.isPending} onClick={() => logout.mutate()}>
          <LogOut size={16} />
          Sign out
        </button>
      </header>
      {logout.isError && <p role="alert">{errorMessage(logout.error)}</p>}
      <section className="card">
        <div className="eyebrow">My account</div>
        <h1>{session?.user.name}</h1>
        <p>
          {session?.user.email} · {session?.user.role}
        </p>
      </section>
      {session?.user.role === 'ADMIN' && <Team />}
    </main>
  );
}
