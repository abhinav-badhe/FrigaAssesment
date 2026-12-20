import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { DropdownMenu as Menu } from 'radix-ui';
import {
  getCoreRowModel,
  useReactTable,
  flexRender,
  type ColumnDef,
  type VisibilityState,
} from '@tanstack/react-table';
import {
  Search,
  Columns3,
  Check,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronRight,
} from 'lucide-react';
import { useIncidents } from '../hooks/useIncidents';
import { useDirectory } from '../hooks/useDirectory';
import type { IncidentRow, IncidentFilters } from '../api/incidents';
import { human, dateTime, severityOptions, statusOptions } from '../lib/format';
import { Page, ReportLink } from '../components/Layout';
import { Badge, Empty, Failure, Loading, Pager, Sla, useNow } from '../components/Common';
import { Button, Card, Input, Select, menuClass, itemClass } from '../components/ui/primitives';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '../components/ui/table';

function SearchBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (draft === value) return;
    const timer = setTimeout(() => onChange(draft), 300);
    return () => clearTimeout(timer);
  }, [draft, value, onChange]);
  return (
    <div className="relative min-w-0 flex-1 basis-56">
      <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
      <Input
        type="search"
        value={draft}
        aria-label="Search incidents"
        maxLength={80}
        placeholder="Search by title or incident ID"
        className="pl-9"
        onChange={(e) => setDraft(e.target.value)}
      />
    </div>
  );
}
export default function Queue() {
  const [params, setParams] = useSearchParams();
  const query = Object.fromEntries(params);
  const page = Number(query.page || 1),
    limit = Number(query.limit || 10);
  const filters = {
    ...query,
    page,
    limit,
    overdue: query.overdue === undefined ? undefined : query.overdue === 'true',
    active: query.active === undefined ? undefined : query.active === 'true',
  } as IncidentFilters;
  const rows = useIncidents(filters);
  const directory = useDirectory();
  const now = useNow();
  const [visibility, setVisibility] = useState<VisibilityState>({});
  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    if (!('page' in changes)) next.delete('page');
    for (const [key, value] of Object.entries(changes))
      if (value) next.set(key, value);
      else next.delete(key);
    setParams(next, { replace: 'q' in changes });
  }
  const sort = query.sort || 'createdAt',
    order = query.order || 'desc';
  const columns: ColumnDef<IncidentRow>[] = [
    {
      accessorKey: 'code',
      header: 'Incident ID',
      enableHiding: false,
      cell: ({ row }) => (
        <Link
          className="whitespace-nowrap font-mono text-xs font-medium text-link hover:underline"
          to={'/incidents/' + row.original.id}
        >
          {row.original.code}
        </Link>
      ),
    },
    {
      accessorKey: 'title',
      header: 'Title',
      enableHiding: false,
      cell: ({ row }) => (
        <Link
          className="block min-w-40 max-w-80 font-semibold wrap-anywhere hover:underline"
          to={'/incidents/' + row.original.id}
        >
          {row.original.title}
        </Link>
      ),
    },
    {
      accessorKey: 'serviceId',
      header: 'Service',
      cell: ({ row }) => (
        <Link
          className="block min-w-20 max-w-40 wrap-anywhere hover:underline"
          to={'/services/' + row.original.serviceId}
        >
          {directory.service(row.original.serviceId)}
        </Link>
      ),
    },
    {
      accessorKey: 'severity',
      header: 'Severity',
      cell: ({ row }) => <Badge value={row.original.severity} />,
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <Badge value={row.original.status} />,
    },
    {
      accessorKey: 'assigneeId',
      header: 'Assignee',
      cell: ({ row }) => (
        <span className="block min-w-20 max-w-40 wrap-anywhere">
          {directory.person(row.original.assigneeId)}
        </span>
      ),
    },
    {
      accessorKey: 'dueAt',
      header: 'SLA',
      cell: ({ row }) => <Sla row={row.original} now={now} />,
    },
    {
      accessorKey: 'createdAt',
      header: 'Created',
      cell: ({ row }) => (
        <time className="text-xs text-muted-foreground">{dateTime(row.original.createdAt)}</time>
      ),
    },
    {
      id: 'details',
      header: '',
      enableHiding: false,
      cell: ({ row }) => (
        <Link
          aria-label={'View ' + row.original.code}
          className="inline-block rounded-md p-1 hover:bg-foreground/5"
          to={'/incidents/' + row.original.id}
        >
          <ChevronRight size={16} />
        </Link>
      ),
    },
  ];
  const table = useReactTable({
    data: rows.data?.data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (r) => r.id,
    manualPagination: true,
    manualSorting: true,
    state: { columnVisibility: visibility },
    onColumnVisibilityChange: setVisibility,
  });
  const options = (values: readonly string[]) =>
    values.map((v) => (
      <option key={v} value={v}>
        {human(v)}
      </option>
    ));
  function filter(key: string, label: string, choices: React.ReactNode) {
    return (
      <Select
        className="h-9 sm:w-auto sm:max-w-44"
        value={query[key] ?? ''}
        aria-label={label}
        onChange={(e) => update({ [key]: e.target.value })}
      >
        <option value="">{label}</option>
        {choices}
      </Select>
    );
  }
  const filtered = [
    'q',
    'severity',
    'serviceId',
    'status',
    'active',
    'assigneeId',
    'overdue',
    'source',
  ].some((k) => query[k]);
  const clear = (
    <Button variant="ghost" className="text-link" onClick={() => setParams({})}>
      Clear filters
    </Button>
  );
  return (
    <Page title="Incidents" actions={<ReportLink />}>
      <Card className="space-y-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox value={query.q ?? ''} onChange={(q) => update({ q })} />
          <Menu.Root>
            <Menu.Trigger asChild>
              <Button className="hidden md:inline-flex">
                <Columns3 />
                Columns
              </Button>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content align="end" className={menuClass}>
                {table
                  .getAllLeafColumns()
                  .filter((c) => c.getCanHide())
                  .map((c) => (
                    <Menu.CheckboxItem
                      key={c.id}
                      className={itemClass}
                      checked={c.getIsVisible()}
                      onCheckedChange={(v) => c.toggleVisibility(v)}
                      onSelect={(e) => e.preventDefault()}
                    >
                      <span className="size-4">
                        <Menu.ItemIndicator>
                          <Check size={16} />
                        </Menu.ItemIndicator>
                      </span>
                      {String(c.columnDef.header)}
                    </Menu.CheckboxItem>
                  ))}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
          {clear}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          {filter('severity', 'Severity', options(severityOptions))}
          <Select
            className="sm:w-auto"
            value={query.active === 'true' ? 'ACTIVE' : (query.status ?? '')}
            aria-label="Status"
            onChange={(e) =>
              update({
                active: e.target.value === 'ACTIVE' ? 'true' : '',
                status: e.target.value === 'ACTIVE' ? '' : e.target.value,
              })
            }
          >
            <option value="">Status</option>
            <option value="ACTIVE">All active</option>
            {options(statusOptions)}
          </Select>
          {filter(
            'serviceId',
            'Service',
            directory.services.data?.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name}
              </option>
            )),
          )}
          {filter(
            'assigneeId',
            'Assignee',
            <>
              <option value="unassigned">Unassigned</option>
              {directory.owners.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.name}
                </option>
              ))}
            </>,
          )}
          {filter('source', 'Source', options(['MANUAL', 'AUTOMATIC']))}
          {filter(
            'overdue',
            'SLA status',
            <>
              <option value="true">Overdue</option>
              <option value="false">Not overdue</option>
            </>,
          )}
          <Select
            className="sm:w-auto md:hidden"
            aria-label="Sort incidents"
            value={sort + ':' + order}
            onChange={(e) => {
              const [sort, order] = e.target.value.split(':');
              update({ sort: sort!, order: order! });
            }}
          >
            <option value="createdAt:desc">Newest first</option>
            <option value="createdAt:asc">Oldest first</option>
            <option value="dueAt:asc">Earliest deadline</option>
            <option value="updatedAt:desc">Last updated</option>
          </Select>
        </div>
        {[directory.members, directory.services].map(
          (r, i) => r.isError && <Failure key={i} error={r.error} retry={() => void r.refetch()} />,
        )}
      </Card>
      {rows.isPending ? (
        <Loading />
      ) : rows.isError ? (
        <Failure error={rows.error} retry={rows.refetch} />
      ) : !rows.data.data.length ? (
        <Empty
          title={
            filtered
              ? 'No matching incidents'
              : page > 1
                ? 'No incidents on this page'
                : 'No incidents reported'
          }
        >
          {filtered
            ? 'Change the search or clear filters.'
            : page > 1
              ? 'Return to the first page.'
              : 'New reports will appear in this queue.'}
          {(filtered || page > 1) && clear}
        </Empty>
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                {table.getHeaderGroups().map((group) => (
                  <TableRow key={group.id}>
                    {group.headers.map((h) => {
                      const sortable = ['code', 'createdAt', 'dueAt'].includes(h.id);
                      const Icon =
                        h.id !== sort ? ArrowUpDown : order === 'asc' ? ArrowUp : ArrowDown;
                      const label = flexRender(h.column.columnDef.header, h.getContext());
                      return (
                        <TableHead
                          key={h.id}
                          aria-sort={
                            sort === h.id
                              ? order === 'asc'
                                ? 'ascending'
                                : 'descending'
                              : undefined
                          }
                        >
                          {sortable ? (
                            <button
                              className="flex items-center gap-1"
                              onClick={() =>
                                update({
                                  sort: h.id,
                                  order: h.id === sort && order === 'asc' ? 'desc' : 'asc',
                                })
                              }
                            >
                              {label}
                              <Icon size={14} />
                            </button>
                          ) : (
                            label
                          )}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {table.getRowModel().rows.map((r) => (
                  <TableRow key={r.id}>
                    {r.getVisibleCells().map((c) => (
                      <TableCell key={c.id}>
                        {flexRender(c.column.columnDef.cell, c.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="divide-y divide-border md:hidden">
            {rows.data.data.map((r) => (
              <Link
                key={r.id}
                to={'/incidents/' + r.id}
                className="block space-y-2 p-3 hover:bg-background"
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-mono text-xs text-link">{r.code}</span>
                  <Sla row={r} now={now} />
                </div>
                <p className="font-semibold">{r.title}</p>
                <p className="text-xs text-muted-foreground">
                  {directory.service(r.serviceId)} · {directory.person(r.assigneeId)} ·{' '}
                  {dateTime(r.createdAt)}
                </p>
                <div className="flex gap-2">
                  <Badge value={r.severity} />
                  <Badge value={r.status} />
                </div>
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between border-t border-border pl-3">
            <Select
              className="my-2 w-auto"
              aria-label="Rows per page"
              value={limit}
              onChange={(e) => update({ limit: e.target.value })}
            >
              {[5, 10, 20, 50, 100].map((n) => (
                <option key={n} value={n}>
                  {n} per page
                </option>
              ))}
            </Select>
            <Pager meta={rows.data.meta} go={(p) => update({ page: String(p) })} />
          </div>
        </Card>
      )}
    </Page>
  );
}
