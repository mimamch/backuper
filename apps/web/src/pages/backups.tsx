import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, CircleCheck, CircleX, Download, ScanSearch, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import type { PlanConfig } from "../../../server/src/backup/handlers.ts";
import type { RestoreState } from "../../../server/src/backup/restore.ts";
import { api, call } from "@/api";
import { CONN, ConnFields, connConfig, type DbType } from "@/components/conn-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Confirm, duration, ErrorMessage, formatBytes, formatDate, PageHeader, timeAgo } from "@/lib/helpers";

export const BackupStatus = ({ status }: { status: "running" | "success" | "failed" }) =>
  status === "success" ? (
    <Badge variant="outline" className="gap-1 text-emerald-600 dark:text-emerald-400">
      <CircleCheck /> Success
    </Badge>
  ) : status === "failed" ? (
    <Badge variant="destructive" className="gap-1">
      <CircleX /> Failed
    </Badge>
  ) : (
    <Badge variant="outline" className="gap-1 text-amber-600 dark:text-amber-400">
      <Spinner className="size-3" /> Running
    </Badge>
  );

const ALL = "__all__";

const listBackups = (plan?: string, before?: string) => call(api.backups.$get({ query: { plan, before } }));
type Backup = Awaited<ReturnType<typeof listBackups>>[number];

/** What restoring replaces, per type: shown before the user confirms. */
const RESTORE_NOTE: Partial<Record<DbType, string>> = {
  postgresql:
    "Objects in the backup (or in the schemas you list) are dropped and recreated, in one transaction: if anything fails, nothing changes. Other schemas and tables are left alone. On Supabase, list only your own schemas, e.g. public.",
  mysql: "Tables in the backup are dropped and recreated. The database must already exist. It stops at the first error, and tables restored before it stay.",
  mongodb: "Collections in the backup are dropped and replaced. Other collections are left alone.",
};

export const BackupsPage = () => {
  const queryClient = useQueryClient();
  const [restoring, setRestoring] = useState<Backup | null>(null);
  const [params, setParams] = useSearchParams();
  const plan = params.get("plan") ?? undefined;
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => call(api.plans.$get()) });
  const backups = useInfiniteQuery({
    queryKey: ["backups", plan],
    queryFn: ({ pageParam }) => listBackups(plan, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.length === 50 ? last.at(-1)!.started_at : undefined),
    refetchInterval: (q) => (q.state.data?.pages.flat().some((b) => b.status === "running") ? 2000 : 15_000),
  });
  const rows = backups.data?.pages.flat();

  const remove = useMutation({
    mutationFn: (id: string) => call(api.backups[":id"].$delete({ param: { id } })),
    onSuccess: () => {
      toast.success("Backup deleted");
      queryClient.invalidateQueries({ queryKey: ["backups"] });
      queryClient.invalidateQueries({ queryKey: ["plans"] });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <>
      <PageHeader
        title="Backups"
        description="Every run, newest first. Restore a database backup, or download its zip."
        action={
          <Select value={plan ?? ALL} onValueChange={(v) => setParams(v === ALL ? {} : { plan: v })}>
            <SelectTrigger className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All plans</SelectItem>
              {plans.data?.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <ErrorMessage error={backups.error} />

      {!rows ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Archive />
            </EmptyMedia>
            <EmptyTitle>No backups yet</EmptyTitle>
            <EmptyDescription>Runs appear here once a plan runs on its schedule or with "Run now".</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Status</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Started</TableHead>
                <TableHead className="hidden md:table-cell">Duration</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="align-top">
                    <BackupStatus status={b.status} />
                  </TableCell>
                  <TableCell className="max-w-72 align-top whitespace-normal">
                    <p className="font-medium">{b.plan_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {b.trigger === "manual" ? "Run manually" : b.trigger === "import" ? "Imported from v1" : "Scheduled"} ·{" "}
                      {b.storage_name}
                    </p>
                    {b.error && <p className="mt-1 text-xs break-words text-destructive">{b.error}</p>}
                  </TableCell>
                  <TableCell className="align-top">
                    <p title={formatDate(b.started_at)}>{timeAgo(b.started_at)}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(b.started_at)}</p>
                  </TableCell>
                  <TableCell className="hidden align-top md:table-cell">{duration(b.started_at, b.finished_at)}</TableCell>
                  <TableCell className="text-right align-top tabular-nums">{formatBytes(b.size)}</TableCell>
                  <TableCell className="align-top">
                    <div className="flex justify-end gap-1">
                      {b.status === "success" && b.plan_type in RESTORE_NOTE && (
                        <Button variant="ghost" size="icon-sm" aria-label="Restore" title="Restore" onClick={() => setRestoring(b)}>
                          <ArchiveRestore />
                        </Button>
                      )}
                      {b.status === "success" && (
                        <Button variant="ghost" size="icon-sm" asChild aria-label="Download">
                          <a href={`/rest/backups/${b.id}/download`} download>
                            <Download />
                          </a>
                        </Button>
                      )}
                      {b.status !== "running" && (
                        <Confirm
                          title="Delete this backup?"
                          description={
                            b.status === "success"
                              ? "The zip file is deleted from storage. This cannot be undone."
                              : "Removes this failed run from the history."
                          }
                          action="Delete"
                          onConfirm={() => remove.mutate(b.id)}
                        >
                          <Button variant="ghost" size="icon-sm" aria-label="Delete" className="text-muted-foreground hover:text-destructive">
                            <Trash2 />
                          </Button>
                        </Confirm>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {backups.hasNextPage && (
        <Button variant="outline" className="mt-4 w-full" disabled={backups.isFetchingNextPage} onClick={() => backups.fetchNextPage()}>
          {backups.isFetchingNextPage && <Spinner />} Load more
        </Button>
      )}
      {restoring && <RestoreDialog backup={restoring} onClose={() => setRestoring(null)} />}
    </>
  );
};

/** What the target holds before the restore: the user's last chance to notice a wrong database. */
const TargetContents = ({ type, tables, cap }: { type: DbType; tables: { name: string; rows: number | null }[]; cap: number }) => {
  const noun = type === "mongodb" ? "collection" : "table";
  const withData = tables.filter((t) => t.rows !== 0).length;
  if (!tables.length)
    return (
      <p className="flex gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400">
        <CircleCheck className="mt-0.5 size-4 shrink-0" /> The target is empty: there is nothing to overwrite.
      </p>
    );
  return (
    <div className="grid gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
      <p className="flex gap-2 text-amber-700 dark:text-amber-400">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" />
        <span>
          The target already has {tables.length} {noun}
          {tables.length === 1 ? "" : "s"}, {withData} with data. Those that are also in the backup are replaced; the rest stay.
        </span>
      </p>
      <ul className="max-h-48 overflow-auto rounded-md border bg-background text-xs">
        {tables.map((t) => (
          <li key={t.name} className="flex justify-between gap-4 border-b px-3 py-1.5 last:border-b-0">
            <span className="truncate font-mono">{t.name}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {t.rows == null ? "no read access" : t.rows > cap ? `${cap.toLocaleString()}+ rows` : `${t.rows.toLocaleString()} rows`}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

const PHASE = { download: "Downloading", extract: "Unzipping", restore: "Restoring" } as const;

const RestoreDialog = ({ backup, onClose }: { backup: Backup; onClose: () => void }) => {
  const type = backup.plan_type as DbType;
  // typed in by hand every time: a restore overwrites data, so no target is pre-filled from the plan
  const [conn, setConn] = useState<Record<string, string>>(CONN[type].defaults);
  const [confirm, setConfirm] = useState("");
  const target = { type, config: connConfig(type, conn) } as PlanConfig;
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<{ state: RestoreState; lines: string[] } | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const logRef = useRef<HTMLPreElement>(null);

  // the target must be checked as typed: editing it afterwards asks for a new check
  const targetKey = JSON.stringify(target);
  const check = useMutation({
    mutationFn: async () => ({ key: targetKey, result: await call(api.restores.inspect.$post({ json: target })) }),
    onError: (e) => toast.error(e.message),
  });
  const checked = check.data?.key === targetKey && check.data.result.ok ? check.data.result : null;
  const checkFailed = check.data?.key === targetKey && !check.data.result.ok ? check.data.result.message : null;
  const start = useMutation({
    mutationFn: () => call(api.backups[":id"].restore.$post({ param: { id: backup.id }, json: target })),
    onSuccess: (r) => setJobId(r.id),
  });

  useEffect(() => {
    if (!jobId) return;
    const es = new EventSource(`/rest/restores/${jobId}`);
    const done = (state: RestoreState) => state.status !== "running" && es.close();
    // init comes again after a reconnect, with the whole log so far
    es.addEventListener("init", (e) => {
      const init = JSON.parse(e.data);
      setJob(init);
      done(init.state);
    });
    es.addEventListener("line", (e) => setJob((j) => j && { ...j, lines: [...j.lines.slice(-1999), e.data] }));
    es.addEventListener("state", (e) => {
      const state = JSON.parse(e.data);
      setJob((j) => j && { ...j, state });
      done(state);
    });
    // a closed stream reconnects by itself; a refused one (404 after a server restart) does not
    es.onerror = () => es.readyState === EventSource.CLOSED && setLost("Lost track of this restore. Its outcome appears in Activity.");
    return () => es.close();
  }, [jobId]);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [job?.lines.length]);

  const state = job?.state;
  const close = () => {
    if (state?.status === "running") toast.info("The restore continues in the background. Its outcome appears in Activity.");
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Restore {backup.plan_name}</DialogTitle>
          <DialogDescription>
            Backup from {formatDate(backup.started_at)} ({formatBytes(backup.size)})
          </DialogDescription>
        </DialogHeader>

        {!jobId ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              start.mutate();
            }}
          >
            <FieldGroup>
              <p className="text-sm text-muted-foreground">Restore into this database:</p>
              <ConnFields type={type} conn={conn} onChange={setConn} />
              <ErrorMessage error={checkFailed} />
              {checked && <TargetContents type={type} tables={checked.tables} cap={checked.cap} />}
              <p className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" /> {RESTORE_NOTE[type]}
              </p>
              <Field>
                <FieldLabel htmlFor="restore-confirm">
                  Type the database name <code>{conn.database || "…"}</code> to confirm
                </FieldLabel>
                <Input id="restore-confirm" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                <FieldDescription>Nothing is saved: the connection is used for this restore only.</FieldDescription>
              </Field>
              <ErrorMessage error={start.error} />
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant={checked ? "outline" : "default"} disabled={check.isPending} onClick={() => check.mutate()}>
                  {check.isPending ? <Spinner /> : <ScanSearch />} {checked ? "Check again" : "Check target"}
                </Button>
                <Button
                  type="submit"
                  variant="destructive"
                  className="flex-1"
                  disabled={start.isPending || !checked || !conn.database || confirm !== conn.database}
                  title={checked ? undefined : "Check the target first"}
                >
                  {start.isPending ? <Spinner /> : <ArchiveRestore />} Restore
                </Button>
              </div>
            </FieldGroup>
          </form>
        ) : (
          <div className="grid min-w-0 gap-3">
            {state && (
              <>
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="truncate font-mono text-xs text-muted-foreground">{state.target}</span>
                  {state.status === "running" ? (
                    <span className="shrink-0 tabular-nums">
                      {PHASE[state.phase]}
                      {state.percent != null ? ` ${state.percent}%` : "…"}
                    </span>
                  ) : (
                    <BackupStatus status={state.status} />
                  )}
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-all ${
                      state.status === "failed" ? "bg-destructive" : state.status === "success" ? "bg-emerald-500" : "bg-primary"
                    } ${state.percent == null && state.status === "running" ? "animate-pulse" : ""}`}
                    style={{ width: `${state.status === "running" ? (state.percent ?? 100) : 100}%` }}
                  />
                </div>
              </>
            )}
            <pre
              ref={logRef}
              className="h-80 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all"
            >
              {job ? job.lines.join("\n") : "Connecting…"}
            </pre>
            {state?.error && (
              // the full output is in the log above: show the error lines (and any hint), or the last line
              <ErrorMessage error={state.error.split("\n").filter((l) => /error|hint/i.test(l)).join("\n") || state.error.split("\n").at(-1)} />
            )}
            {lost && (
              <p className="text-sm text-muted-foreground">
                {lost} <Link to="/activity" className="underline">Open Activity</Link>
              </p>
            )}
            <Button variant="outline" onClick={close}>
              {state?.status === "running" ? "Close (keeps running)" : "Close"}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
